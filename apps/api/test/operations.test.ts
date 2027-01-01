import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Mail, Mailer } from '../src/integrations/email/mailer';
import {
  booking,
  client,
  GATE,
  ORGANISER,
  OWNER,
  PASSWORD,
  payAndConfirm,
  publishEvent,
  setup,
} from './helpers';
import type { Client, TestCtx } from './helpers';

/** Cash sales, payouts, history, search and paging, guest list, email and passwords. */
let ctx: TestCtx;
let owner: Client;
let organiser: Client;
let other: Client;
let gate: Client;
let buyer: Client;
const mails: Mail[] = [];
let mailDown = false;
const mailer: Mailer = {
  send: async (mail) => {
    if (mailDown) throw new Error('smtp down');
    mails.push(mail);
  },
};
const settle = () => new Promise((r) => setTimeout(r, 60));

beforeAll(async () => {
  ctx = await setup({ mailer });
  owner = await client(ctx.app).login(OWNER);
  organiser = await client(ctx.app).login(ORGANISER);
  gate = await client(ctx.app).login(GATE);
  buyer = client(ctx.app);
  await owner.post('/api/organisers', {
    name: 'Other Organiser',
    phone: '9000000066',
    email: 'other@example.com',
    password: PASSWORD,
    commissionBps: 500,
  });
  other = await client(ctx.app).login('9000000066');
});
afterAll(() => ctx.close());

const cash = (eventId: string, extra: object = {}, who = organiser) =>
  who.post(`/api/bookings/cash/${eventId}`, { customerName: 'Walk In', quantity: 1, ...extra });
const online = async (eventId: string, quantity = 1, extra: object = {}) => {
  const created = (
    await buyer.post(`/api/public/events/${eventId}/bookings`, booking(quantity, extra))
  ).body;
  await payAndConfirm(buyer, created);
  return created as { booking: { id: string }; accessToken: string };
};
const balance = async (who: Client, eventId: string) =>
  (await who.get('/api/payouts/balances')).body.balances.find(
    (b: { eventId: string }) => b.eventId === eventId,
  );
const payout = (eventId: string, amountPaise: number, extra: object = {}) =>
  owner.post('/api/payouts', {
    eventId,
    amountPaise,
    method: 'UPI',
    reference: 'UTR123',
    paidOn: '2026-12-30',
    ...extra,
  });

describe('cash sales', () => {
  it('makes scannable tickets at once, with commission and without a payment', async () => {
    const id = await publishEvent(organiser, { pricePaise: 50_000, capacity: 5 });
    const res = await cash(id, { quantity: 2 });
    expect(res.status).toBe(201);
    expect(res.body.booking).toMatchObject({
      status: 'PAID',
      source: 'CASH',
      customerPhone: null,
      payment: null,
      amountPaise: 100_000,
      platformFeePaise: 10_000,
    });
    const code = res.body.booking.tickets[0].code;
    const scan = await gate.post('/api/gate/scan', { code, mode: 'ENTRY', eventId: id });
    expect(scan.body.result.ok).toBe(true);
    expect((await organiser.get(`/api/events/${id}`)).body.event).toMatchObject({
      sold: 2,
      sales: { cashPaise: 100_000, grossPaise: 100_000 },
    });
  });

  it('shares the stock with online sales and never oversells', async () => {
    const id = await publishEvent(organiser, { capacity: 3 });
    await online(id, 2);
    const results = await Promise.all([cash(id), cash(id), cash(id)]);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(2);
  });

  it('goes to WhatsApp when the buyer wants it, from the same queue', async () => {
    const id = await publishEvent(organiser);
    expect((await cash(id, { whatsappConsent: true })).status).toBe(400); // no number given
    await ctx.jobs['whatsapp-outbox']!.run(); // earlier tests
    const before = ctx.sent.length;
    const res = await cash(id, { whatsappConsent: true, customerPhone: '9876511111' });
    await cash(id, { customerPhone: '9876522222' }); // printed only
    await ctx.jobs['whatsapp-outbox']!.run();
    expect(ctx.sent.slice(before).map((m) => m.toPhone)).toEqual(['919876511111']);
    expect(ctx.sent.at(-1)!.body).toContain(res.body.booking.id);
    expect(ctx.sent.at(-1)!.body).not.toContain('Test Venue');
  });

  it('is only for the organiser of a live event', async () => {
    const id = await publishEvent(organiser);
    for (const who of [owner, gate]) expect((await cash(id, {}, who)).status).toBe(403);
    expect((await cash(id, {}, buyer)).status).toBe(401);
    expect((await cash(id, {}, other)).status).toBe(404);
    await organiser.patch(`/api/events/${id}`, { status: 'DRAFT' });
    expect((await cash(id)).status).toBe(409);
  });

  it('a mistake can be cancelled until a ticket is used; the seat goes back on sale', async () => {
    const id = await publishEvent(organiser, { capacity: 1 });
    const sale = (await cash(id)).body.booking;
    expect((await other.post(`/api/bookings/${sale.id}/cancel-cash`)).status).toBe(404);
    const done = await organiser.post(`/api/bookings/${sale.id}/cancel-cash`);
    expect(done.body.booking.status).toBe('CANCELLED');
    const scan = (code: string) => gate.post('/api/gate/scan', { code, mode: 'ENTRY' });
    expect((await scan(sale.tickets[0].code)).body.result.reason).toBe('VOID');

    const again = (await cash(id)).body.booking;
    await scan(again.tickets[0].code);
    expect((await organiser.post(`/api/bookings/${again.id}/cancel-cash`)).status).toBe(409);
    const paid = await online(await publishEvent(organiser));
    const res = await organiser.post(`/api/bookings/${paid.booking.id}/cancel-cash`);
    expect(res.status).toBe(409); // an online booking is never cancelled this way
  });
});

