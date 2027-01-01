import { addDays, dayInIndia } from '@et/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
import type { Mail } from '../src/integrations/email/mailer';

/** Platform charges, payout requests, staff codes, and the owner's view of everything. */
let ctx: TestCtx;
let owner: Client;
let organiser: Client;
let other: Client;
let gate: Client;
let buyer: Client;
let otherId: string;
const mails: Mail[] = [];
const DAY = 86_400_000;
const today = () => dayInIndia(new Date(Date.now() + advanced));
let advanced = 0;
const advance = (ms: number) => {
  advanced += ms;
  ctx.advance(ms);
};

beforeAll(async () => {
  ctx = await setup({ mailer: { send: async (m) => void mails.push(m) } });
  owner = await client(ctx.app).login(OWNER);
  organiser = await client(ctx.app).login(ORGANISER);
  gate = await client(ctx.app).login(GATE);
  buyer = client(ctx.app);
  const res = await owner.post('/api/organisers', {
    name: 'Other Organiser',
    phone: '9000000066',
    email: 'other@example.com',
    password: PASSWORD,
    commissionBps: 500,
  });
  otherId = res.body.organiser.id;
  other = await client(ctx.app).login('9000000066');
});
afterAll(() => ctx.close());

/** Three days ahead on the app's own clock, which some tests move. */
const soon = () => new Date(Date.now() + advanced + 3 * DAY).toISOString();
const buy = async (eventId: string, quantity = 1) => {
  const res = await buyer.post(`/api/public/events/${eventId}/bookings`, booking(quantity));
  if (res.body.payment) await payAndConfirm(buyer, res.body);
  return res.body;
};
const cash = async (eventId: string, quantity = 1) =>
  (await organiser.post(`/api/bookings/cash/${eventId}`, { customerName: 'Walk In', quantity }))
    .body.booking;

describe('platform charges', () => {
  it('are paid by the buyer, kept by the organiser and free of commission', async () => {
    // ₹500 + ₹50: the seed organiser pays 10% commission on the ₹500, so exactly ₹500 is left.
    const id = await publishEvent(organiser, {
      pricePaise: 50_000,
      charge: { mode: 'FIXED', value: 5_000 },
    });
    const pub = await buyer.get(`/api/public/events/${id}`);
    expect(pub.body.event.charge).toEqual({ mode: 'FIXED', value: 5_000 });
    const created = await buy(id, 2);
    expect(created.payment.amountPaise).toBe(110_000);
    expect(created.booking).toMatchObject({ amountPaise: 110_000, chargePaise: 10_000 });
    const event = (await organiser.get(`/api/events/${id}`)).body.event;
    expect(event.sales).toMatchObject({
      grossPaise: 110_000,
      chargesPaise: 10_000,
      platformFeePaise: 10_000,
      organiserSharePaise: 100_000,
    });
    expect((await cash(id)).amountPaise).toBe(55_000);
  });

  it('can be a percentage, and never touch free tickets', async () => {
    const id = await publishEvent(organiser, {
      pricePaise: 39_900,
      charge: { mode: 'PERCENT', value: 600 },
    });
    expect((await buy(id)).booking).toMatchObject({ amountPaise: 42_294, chargePaise: 2_394 });
    const free = await publishEvent(organiser, {
      pricePaise: 0,
      charge: { mode: 'FIXED', value: 5_000 },
    });
    expect(await buy(free)).toMatchObject({ payment: null, booking: { amountPaise: 0 } });
  });

  it('a later change leaves old bookings alone and is written in the history', async () => {
    const id = await publishEvent(organiser, { pricePaise: 10_000 });
    const before = await buy(id);
    expect(before.booking).toMatchObject({ amountPaise: 10_000, chargePaise: 0 });
    const charge = { mode: 'FIXED', value: 700 };
    expect((await organiser.patch(`/api/events/${id}`, { charge })).status).toBe(200);
    expect((await buy(id)).booking.amountPaise).toBe(10_700);
    const view = await organiser.get(`/api/bookings/${before.booking.id}`);
    expect(view.body.booking.amountPaise).toBe(10_000);
    const history = (await owner.get(`/api/events/${id}/history`)).body.history;
    expect(JSON.stringify(history)).toContain('Platform charges');
    for (const bad of [
      { mode: 'FIXED', value: 60_000 },
      { mode: 'PERCENT', value: 6_000 },
      { mode: 'FIXED', value: -5 },
    ]) {
      expect((await organiser.patch(`/api/events/${id}`, { charge: bad })).status).toBe(400);
    }
    expect((await other.patch(`/api/events/${id}`, { charge })).status).toBe(404);
  });
});

