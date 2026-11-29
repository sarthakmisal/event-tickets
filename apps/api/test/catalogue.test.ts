import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { expandLayout } from '@et/shared';
import type { SeatLayout } from '@et/shared';
import { createAuthStore } from '../src/integrations/whatsapp/qr/auth-store';
import { fakeSocketFactory, tick } from './fake-whatsapp';
import {
  booking,
  client,
  inDays,
  ORGANISER,
  OWNER,
  payAndConfirm,
  publishEvent,
  setup,
} from './helpers';
import type { Client, TestCtx } from './helpers';

/**
 * The public catalogue and seat selection: ticket types, seat maps, availability under concurrency,
 * protection of sold seats when the organiser edits, posters, and tickets delivered as QR images.
 */
const { factory, sockets } = fakeSocketFactory();
let ctx: TestCtx;
let organiser: Client;
let owner: Client;
let anon: Client;

beforeAll(async () => {
  ctx = await setup(
    { whatsapp: undefined, whatsappSocket: factory },
    { WHATSAPP_PROVIDER: 'qr', WHATSAPP_MIN_GAP_SECONDS: '0' },
  );
  organiser = await client(ctx.app).login(ORGANISER);
  owner = await client(ctx.app).login(OWNER);
  anon = client(ctx.app);
});
afterAll(async () => {
  await ctx.whatsappQr?.stopAll();
  await ctx.close();
});

const tier = (name: string, rupees: number, capacity: number | null = null, color = '#14b8a6') => ({
  id: randomUUID(),
  name,
  pricePaise: rupees * 100,
  color,
  capacity,
});

/** Two sections: stalls A (4 seats, gold), B (4 seats, aisle after 2, silver); balcony C (3, silver). */
function smallHall(gold: string, silver: string): SeatLayout {
  return {
    stage: 'STAGE',
    sections: [
      {
        id: 'stalls',
        name: 'Stalls',
        rows: [
          { label: 'A', seats: 4, tierId: gold },
          { label: 'B', seats: 4, tierId: silver, gapsAfter: [2], reverse: true },
        ],
      },
      { id: 'balcony', name: 'Balcony', rows: [{ label: 'C', seats: 3, tierId: silver }] },
    ],
    blocked: ['stalls:A:1'],
  };
}

async function seatedEvent() {
  const id = await publishEvent(organiser, { pricePaise: 10_000, capacity: 5 });
  const gold = tier('Gold', 1000);
  const silver = tier('Silver', 500, null, '#a855f7');
  const res = await organiser.put(`/api/events/${id}/seating`, {
    mode: 'SEATED',
    tiers: [gold, silver],
    layout: smallHall(gold.id, silver.id),
  });
  expect(res.status).toBe(200);
  return { id, gold, silver, event: res.body.event };
}

const bookSeats = (eventId: string, seats: string[], phone = '9876500001') =>
  anon.post(`/api/public/events/${eventId}/bookings`, {
    customerName: 'Seat Buyer',
    customerPhone: phone,
    seats,
  });
const seatMap = async (eventId: string) =>
  (await anon.get(`/api/public/events/${eventId}/seats`)).body as {
    sold: string[];
    held: string[];
    tiers: { name: string; remaining: number; capacity: number }[];
  };

describe('layouts', () => {
  it('expands rows into keyed seats with aisles, reverse numbering and centring', () => {
    const { seats, width } = expandLayout(smallHall('g', 's'));
    const rowB = seats.filter((s) => s.row === 'B');
    expect(rowB.map((s) => s.number)).toEqual([4, 3, 2, 1]);
    expect(rowB.map((s) => s.x)).toEqual([0, 1, 3, 4]); // aisle after the 2nd seat
    expect(width).toBe(5);
    expect(seats.filter((s) => s.row === 'A')[0]!.x).toBe(0); // 4 seats centred in 5 -> offset 0
    expect(seats.find((s) => s.row === 'C')!.key).toBe('balcony:C:1');
  });
});