describe('payouts', () => {
  it('works out what is owed from online sales, cash commission and payments made', async () => {
    const id = await publishEvent(organiser, { pricePaise: 100_000, capacity: 20 });
    await online(id, 2); // share 180000
    await cash(id); // the organiser holds 100000, commission 10000 is the platform's
    expect(await balance(owner, id)).toMatchObject({
      onlineSharePaise: 180_000,
      cashCommissionPaise: 10_000,
      settledPaise: 0,
      duePaise: 170_000,
    });

    expect((await payout(id, 170_001)).status).toBe(409);
    expect((await payout(id, 100_000)).status).toBe(201);
    expect((await balance(organiser, id)).duePaise).toBe(70_000);

    // two clicks at the same moment cannot pay the rest twice
    const twice = await Promise.all([payout(id, 70_000), payout(id, 70_000)]);
    expect(twice.map((r) => r.status).sort()).toEqual([201, 409]);

    const { payouts } = (await owner.get('/api/payouts')).body;
    const wrong = payouts.find((p: { amountPaise: number }) => p.amountPaise === 70_000);
    expect(wrong).toMatchObject({ paidOn: '2026-12-30', reference: 'UTR123', voidedAt: null });
    expect((await owner.post(`/api/payouts/${wrong.id}/void`)).status).toBe(200);
    expect((await owner.post(`/api/payouts/${wrong.id}/void`)).status).toBe(404);
    expect((await balance(owner, id)).duePaise).toBe(70_000);
    const kept = (await owner.get('/api/payouts')).body.payouts;
    expect(kept.find((p: { id: string }) => p.id === wrong.id).voidedAt).toBeTruthy();
  });

  it('an event sold only for cash: the organiser owes the commission', async () => {
    const id = await publishEvent(organiser, { pricePaise: 100_000 });
    await cash(id, { quantity: 2 });
    expect((await balance(owner, id)).duePaise).toBe(-20_000);
    expect((await payout(id, 1)).status).toBe(409);
    expect((await payout(id, 20_000, { direction: 'FROM_ORGANISER' })).status).toBe(201);
    expect((await balance(owner, id)).duePaise).toBe(0);
  });

  it('organisers see only their own and cannot record anything', async () => {
    const id = await publishEvent(other);
    await online(id);
    expect(await balance(organiser, id)).toBeUndefined();
    expect((await balance(other, id)).onlineSharePaise).toBe(47_500);
    const theirs = (await other.get('/api/payouts')).body;
    expect(theirs).toMatchObject({ payouts: [], total: 0 });
    const body = { eventId: id, amountPaise: 1, method: 'UPI', paidOn: '2026-12-30' };
    expect((await other.post('/api/payouts', body)).status).toBe(403);
    expect((await gate.get('/api/payouts')).status).toBe(403);
    expect((await buyer.get('/api/payouts')).status).toBe(401);
  });

  it('cancelling the event clears what was owed for it', async () => {
    const id = await publishEvent(organiser);
    await online(id);
    await cash(id);
    await owner.patch(`/api/events/${id}`, { status: 'CANCELLED' });
    expect(await balance(owner, id)).toBeUndefined();
    const { bookings } = (await organiser.get(`/api/bookings?eventId=${id}`)).body;
    const sold = bookings.find((b: { source: string }) => b.source === 'CASH');
    expect(sold).toMatchObject({ status: 'CANCELLED', needsRefund: true });
  });
});