describe('payout requests', () => {
  const ask = (eventId: string, speed: string, who = organiser) =>
    who.post('/api/payouts/requests', { eventId, speed, payTo: 'demo@upi' });
  const firstRequest = async (eventId: string, who = organiser) =>
    (await who.get('/api/payouts/requests')).body.requests.find(
      (r: { eventId: string }) => r.eventId === eventId,
    );
  const balance = async (eventId: string) =>
    (await organiser.get('/api/payouts/balances')).body.balances.find(
      (b: { eventId: string }) => b.eventId === eventId,
    );
  const pay = (id: string, paidOn: string) =>
    owner.post(`/api/payouts/requests/${id}/pay`, { method: 'UPI', reference: 'UTR9', paidOn });
  /** An event that sold ₹1,000 (₹900 for the organiser) and is over. */
  const finished = async () => {
    const id = await publishEvent(organiser, { pricePaise: 100_000, startsAt: soon() });
    await buy(id);
    return id;
  };
  let events: string[];

  it('wait until the event is over', async () => {
    events = [await finished(), await finished(), await finished(), await finished()];
    expect((await ask(events[0]!, 'SAME_DAY')).status).toBe(409);
    expect(await balance(events[0]!)).toMatchObject({ over: false, duePaise: 90_000 });
    advance(60 * DAY);
    expect(await balance(events[0]!)).toMatchObject({ over: true, request: null });
  });

  it('same day costs the owner’s rate, and settles the full balance', async () => {
    const rates = { sameDayBps: 300, nextDayBps: 100 };
    expect((await organiser.put('/api/payouts/settings', rates)).status).toBe(403);
    expect((await owner.put('/api/payouts/settings', rates)).body.rates).toEqual(rates);
    expect(
      (await owner.put('/api/payouts/settings', { sameDayBps: 100, nextDayBps: 200 })).status,
    ).toBe(400);
    const id = events[0]!;
    expect((await ask(id, 'SAME_DAY')).status).toBe(201);
    expect((await ask(id, 'STANDARD')).status).toBe(409); // one at a time
    const request = await firstRequest(id, owner);
    expect(request).toMatchObject({
      status: 'PENDING',
      amountPaise: 90_000,
      feePaise: 2_700,
      payTo: 'demo@upi',
      dueOn: today(),
    });
    expect((await balance(id)).request.id).toBe(request.id);
    expect((await owner.get('/api/dashboard')).body.summary?.payoutRequests ?? 1).toBe(1);
    // The owner answers the request instead of entering a second payment next to it.
    const direct = { eventId: id, amountPaise: 100, method: 'UPI', paidOn: today() };
    expect((await owner.post('/api/payouts', direct)).status).toBe(409);
    expect((await organiser.post(`/api/payouts/requests/${request.id}/pay`, {})).status).toBe(403);
    // Changing the rates later does not change what was agreed.
    await owner.put('/api/payouts/settings', { sameDayBps: 1000, nextDayBps: 500 });
    expect((await pay(request.id, today())).status).toBe(200);
    expect((await pay(request.id, today())).status).toBe(409);
    expect(await balance(id)).toMatchObject({ duePaise: 0, settledPaise: 90_000, request: null });
    const paid = (await organiser.get('/api/payouts')).body.payouts[0];
    expect(paid).toMatchObject({ amountPaise: 90_000, feePaise: 2_700 });
  });

  it('a payout that comes late costs only what the slower speed costs', async () => {
    await owner.put('/api/payouts/settings', { sameDayBps: 300, nextDayBps: 100 });
    const asked = today();
    for (const id of events.slice(1, 4)) await ask(id, 'SAME_DAY');
    advance(2 * DAY);
    const fees: number[] = [];
    for (const [i, id] of events.slice(1, 4).entries()) {
      const request = await firstRequest(id);
      expect((await pay(request.id, addDays(asked, -1))).status).toBe(409);
      expect((await pay(request.id, addDays(asked, 9))).status).toBe(409);
      expect((await pay(request.id, addDays(asked, i))).status).toBe(200);
      fees.push((await organiser.get('/api/payouts')).body.payouts[0].feePaise);
    }
    expect(fees).toEqual([2_700, 900, 0]);
  });

  it('can be withdrawn or declined, and are private to each organiser', async () => {
    const id = await finished();
    advance(60 * DAY);
    await ask(id, 'STANDARD');
    let request = await firstRequest(id);
    expect(request.feePaise).toBe(0);
    expect(await firstRequest(id, other)).toBeUndefined();
    expect((await ask(id, 'STANDARD', other)).status).toBe(404);
    const withdraw = `/api/payouts/requests/${request.id}/withdraw`;
    expect((await other.post(withdraw)).status).toBe(404);
    expect((await organiser.post(withdraw)).status).toBe(200);
    expect((await organiser.post(withdraw)).status).toBe(409);
    await ask(id, 'NEXT_DAY');
    request = await firstRequest(id);
    const decline = { reason: 'Send your UPI ID again' };
    await owner.post(`/api/payouts/requests/${request.id}/decline`, decline);
    expect(await firstRequest(id)).toMatchObject({
      status: 'DECLINED',
      declineReason: decline.reason,
    });
    // Voiding a wrong entry lets the organiser ask again.
    await ask(id, 'STANDARD');
    await pay((await firstRequest(id)).id, today());
    const entry = (await owner.get('/api/payouts')).body.payouts[0];
    await owner.post(`/api/payouts/${entry.id}/void`);
    expect((await balance(id)).duePaise).toBe(90_000);
    expect((await ask(id, 'STANDARD')).status).toBe(201);
  });
});