describe('ticket types and seat maps', () => {
  it('a seated event sells exactly its unblocked seats, priced per ticket type', async () => {
    const { id, event } = await seatedEvent();
    expect(event).toMatchObject({ seatingMode: 'SEATED', capacity: 10, pricePaise: 50_000 });
    expect(
      event.tiers.map((t: { name: string; capacity: number }) => [t.name, t.capacity]),
    ).toEqual([
      ['Gold', 3],
      ['Silver', 7],
    ]);
    const pub = (await anon.get(`/api/public/events/${id}`)).body.event;
    expect(pub).toMatchObject({ seatingMode: 'SEATED', remaining: 10, pricePaise: 50_000 });

    const res = await bookSeats(id, ['stalls:A:2', 'stalls:B:4']);
    expect(res.status).toBe(201);
    expect(res.body.payment.amountPaise).toBe(150_000);
    expect(res.body.booking.items).toEqual([
      { tierName: 'Gold', seatLabel: 'Stalls · A-2', pricePaise: 100_000 },
      { tierName: 'Silver', seatLabel: 'Stalls · B-4', pricePaise: 50_000 },
    ]);
    const map = await seatMap(id);
    expect(map.held.sort()).toEqual(['stalls:A:2', 'stalls:B:4']);
    expect(map.sold).toEqual([]);

    await payAndConfirm(anon, res.body);
    const after = await seatMap(id);
    expect(after.sold.sort()).toEqual(['stalls:A:2', 'stalls:B:4']);
    const paid = (
      await anon.get(`/api/public/bookings/${res.body.booking.id}?t=${res.body.accessToken}`)
    ).body.booking;
    expect(
      paid.tickets.map((t: { seatLabel: string; tierName: string }) => [t.tierName, t.seatLabel]),
    ).toEqual([
      ['Gold', 'Stalls · A-2'],
      ['Silver', 'Stalls · B-4'],
    ]);
  });

  it('refuses blocked, unknown and already-held seats', async () => {
    const { id } = await seatedEvent();
    expect((await bookSeats(id, ['stalls:A:1'])).status).toBe(400); // blocked
    expect((await bookSeats(id, ['stalls:Z:9'])).status).toBe(400);
    expect((await bookSeats(id, ['stalls:A:3'])).status).toBe(201);
    const again = await bookSeats(id, ['stalls:A:4', 'stalls:A:3'], '9876500002');
    expect(again.status).toBe(409);
    expect(again.body.error).toMatchObject({ code: 'SEAT_TAKEN', field: 'seats' });
    expect(again.body.error.message).toContain('A-3');
    expect((await seatMap(id)).held).toEqual(['stalls:A:3']); // the failed request held nothing
  });

  it('twenty buyers racing for the same two seats: exactly one wins', async () => {
    const { id } = await seatedEvent();
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        bookSeats(id, ['balcony:C:1', 'balcony:C:2'], `98765${String(10000 + i)}`),
      ),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(19);
  });

  it('a seat whose hold expired is free again, and a late payment for it is refunded', async () => {
    const { id } = await seatedEvent();
    const late = (await bookSeats(id, ['balcony:C:3'])).body;
    ctx.advance(16 * 60_000);
    await ctx.jobs['expire-holds']!.run();
    expect((await seatMap(id)).held).not.toContain('balcony:C:3');
    const winner = (await bookSeats(id, ['balcony:C:3'], '9876500003')).body;
    await payAndConfirm(anon, winner);

    const mock = ctx.mock!;
    const paid = mock.simulatePayment(late.payment.orderId);
    await anon.post(`/api/public/bookings/${late.booking.id}/confirm?t=${late.accessToken}`, paid);
    const view = (await anon.get(`/api/public/bookings/${late.booking.id}?t=${late.accessToken}`))
      .body.booking;
    expect(view).toMatchObject({ status: 'EXPIRED', needsRefund: true });
    expect(view.tickets).toHaveLength(0);
  });

  it('a late payment is honoured when its own seat is still free', async () => {
    const { id } = await seatedEvent();
    const late = (await bookSeats(id, ['stalls:B:1'])).body;
    ctx.advance(16 * 60_000);
    await ctx.jobs['expire-holds']!.run();
    const paid = ctx.mock!.simulatePayment(late.payment.orderId);
    await anon.post(`/api/public/bookings/${late.booking.id}/confirm?t=${late.accessToken}`, paid);
    const view = (await anon.get(`/api/public/bookings/${late.booking.id}?t=${late.accessToken}`))
      .body.booking;
    expect(view.status).toBe('PAID');
    expect(view.tickets[0].seatLabel).toBe('Stalls · B-1');
  });

  it('general admission with several ticket types keeps each type within its capacity', async () => {
    const id = await publishEvent(organiser, { pricePaise: 10_000, capacity: 5 });
    const early = tier('Early Bird', 300, 2);
    const vip = tier('VIP', 1500, 1);
    const set = await organiser.put(`/api/events/${id}/seating`, {
      mode: 'GENERAL',
      tiers: [early, vip],
    });
    expect(set.body.event).toMatchObject({ capacity: 3, pricePaise: 30_000 });

    const buy = (items: object[], phone = '9876500004') =>
      anon.post(`/api/public/events/${id}/bookings`, {
        customerName: 'Mixed Buyer',
        customerPhone: phone,
        items,
      });
    const ok = await buy([
      { tierId: early.id, quantity: 2 },
      { tierId: vip.id, quantity: 1 },
    ]);
    expect(ok.status).toBe(201);
    expect(ok.body.payment.amountPaise).toBe(2 * 30_000 + 150_000);
    const more = await buy([{ tierId: vip.id, quantity: 1 }], '9876500005');
    expect(more.status).toBe(409);
    expect(more.body.error.message).toBe('VIP: Sold out');
    // A plain quantity is ambiguous when there are several types.
    expect((await anon.post(`/api/public/events/${id}/bookings`, booking(1))).status).toBe(400);
  });

  it('protects what is sold when the organiser edits ticket types or the layout', async () => {
    const { id, gold, silver } = await seatedEvent();
    const sold = (await bookSeats(id, ['stalls:A:2'])).body;
    await payAndConfirm(anon, sold);
    const put = (body: object) => organiser.put(`/api/events/${id}/seating`, body);
    const layout = smallHall(gold.id, silver.id);

    // Removing the row, blocking the seat, or moving it to another type: refused.
    const noRowA = {
      ...layout,
      sections: [
        { ...layout.sections[0]!, rows: layout.sections[0]!.rows.slice(1) },
        layout.sections[1]!,
      ],
    };
    expect((await put({ mode: 'SEATED', tiers: [gold, silver], layout: noRowA })).status).toBe(409);
    expect(
      (
        await put({
          mode: 'SEATED',
          tiers: [gold, silver],
          layout: { ...layout, blocked: ['stalls:A:2'] },
        })
      ).status,
    ).toBe(409);
    expect(
      (await put({ mode: 'SEATED', tiers: [silver], layout: smallHall(silver.id, silver.id) }))
        .status,
    ).toBe(409);
    expect((await put({ mode: 'GENERAL', tiers: [{ ...gold, capacity: 10 }] })).status).toBe(409);

    // Adding a row and raising a price is fine; sold tickets keep the price paid.
    const bigger = structuredClone(layout);
    bigger.sections[1]!.rows.push({ label: 'D', seats: 5, tierId: silver.id });
    const ok = await put({
      mode: 'SEATED',
      tiers: [{ ...gold, pricePaise: 120_000 }, silver],
      layout: bigger,
    });
    expect(ok.status).toBe(200);
    expect(ok.body.event.capacity).toBe(15);
    const view = (await anon.get(`/api/public/bookings/${sold.booking.id}?t=${sold.accessToken}`))
      .body.booking;
    expect(view.items[0].pricePaise).toBe(100_000);
  });

  it('rejects broken layouts with a readable reason', async () => {
    const { id, gold, silver } = await seatedEvent();
    const dup = smallHall(gold.id, silver.id);
    dup.sections[0]!.rows.push({ label: 'A', seats: 2, tierId: gold.id });
    const res = await organiser.put(`/api/events/${id}/seating`, {
      mode: 'SEATED',
      tiers: [gold, silver],
      layout: dup,
    });
    expect(res.status).toBe(400);
    expect(res.body.error.message).toContain('row A appears twice');
    const unknownTier = smallHall(gold.id, randomUUID());
    expect(
      (
        await organiser.put(`/api/events/${id}/seating`, {
          mode: 'SEATED',
          tiers: [gold],
          layout: unknownTier,
        })
      ).status,
    ).toBe(400);
  });

  it('keeps editing simple for single-type events, and refuses ambiguous price edits', async () => {
    const id = await publishEvent(organiser, { pricePaise: 10_000, capacity: 5 });
    const res = await organiser.patch(`/api/events/${id}`, { pricePaise: 20_000, capacity: 8 });
    expect(res.body.event.tiers[0]).toMatchObject({ pricePaise: 20_000, capacity: 8 });
    await organiser.put(`/api/events/${id}/seating`, {
      mode: 'GENERAL',
      tiers: [tier('A', 100, 2), tier('B', 200, 2)],
    });
    expect((await organiser.patch(`/api/events/${id}`, { pricePaise: 5_000 })).status).toBe(409);
  });
});