describe('protecting events', () => {
  it('keeps a history only the owner can read, and offers no way to delete', async () => {
    const id = await publishEvent(organiser, { title: 'Original Name' });
    await organiser.patch(`/api/events/${id}`, { venue: 'New Hall' });
    await organiser.patch(`/api/events/${id}`, { venue: 'New Hall' }); // nothing changed
    const { history } = (await owner.get(`/api/events/${id}/history`)).body;
    expect(history.map((h: { action: string }) => h.action)).toEqual([
      'EDITED',
      'PUBLISHED',
      'CREATED',
    ]);
    expect(history[0]).toMatchObject({
      actorName: 'Demo Organiser',
      changes: [{ field: 'Venue', from: 'Test Venue', to: 'New Hall' }],
    });
    expect((await organiser.get(`/api/events/${id}/history`)).status).toBe(403);
    for (const who of [organiser, owner])
      expect((await who.delete(`/api/events/${id}`)).status).toBe(404);
  });

  it('locks the name after the first sale; the venue may still change', async () => {
    const id = await publishEvent(organiser);
    const b = await online(id);
    expect((await organiser.patch(`/api/events/${id}`, { title: 'Another Show' })).status).toBe(
      409,
    );
    expect((await organiser.patch(`/api/events/${id}`, { venue: 'Bigger Hall' })).status).toBe(200);
    const view = await buyer.get(`/api/public/bookings/${b.booking.id}?t=${b.accessToken}`);
    expect(view.body.event.venue).toBe('Bigger Hall');
  });

  it('locks everything for the organiser once an event with sales is over', async () => {
    const id = await publishEvent(organiser);
    await online(id);
    ctx.advance(4 * 86_400_000);
    expect((await organiser.patch(`/api/events/${id}`, { venue: 'Elsewhere' })).status).toBe(403);
    expect((await organiser.post(`/api/events/${id}/cancel-request`)).status).toBe(403);
    const tiers = (await organiser.get(`/api/events/${id}`)).body.event.tiers;
    const seating = await organiser.put(`/api/events/${id}/seating`, {
      mode: 'GENERAL',
      tiers: [{ ...tiers[0], capacity: 99 }],
    });
    expect(seating.status).toBe(403);
    expect((await owner.patch(`/api/events/${id}`, { venue: 'Elsewhere' })).status).toBe(200);
    ctx.advance(-4 * 86_400_000);
  });
});

describe('finding bookings', () => {
  it('searches by name, phone and ticket code, inside the organiser’s own events', async () => {
    const id = await publishEvent(organiser);
    const b = await online(id, 1, {
      customerName: 'Sunita 100% Kale',
      customerPhone: '9812345678',
    });
    const find = async (q: string, who = organiser) =>
      (await who.get(`/api/bookings?search=${encodeURIComponent(q)}`)).body;
    for (const q of ['sunita', '98123', '+91 98123 45678', '100%']) {
      const found = await find(q);
      expect(found.total).toBe(1);
      expect(found.bookings[0]).toMatchObject({ id: b.booking.id, accessToken: b.accessToken });
    }
    const code = (await find('sunita')).bookings[0].tickets[0].code;
    expect((await find(code.toLowerCase())).total).toBe(1);
    expect((await find('sunita', owner)).total).toBe(1);
    expect((await find('sunita', other)).total).toBe(0);
    expect((await other.get(`/api/bookings/${b.booking.id}`)).status).toBe(404);
  });

  it('returns 25 per page and the total', async () => {
    const id = await publishEvent(organiser, { pricePaise: 0, capacity: 100 });
    for (let i = 0; i < 27; i += 1) await cash(id);
    const one = (await organiser.get(`/api/bookings?eventId=${id}`)).body;
    const two = (await organiser.get(`/api/bookings?eventId=${id}&page=2`)).body;
    expect(one).toMatchObject({ total: 27, page: 1, pageSize: 25 });
    expect([one.bookings.length, two.bookings.length]).toEqual([25, 2]);
    const ids = new Set([...one.bookings, ...two.bookings].map((b: { id: string }) => b.id));
    expect(ids.size).toBe(27);
    expect((await organiser.get('/api/bookings?page=0')).status).toBe(400);
    const messages = (await organiser.get('/api/messages')).body;
    expect(messages.total).toBeGreaterThan(0);
    expect(messages.counts.SENT).toBeGreaterThan(0);
  });
});