describe('gate staff passwords', () => {
  const staff = async () => {
    const list = (await organiser.get('/api/staff')).body.staff;
    return list.find((s: { phone: string }) => s.phone === GATE);
  };
  const useCode = (code: string, phone = GATE, newPassword = 'NewPass11') =>
    client(ctx.app).post('/api/auth/staff-reset', { phone, code, newPassword });
  const newCode = async () =>
    (await organiser.post(`/api/staff/${(await staff()).id}/reset-code`)).body.code as string;

  it('are reset only with a code from the organiser, once', async () => {
    const first = await newCode();
    const code = await newCode(); // the newest one counts
    expect(code).toMatch(/^\d{6}$/);
    if (first !== code) expect((await useCode(first)).status).toBe(400);
    expect((await useCode(code, ORGANISER)).status).toBe(400); // not for organisers
    expect((await useCode(code)).status).toBe(200);
    expect((await useCode(code)).status).toBe(400);
    expect((await gate.get('/api/gate/events')).status).toBe(401); // signed out everywhere
    gate = await client(ctx.app).login(GATE, 'NewPass11');
    const stored = await ctx.db.selectFrom('staff_reset_codes').selectAll().execute();
    expect(JSON.stringify(stored)).not.toContain(code);
  });

  it('five wrong tries kill the code', async () => {
    const code = await newCode();
    const wrong = code === '000000' ? '111111' : '000000';
    await Promise.all(Array.from({ length: 5 }, () => useCode(wrong)));
    expect((await useCode(code)).status).toBe(400);
  });

  it('cannot be reset by email, by another organiser, or directly by the organiser', async () => {
    const id = (await staff()).id;
    await ctx.db
      .updateTable('users')
      .set({ email: 'g@example.com' })
      .where('id', '=', id)
      .execute();
    await client(ctx.app).post('/api/auth/forgot', { email: 'g@example.com' });
    await new Promise((r) => setTimeout(r, 60));
    expect(mails).toHaveLength(0);
    expect((await other.post(`/api/staff/${id}/reset-code`)).status).toBe(403);
    const direct = `/api/staff/${id}/password`;
    expect((await organiser.post(direct, { password: PASSWORD })).status).toBe(403);
    expect((await gate.post(`/api/staff/${id}/reset-code`)).status).toBe(403);
  });

  it('a disabled account stays out, whatever is reset', async () => {
    const id = (await staff()).id;
    const code = await newCode();
    await organiser.patch(`/api/staff/${id}`, { active: false });
    expect((await useCode(code)).status).toBe(400);
    expect((await organiser.post(`/api/staff/${id}/reset-code`)).status).toBe(409);
    expect((await owner.post(`/api/staff/${id}/password`, { password: PASSWORD })).status).toBe(
      409,
    );
    await organiser.patch(`/api/staff/${id}`, { active: true });

    await owner.patch(`/api/organisers/${otherId}`, { active: false });
    await client(ctx.app).post('/api/auth/forgot', { email: 'other@example.com' });
    await new Promise((r) => setTimeout(r, 60));
    expect(mails).toHaveLength(0);
    await owner.patch(`/api/organisers/${otherId}`, { active: true });
  });
});

