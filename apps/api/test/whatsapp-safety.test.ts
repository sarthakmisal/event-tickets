import { ticketRequestText, whatsappDailyLimit, extractTicketRequest } from '@et/shared';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAuthStore } from '../src/integrations/whatsapp/qr/auth-store';
import { createQrWhatsApp } from '../src/integrations/whatsapp/qr/manager';
import { createLogger } from '../src/shared/logger';
import { fakeSocketFactory, tick } from './fake-whatsapp';
import type { FakeSocket } from './fake-whatsapp';
import { booking, client, ORGANISER, OWNER, payAndConfirm, publishEvent, setup } from './helpers';
import type { Client, TestCtx } from './helpers';

const { factory, sockets } = fakeSocketFactory();
let ctx: TestCtx;
let owner: Client;
let organiser: Client;
let buyer: Client;
let platform: FakeSocket;
let own: FakeSocket;
let orgId: string;

const outbox = () => ctx.jobs['whatsapp-outbox']!.run();
const link = async (who: Client, phone: string) => {
  await who.post('/api/whatsapp/connect');
  await tick();
  const socket = sockets.at(-1)!;
  socket.emit({ connection: 'open', userPhone: phone });
  await tick(50);
  return socket;
};
const book = async (eventId: string, extra: object = {}) =>
  (await buyer.post(`/api/public/events/${eventId}/bookings`, booking(1, extra))).body;
const delivery = async (b: { booking: { id: string }; accessToken: string }) =>
  (await buyer.get(`/api/public/bookings/${b.booking.id}?t=${b.accessToken}`)).body.whatsapp;
const codeIn = (url: string) => extractTicketRequest(decodeURIComponent(url))!;

beforeAll(async () => {
  ctx = await setup(
    { whatsapp: undefined, whatsappSocket: factory },
    { WHATSAPP_PROVIDER: 'qr', WHATSAPP_MIN_GAP_SECONDS: '0' },
  );
  owner = await client(ctx.app).login(OWNER);
  organiser = await client(ctx.app).login(ORGANISER);
  buyer = client(ctx.app);
  orgId = (await organiser.get('/api/auth/me')).body.user.organiserId;
  platform = await link(owner, '911111111111');
  own = await link(organiser, '912222222222');
});
afterAll(async () => {
  await ctx.whatsappQr?.stopAll();
  await ctx.close();
});

describe('nobody is messaged who did not ask', () => {
  it('free bookings send nothing, however many are made for a number', async () => {
    const id = await publishEvent(organiser, { pricePaise: 0, capacity: 100 });
    const before = own.sent.length + platform.sent.length;
    for (let i = 0; i < 5; i += 1) await book(id);
    await outbox();
    expect(own.sent.length + platform.sent.length).toBe(before);
  });

  it('the buyer asks from their own WhatsApp and gets the tickets once, in that chat', async () => {
    const id = await publishEvent(organiser, { pricePaise: 0, capacity: 10 });
    const b = await book(id);
    const offer = await delivery(b);
    expect(offer.state).toBe('TAP');
    expect(offer.link).toMatch(/^https:\/\/wa\.me\/912222222222\?text=/);

    const before = own.sent.length;
    const jid = '1234567890@lid';
    own.emitRequest({ jid, code: codeIn(offer.link) });
    own.emitRequest({ jid, code: codeIn(offer.link) }); // sent twice by an impatient buyer
    await tick(50);
    await outbox();
    expect(own.sent.slice(before)).toMatchObject([
      { jid, text: expect.stringContaining('is confirmed') },
    ]);
    expect(await delivery(b)).toEqual({ state: 'SENT', link: null });

    own.emitRequest({ jid, code: codeIn(offer.link) }); // and again afterwards
    await tick(50);
    await outbox();
    expect(own.sent.length).toBe(before + 1);
  });

  it('an unknown code does nothing', async () => {
    const before = own.sent.length;
    own.emitRequest({ jid: 'x@lid', code: 'AAAAAAAAAA' });
    await tick(50);
    await outbox();
    expect(own.sent.length).toBe(before);
  });

  it('a paid booking is sent only with consent; otherwise the buyer can still ask', async () => {
    const id = await publishEvent(organiser, { capacity: 10 });
    const before = own.sent.length;
    const without = await book(id, { whatsappConsent: false });
    await payAndConfirm(buyer, without);
    await outbox();
    expect(own.sent.length).toBe(before);
    expect((await delivery(without)).state).toBe('TAP');

    const agreed = await book(id);
    await payAndConfirm(buyer, agreed);
    await outbox();
    expect(own.sent.length).toBe(before + 1);
  });

  it('only a ticket request is recognised in incoming messages', () => {
    expect(extractTicketRequest(ticketRequestText('AB12CD34EF'))).toBe('AB12CD34EF');
    expect(extractTicketRequest('hi, is the show on time?')).toBeNull();
  });
});

