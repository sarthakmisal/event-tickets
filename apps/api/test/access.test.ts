import { sql } from 'kysely';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  booking,
  client,
  GATE,
  inDays,
  ORGANISER,
  OWNER,
  PASSWORD,
  payAndConfirm,
  publishEvent,
  setup,
} from './helpers';
import type { Client, TestCtx } from './helpers';

/** Who may see and do what: buyer, gate staff, organiser, owner. */
let ctx: TestCtx;
let owner: Client;
let organiser: Client;
let gate: Client;
let buyer: Client;

beforeAll(async () => {
  ctx = await setup();
  owner = await client(ctx.app).login(OWNER);
  organiser = await client(ctx.app).login(ORGANISER);
  gate = await client(ctx.app).login(GATE);
  buyer = client(ctx.app);
});
afterAll(() => ctx.close());

const MONEY_SPLIT = /commission|platformFee|organiserShare|grossPaise/i;

async function sell(eventId: string, quantity = 1) {
  const created = (await buyer.post(`/api/public/events/${eventId}/bookings`, booking(quantity)))
    .body;
  return { created, paid: (await payAndConfirm(buyer, created)).body };
}

describe('buyer', () => {
  it('never receives the commission split or sales totals, on any public endpoint', async () => {
    const eventId = await publishEvent(organiser, { capacity: 10 });
    const { created, paid } = await sell(eventId);
    const t = created.accessToken;
    const id = created.booking.id;
    const answers = [
      created,
      paid,
      (await buyer.get(`/api/public/bookings/${id}?t=${t}`)).body,
      (await buyer.post(`/api/public/bookings/${id}/refresh?t=${t}`)).body,
      (await buyer.post(`/api/public/bookings/${id}/cancel?t=${t}`)).body,
      (await buyer.get('/api/public/events')).body,
      (await buyer.get(`/api/public/events/${eventId}`)).body,
      (await buyer.get(`/api/public/tickets/${paid.booking.tickets[0].code}`)).body,
    ];
    for (const body of answers) expect(JSON.stringify(body)).not.toMatch(MONEY_SPLIT);
    const tier = (await buyer.get(`/api/public/events/${eventId}`)).body.event.tiers[0];
    expect(Object.keys(tier).sort()).toEqual(['color', 'id', 'name', 'pricePaise', 'remaining']);
  });

  it('cannot open any panel endpoint', async () => {
    for (const url of ['dashboard', 'organisers', 'events', 'bookings', 'staff', 'messages'])
      expect((await buyer.get(`/api/${url}`)).status).toBe(401);
    expect((await buyer.get('/api/whatsapp')).status).toBe(401);
    expect((await buyer.get('/api/gate/events')).status).toBe(401);
  });
});

describe('gate staff', () => {
  it('sees only what scanning needs', async () => {
    const eventId = await publishEvent(organiser);
    await sell(eventId);
    const { events } = (await gate.get('/api/gate/events')).body;
    const mine = events.find((e: { id: string }) => e.id === eventId);
    expect(Object.keys(mine).sort()).toEqual(['id', 'inside', 'startsAt', 'title', 'venue']);
  });

  it('cannot open bookings, messages, staff, WhatsApp or cancellation', async () => {
    const eventId = await publishEvent(organiser);
    for (const url of ['dashboard', 'organisers', 'events', 'bookings', 'staff', 'messages'])
      expect((await gate.get(`/api/${url}`)).status).toBe(403);
    expect((await gate.get('/api/whatsapp')).status).toBe(403);
    expect((await gate.post(`/api/events/${eventId}/cancel-request`)).status).toBe(403);
  });
});

describe('organiser and commission', () => {
  it('sees it, and cannot change it by any route', async () => {
    const zero = { commissionBps: 0, commission_bps: 0 };
    const created = await organiser.post('/api/events', {
      title: 'Commission try',
      venue: 'Hall',
      startsAt: inDays(2),
      pricePaise: 1_000,
      capacity: 5,
      ...zero,
    });
    expect(created.body.event.commissionBps).toBe(1000);
    const id = created.body.event.id;
    const patched = await organiser.patch(`/api/events/${id}`, { title: 'Second try', ...zero });
    expect(patched.body.event.commissionBps).toBe(1000);
    const me = (await organiser.get('/api/auth/me')).body.user;
    expect((await organiser.patch(`/api/organisers/${me.organiserId}`, zero)).status).toBe(403);
  });
});