describe('catalogue details and posters', () => {
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  );
  const upload = (who: Client, body: Buffer, type = 'image/png') =>
    who.upload('/api/media', body, type);

  it('uploads a poster, serves it cached, and shows it with the event details', async () => {
    const up = await upload(organiser, png);
    expect(up.status).toBe(201);
    const { id: mediaId, url } = up.body.media;
    const img = await request(ctx.app).get(url);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.headers['cache-control']).toContain('immutable');
    expect((await request(ctx.app).get(url).set('If-None-Match', `"${mediaId}"`)).status).toBe(304);

    const created = await organiser.post('/api/events', {
      title: 'Poster Show',
      venue: 'Hall',
      startsAt: inDays(4),
      pricePaise: 0,
      capacity: 10,
      category: 'Comedy',
      language: 'Hindi',
      city: 'Pune',
      durationMinutes: 90,
      ageLimit: '16+',
      posterId: mediaId,
    });
    expect(created.status).toBe(201);
    expect(created.body.event).toMatchObject({
      category: 'Comedy',
      city: 'Pune',
      durationMinutes: 90,
      posterUrl: url,
      bannerUrl: null,
      featured: false,
    });
  });

  it('rejects non-images, anonymous uploads and another organiser’s images', async () => {
    expect(
      (await upload(organiser, Buffer.from('<svg onload=alert(1)>'), 'image/png')).status,
    ).toBe(400);
    expect(
      (
        await request(ctx.app)
          .post('/api/media')
          .set('X-Requested-With', 'fetch')
          .set('Content-Type', 'image/png')
          .send(png)
      ).status,
    ).toBe(401);
    const foreign = await ctx.db
      .insertInto('organisers')
      .values({
        name: 'Other Org',
        phone: '9111111111',
        email: 'other@example.com',
        commission_bps: 0,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const theirs = await ctx.db
      .insertInto('media')
      .values({ organiser_id: foreign.id, content_type: 'image/png', bytes: png, size: png.length })
      .returning('id')
      .executeTakeFirstOrThrow();
    const id = await publishEvent(organiser);
    expect((await organiser.patch(`/api/events/${id}`, { posterId: theirs.id })).status).toBe(400);
  });

  it('only the owner can feature an event', async () => {
    const id = await publishEvent(organiser);
    expect((await organiser.patch(`/api/events/${id}`, { featured: true })).status).toBe(403);
    const res = await owner.patch(`/api/events/${id}`, { featured: true });
    expect(res.body.event.featured).toBe(true);
    const listed = (await anon.get('/api/public/events')).body.events.find(
      (e: { id: string }) => e.id === id,
    );
    expect(listed.featured).toBe(true);
  });
});