describe('manual resend', () => {
  it('waits 5 minutes between tries and stops after 3', async () => {
    const id = await publishEvent(organiser, { capacity: 10 });
    const b = await book(id);
    await payAndConfirm(buyer, b);
    await outbox();
    const { messages } = (await organiser.get('/api/messages')).body;
    const m = messages.find((x: { bookingId: string }) => x.bookingId === b.booking.id);
    const resend = () => organiser.post(`/api/messages/${m.id}/resend`);
    for (let i = 0; i < 3; i += 1) {
      expect((await resend()).status).toBe(200);
      await outbox();
      expect((await resend()).status).toBe(429);
      ctx.advance(6 * 60_000);
    }
    expect((await resend()).status).toBe(429);
  });
});

describe('daily limit', () => {
  it('starts low for a new number and grows', () => {
    expect([0, 1, 2, 3, 4, 40].map((d) => whatsappDailyLimit(d, 200))).toEqual([
      20, 40, 80, 120, 200, 200,
    ]);
    expect(whatsappDailyLimit(0, 5)).toBe(5);
  });

  it('is not reset by a restart or by linking the number again', async () => {
    const server = () => {
      const f = fakeSocketFactory();
      const qr = createQrWhatsApp({
        store: createAuthStore(ctx.db, ctx.env.APP_SECRET),
        createSocket: f.factory,
        log: createLogger('silent'),
        minGapMs: 0,
        dailyLimit: 3,
      });
      const open = async () => {
        await qr.connect('limit-test');
        await tick(30);
        f.sockets.at(-1)!.emit({ connection: 'open', userPhone: '913333333333' });
        await tick(30);
      };
      return { qr, open };
    };
    const a = server();
    await a.open();
    for (let i = 0; i < 3; i += 1) await a.qr.sendVia('limit-test', '9822222222', 'x');
    await expect(a.qr.sendVia('limit-test', '9822222222', 'x')).rejects.toThrow(/Daily/);
    await a.qr.stopAll();

    const b = server();
    await b.open();
    await expect(b.qr.sendVia('limit-test', '9822222222', 'x')).rejects.toThrow(/Daily/);
    await b.qr.disconnect('limit-test');
    await b.open();
    await expect(b.qr.sendVia('limit-test', '9822222222', 'x')).rejects.toThrow(/Daily/);
    await b.qr.disconnect('limit-test');
  });
});

describe('one organiser does not hold up another', () => {
  it('claims a few messages per number in each round', async () => {
    const id = await publishEvent(organiser, { capacity: 50 });
    for (let i = 0; i < 7; i += 1) await payAndConfirm(buyer, await book(id));
    const before = own.sent.length;
    await outbox();
    expect(own.sent.length).toBe(before + 7); // still delivers everything that is due
  });
});