describe('the owner sees and controls everything', () => {
  it('lists every login without any password and can reset them', async () => {
    const people = (await owner.get('/api/staff')).body.staff;
    expect(new Set(people.map((p: { role: string }) => p.role))).toEqual(
      new Set(['ORGANISER', 'GATE_STAFF']),
    );
    expect(JSON.stringify(people)).not.toMatch(/password|hash/i);
    const target = people.find((p: { phone: string }) => p.phone === '9000000066');
    const reset = `/api/staff/${target.id}/password`;
    expect((await owner.post(reset, { password: 'Changed99' })).status).toBe(200);
    expect((await other.get('/api/events')).status).toBe(401);
    other = await client(ctx.app).login('9000000066', 'Changed99');
    const again = (await owner.get('/api/staff')).body.staff;
    const seen = again.find((p: { id: string }) => p.id === target.id);
    expect(seen.lastLoginAt).not.toBeNull();
    // An organiser never sees other organisers' logins.
    const own = (await organiser.get('/api/staff')).body.staff;
    expect(own.every((p: { role: string }) => p.role === 'GATE_STAFF')).toBe(true);
    expect((await other.get('/api/staff')).body.staff).toHaveLength(0);
  });

  it('shows who scanned how much, per event and per person', async () => {
    const id = await publishEvent(organiser, { capacity: 10, startsAt: soon() });
    const codes = (await cash(id, 3)).tickets.map((t: { code: string }) => t.code);
    const scan = (code: string, mode = 'ENTRY', who = gate) =>
      who.post('/api/gate/scan', { code, mode, eventId: id });
    for (const c of codes) await scan(c);
    await scan(codes[0]); // already inside
    await scan(codes[0], 'EXIT');
    await scan(codes[0], 'ENTRY', organiser);
    const activity = (await owner.get(`/api/events/${id}/gate`)).body.gate;
    expect(activity).toMatchObject({ inside: 3, arrived: 3 });
    expect(activity.staff).toHaveLength(2);
    expect(activity.staff[0]).toMatchObject({ entries: 3, exits: 1, rejected: 1 });
    const mine = `/api/events/${id}/scans?staffId=${activity.staff[0].id}`;
    expect((await organiser.get(mine)).body).toMatchObject({ total: 5, page: 1 });
    expect((await owner.get(`/api/events/${id}/scans`)).body.total).toBe(6);
    expect((await other.get(`/api/events/${id}/gate`)).status).toBe(404);
    expect((await other.get(`/api/events/${id}/scans`)).status).toBe(404);
    expect((await gate.get(`/api/events/${id}/gate`)).status).toBe(403);
    const person = (await owner.get('/api/staff')).body.staff.find(
      (p: { phone: string }) => p.phone === GATE,
    );
    expect(person).toMatchObject({ entries: 3, exits: 1, rejected: 1 });
  });

  it('opens one organiser top to bottom; nobody else can', async () => {
    const orgs = (await owner.get('/api/organisers')).body.organisers;
    const org = orgs.find((o: { id: string }) => o.id !== otherId);
    const detail = (await owner.get(`/api/organisers/${org.id}`)).body;
    expect(detail.sales.grossPaise).toBeGreaterThan(0);
    expect(detail.people.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(detail)).not.toMatch(/password|hash/i);
    expect((await organiser.get(`/api/organisers/${org.id}`)).status).toBe(403);
    const events = (await owner.get(`/api/events?organiserId=${org.id}`)).body;
    expect(events.total).toBe(org.eventCount);
    // An organiser cannot look at someone else's list with the same address.
    const own = (await other.get(`/api/events?organiserId=${org.id}`)).body;
    expect(own.total).toBe(0);
  });
});