describe('tickets on WhatsApp', () => {
  async function linkNumber() {
    await owner.post('/api/whatsapp/connect');
    await tick();
    const socket = sockets.at(-1)!;
    socket.emit({ connection: 'open', userPhone: '919999999999' });
    // Deliver whatever earlier tests queued, so each test sees only its own messages.
    ctx.advance(60 * 60_000);
    await ctx.jobs['whatsapp-outbox']!.run();
    return socket;
  }

  it('sends one QR image per ticket, the first with the full confirmation', async () => {
    const socket = await linkNumber();
    const { id } = await seatedEvent();
    const res = await bookSeats(id, ['balcony:C:1', 'balcony:C:2']);
    await payAndConfirm(anon, res.body);
    const before = socket.sent.length;
    await ctx.jobs['whatsapp-outbox']!.run();
    const sent = socket.sent.slice(before);
    expect(sent).toHaveLength(2);
    expect(sent.every((m) => m.image && m.image.subarray(1, 4).toString() === 'PNG')).toBe(true);
    expect(sent[0]!.text).toContain('is confirmed');
    expect(sent[0]!.text).toContain('Silver × 2 (Balcony · C-1, Balcony · C-2)');
    expect(sent[0]!.text).toContain('Ticket 1 of 2');
    expect(sent[1]!.text).toMatch(/^🎟 Ticket 2 of 2: .*Balcony · C-2$/);
  });

  it('a send that breaks halfway resumes with the next ticket, never repeating one', async () => {
    const socket = await linkNumber();
    const { id } = await seatedEvent();
    const res = await bookSeats(id, ['stalls:A:2', 'stalls:A:3', 'stalls:A:4']);
    await payAndConfirm(anon, res.body);
    const before = socket.sent.length;
    socket.failAfter = before + 1; // the 2nd image fails
    await ctx.jobs['whatsapp-outbox']!.run();
    expect(socket.sent.length).toBe(before + 1);
    let msg = (await organiser.get('/api/messages')).body.messages.find(
      (m: { bookingId: string }) => m.bookingId === res.body.booking.id,
    );
    expect(msg).toMatchObject({ status: 'QUEUED', parts: 3, partsSent: 1 });

    socket.failAfter = null;
    ctx.advance(3 * 60_000);
    await ctx.jobs['whatsapp-outbox']!.run();
    const texts = socket.sent.slice(before).map((m) => m.text.split('\n').at(-1));
    expect(texts).toEqual([
      expect.stringContaining('Ticket 1 of 3'),
      expect.stringContaining('Ticket 2 of 3'),
      expect.stringContaining('Ticket 3 of 3'),
    ]);
    msg = (await organiser.get('/api/messages')).body.messages.find(
      (m: { bookingId: string }) => m.bookingId === res.body.booking.id,
    );
    expect(msg).toMatchObject({ status: 'SENT', partsSent: 3 });
  });

  it('serves the ticket QR as a PNG for downloads and the official API', async () => {
    const id = await publishEvent(organiser, { pricePaise: 0 });
    const res = await anon.post(`/api/public/events/${id}/bookings`, booking(1));
    const code = res.body.booking.tickets[0].code;
    const png = await request(ctx.app).get(`/api/public/tickets/${code}/qr.png`);
    expect(png.status).toBe(200);
    expect(png.headers['content-type']).toBe('image/png');
    expect((await request(ctx.app).get('/api/public/tickets/AAAAAAAAAA/qr.png')).status).toBe(404);
  });

  it('the gate shows the seat with the entry result', async () => {
    const { id } = await seatedEvent();
    const res = await bookSeats(id, ['stalls:B:2']);
    await payAndConfirm(anon, res.body);
    const view = (
      await anon.get(`/api/public/bookings/${res.body.booking.id}?t=${res.body.accessToken}`)
    ).body;
    const scan = await organiser.post('/api/gate/scan', {
      code: view.booking.tickets[0].code,
      mode: 'ENTRY',
    });
    expect(scan.body.result).toMatchObject({
      ok: true,
      ticketType: 'Silver',
      seatLabel: 'Stalls · B-2',
    });
  });
});

void createAuthStore;