describe('cancelling an event', () => {
  it('without sales the organiser cancels alone', async () => {
    const id = await publishEvent(organiser);
    const res = await organiser.patch(`/api/events/${id}`, { status: 'CANCELLED' });
    expect(res.body.event.status).toBe('CANCELLED');
  });

  it('with sales the organiser asks and the owner decides', async () => {
    const id = await publishEvent(organiser);
    await sell(id);
    expect((await organiser.patch(`/api/events/${id}`, { status: 'CANCELLED' })).status).toBe(403);

    const asked = await organiser.post(`/api/events/${id}/cancel-request`);
    expect(asked.body.event).toMatchObject({ status: 'PUBLISHED' });
    expect(asked.body.event.cancelRequestedAt).toBeTruthy();
    expect((await owner.get('/api/dashboard')).body.dashboard.cancelRequests).toBe(1);

    // turned down
    await owner.delete(`/api/events/${id}/cancel-request`);
    expect((await organiser.get(`/api/events/${id}`)).body.event.cancelRequestedAt).toBeNull();

    // asked again and approved
    await organiser.post(`/api/events/${id}/cancel-request`);
    const done = await owner.patch(`/api/events/${id}`, { status: 'CANCELLED' });
    expect(done.body.event).toMatchObject({ status: 'CANCELLED', cancelRequestedAt: null });
    expect((await owner.get('/api/dashboard')).body.dashboard.cancelRequests).toBe(0);
  });

  it('someone still paying also blocks a cancellation by the organiser', async () => {
    const id = await publishEvent(organiser);
    await buyer.post(`/api/public/events/${id}/bookings`, booking());
    expect((await organiser.patch(`/api/events/${id}`, { status: 'CANCELLED' })).status).toBe(403);
  });
});

describe('disabling an organiser', () => {
  it('stops their sales and their access; tickets already sold still work', async () => {
    const res = await owner.post('/api/organisers', {
      name: 'Second Organiser',
      phone: '9000000055',
      email: 'second@example.com',
      password: PASSWORD,
      commissionBps: 500,
    });
    const orgId = res.body.organiser.id;
    const second = await client(ctx.app).login('9000000055');
    const eventId = await publishEvent(second);
    const { created, paid } = await sell(eventId);

    // another organiser's event does not exist for this one
    expect((await organiser.get(`/api/events/${eventId}`)).status).toBe(404);
    expect((await organiser.delete(`/api/events/${eventId}/cancel-request`)).status).toBe(404);

    await owner.patch(`/api/organisers/${orgId}`, { active: false });
    expect((await second.get('/api/events')).status).toBe(401);
    const listed = (await buyer.get('/api/public/events')).body.events;
    expect(listed.some((e: { id: string }) => e.id === eventId)).toBe(false);
    expect((await buyer.get(`/api/public/events/${eventId}`)).body.event.open).toBe(false);
    const late = await buyer.post(`/api/public/events/${eventId}/bookings`, booking());
    expect(late.status).toBe(404);

    const view = await buyer.get(
      `/api/public/bookings/${created.booking.id}?t=${created.accessToken}`,
    );
    expect(view.body.booking.tickets).toHaveLength(1);
    const scan = await owner.post('/api/gate/scan', {
      code: paid.booking.tickets[0].code,
      mode: 'ENTRY',
    });
    expect(scan.body.result.ok).toBe(true);

    await owner.patch(`/api/organisers/${orgId}`, { active: true });
    expect((await buyer.get(`/api/public/events/${eventId}`)).body.event.open).toBe(true);
  });
});

describe('signing out', () => {
  it('ends that session on the server, and only that one', async () => {
    const login = () =>
      request(ctx.app)
        .post('/api/auth/login')
        .set('X-Requested-With', 'fetch')
        .send({ login: ORGANISER, password: PASSWORD })
        .then((r) => r.headers['set-cookie']![0]!.split(';')[0]!);
    const [a, b] = [await login(), await login()];
    const me = (cookie: string) => request(ctx.app).get('/api/auth/me').set('Cookie', cookie);
    expect((await me(a)).status).toBe(200);
    await request(ctx.app)
      .post('/api/auth/logout')
      .set('X-Requested-With', 'fetch')
      .set('Cookie', a);
    expect((await me(a)).status).toBe(401);
    expect((await me(b)).status).toBe(200);
  });
});

describe('totals', () => {
  it('stay correct beyond 200 bookings and beyond ₹2.15 crore', async () => {
    const id = await publishEvent(organiser, { capacity: 1000 });
    await sql`
      insert into bookings (event_id, customer_name, customer_phone, quantity, amount_paise, status,
        access_token, platform_fee_paise, organiser_share_paise)
      select ${id}::uuid, 'x', '9876500000', 1, 10000000, 'PAID', 't' || g, 1000000, 9000000
      from generate_series(1, 250) g
    `.execute(ctx.db);
    const { event } = (await organiser.get(`/api/events/${id}`)).body;
    expect(event.sales).toEqual({
      paidBookings: 250,
      grossPaise: 2_500_000_000,
      cashPaise: 0,
      platformFeePaise: 250_000_000,
      organiserSharePaise: 2_250_000_000,
      chargesPaise: 0,
    });
    const dashboard = await owner.get('/api/dashboard');
    expect(dashboard.status).toBe(200);
    expect(dashboard.body.dashboard.grossPaise).toBeGreaterThanOrEqual(2_500_000_000);
  });
});