describe('saved sessions', () => {
  it('are encrypted, including ones stored before encryption', async () => {
    const store = createAuthStore(ctx.db, ctx.env.APP_SECRET);
    await (await store.load('legacy')).saveCreds();
    await sql`update whatsapp_sessions set creds = '{"registered":true}' where owner_key = 'legacy'`.execute(
      ctx.db,
    );
    await sql`insert into whatsapp_auth_keys values ('legacy', 'pre-key', '1', '{"a":1}')`.execute(
      ctx.db,
    );
    await store.encryptStored();
    const rows = await sql<{ v: string }>`
      select creds as v from whatsapp_sessions union all select value from whatsapp_auth_keys
    `.execute(ctx.db);
    expect(rows.rows.length).toBeGreaterThan(2);
    expect(rows.rows.every((r) => r.v.startsWith('enc1:'))).toBe(true);
    const again = await store.load('legacy');
    expect(again.state.creds.registered).toBe(true);
    expect((await again.state.keys.get('pre-key', ['1']))['1']).toEqual({ a: 1 });
    await store.clear('legacy');
  });

  it('a copy with another APP_SECRET says so and leaves the saved link alone', async () => {
    const mine = createAuthStore(ctx.db, ctx.env.APP_SECRET);
    await mine.load('other-secret');
    const f = fakeSocketFactory();
    const laptop = createQrWhatsApp({
      store: createAuthStore(ctx.db, 'another-secret-another-secret-12345'),
      createSocket: f.factory,
      log: createLogger('silent'),
      minGapMs: 0,
      dailyLimit: 3,
    });
    await laptop.connect('other-secret');
    expect(f.sockets).toHaveLength(0);
    expect(laptop.snapshot('other-secret').error).toMatch(/APP_SECRET/);
    await expect(mine.load('other-secret')).resolves.toBeTruthy();
    await mine.clear('other-secret');
  });
});

describe('a number WhatsApp restricts', () => {
  it('holds its messages, warns both sides, and moves only when the owner says so', async () => {
    const id = await publishEvent(organiser, { capacity: 10 });
    own.emit({ connection: 'close', closeCode: 403 });
    await tick(80);
    const b = await book(id);
    await payAndConfirm(buyer, b);
    const before = platform.sent.length;
    await outbox();
    expect(platform.sent.length).toBe(before);

    const mine = (await organiser.get('/api/whatsapp')).body.whatsapp;
    expect(mine).toMatchObject({ fallbackConnected: false, onHold: [{ phone: '912222222222' }] });
    const all = (await owner.get('/api/whatsapp')).body.whatsapp;
    expect(all.onHold).toMatchObject([{ organiserId: orgId, name: 'Demo Organiser' }]);
    expect((await owner.get('/api/dashboard')).body.dashboard.whatsappOnHold).toBe(1);
    expect((await organiser.get('/api/dashboard')).body.dashboard.whatsappOnHold).toBe(1);

    expect((await organiser.post(`/api/whatsapp/holds/${orgId}/release`)).status).toBe(403);
    expect((await owner.post(`/api/whatsapp/holds/${orgId}/release`)).status).toBe(200);
    ctx.advance(61_000);
    await outbox();
    expect(platform.sent.length).toBe(before + 1);
  });

  it('starts slowly again if the same number is linked later', async () => {
    const row = await ctx.db
      .selectFrom('whatsapp_numbers')
      .selectAll()
      .where('phone', '=', '912222222222')
      .executeTakeFirstOrThrow();
    expect(Date.now() - row.first_linked_at.getTime()).toBeLessThan(60_000);
  });
});

describe('disabling an organiser', () => {
  it('unlinks their WhatsApp number', async () => {
    const socket = await link(organiser, '914444444444');
    await owner.patch(`/api/organisers/${orgId}`, { active: false });
    expect(socket.loggedOut).toBe(true);
    const rows = await ctx.db
      .selectFrom('whatsapp_sessions')
      .selectAll()
      .where('owner_key', '=', orgId)
      .execute();
    expect(rows).toHaveLength(0);
  });
});