describe('guest list', () => {
  it('opens in Excel, is safe from formulas, and stays with its organiser', async () => {
    const id = await publishEvent(organiser);
    await cash(id, { customerName: '=HYPERLINK("http://x")', quantity: 2 });
    await cash(id, { customerName: 'आशा पाटील' });
    const res = await organiser.get(`/api/bookings/guest-list/${id}`);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toContain('Test Event guest list.csv');
    expect(res.text.charCodeAt(0)).toBe(0xfeff);
    expect(res.text.trim().split('\r\n')).toHaveLength(4);
    expect(res.text).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(res.text).toContain('आशा पाटील');
    expect((await other.get(`/api/bookings/guest-list/${id}`)).status).toBe(404);
    expect((await gate.get(`/api/bookings/guest-list/${id}`)).status).toBe(403);
  });
});

describe('tickets by email', () => {
  it('sends every QR, three times at most, and only with the booking key', async () => {
    const id = await publishEvent(organiser, { title: 'Rock <b>Night</b>' });
    const b = await online(id, 2);
    const url = `/api/public/bookings/${b.booking.id}/email?t=`;
    const send = (t = b.accessToken) => buyer.post(url + t, { email: 'Asha@Example.com' });
    expect((await send('wrong-token-wrong-token')).status).toBe(404);
    expect((await buyer.post(url + b.accessToken, { email: 'nope' })).status).toBe(400);

    mailDown = true;
    expect((await send()).status).toBe(503);
    mailDown = false;
    const res = await send();
    expect(res.body.emailsLeft).toBe(2); // the failed try did not count
    const mail = mails.at(-1)!;
    expect(mail.to).toBe('asha@example.com');
    expect(mail.attachments).toHaveLength(2);
    expect(mail.html).toContain('Rock &lt;b&gt;Night&lt;/b&gt;');
    expect(mail.text).toContain(`/b/${b.booking.id}?t=${b.accessToken}`);
    expect(JSON.stringify(res.body)).not.toMatch(/accessToken|platformFee/);
    await send();
    await send();
    expect((await send()).status).toBe(429);
  });
});

describe('passwords', () => {
  const tokenIn = (mail: Mail) => /#(\S+)/.exec(mail.text)![1]!;

  it('forgot password: one-time link, same answer for unknown emails, old sessions end', async () => {
    const count = mails.length;
    const unknown = await buyer.post('/api/auth/forgot', { email: 'nobody@example.com' });
    const known = await buyer.post('/api/auth/forgot', { email: 'OTHER@example.com' });
    expect(unknown.body).toEqual(known.body);
    await settle();
    expect(mails).toHaveLength(count + 1);
    const token = tokenIn(mails.at(-1)!);
    const stored = await ctx.db.selectFrom('password_resets').selectAll().execute();
    expect(JSON.stringify(stored)).not.toContain(token);

    const reset = (t: string, newPassword = 'BrandNew99') =>
      buyer.post('/api/auth/reset', { token: t, newPassword });
    expect((await reset('x'.repeat(43))).status).toBe(400);
    expect((await reset(token, 'short')).status).toBe(400);
    expect((await reset(token)).status).toBe(200);
    expect((await reset(token)).status).toBe(400);
    expect((await other.get('/api/events')).status).toBe(401);
    await other.login('9000000066', 'BrandNew99');
  });

  it('an old link does not work, and asking is limited', async () => {
    await buyer.post('/api/auth/forgot', { email: 'other@example.com' });
    await settle();
    const token = tokenIn(mails.at(-1)!);
    await ctx.db
      .updateTable('password_resets')
      .set({ expires_at: new Date(Date.now() - 1000) })
      .execute();
    const res = await buyer.post('/api/auth/reset', { token, newPassword: 'BrandNew99' });
    expect(res.status).toBe(400);
    const count = mails.length;
    for (let i = 0; i < 4; i += 1) {
      await buyer.post('/api/auth/forgot', { email: 'other@example.com' });
      await settle();
    }
    expect(mails.length).toBeLessThanOrEqual(count + 2);
  });

  it('a new password from the owner signs gate staff out', async () => {
    const { staff } = (await organiser.get('/api/staff')).body;
    const url = `/api/staff/${staff[0].id}/password`;
    expect((await other.post(url, { password: 'Another99' })).status).toBe(403);
    expect((await owner.post(url, { password: 'Another99' })).status).toBe(200);
    expect((await gate.get('/api/gate/events')).status).toBe(401);
    await gate.login(GATE, 'Another99');
  });
});
