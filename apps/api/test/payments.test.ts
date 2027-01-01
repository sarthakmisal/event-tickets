import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createRazorpayGateway } from '../src/integrations/payments/razorpay.gateway';
import { nextCheckDelayMs } from '../src/modules/payments/payments.service';
import { fakeRazorpay } from './fake-razorpay';
import { booking, client, ORGANISER, OWNER, publishEvent, setup } from './helpers';
import type { Client, TestCtx } from './helpers';

/**
 * Every money path, against the real Razorpay client code talking to an in-memory Razorpay API.
 * The rule under test: tickets only for money the provider confirms; money without tickets goes back.
 */
const secrets = { keyId: 'rzp_test_key', keySecret: 'key-secret-123', webhookSecret: 'whsec-456' };
const rz = fakeRazorpay(secrets);
let ctx: TestCtx;
let organiser: Client;
let anon: Client;

beforeAll(async () => {
  ctx = await setup({ gateway: createRazorpayGateway({ ...secrets, fetch: rz.fetch }) });
  organiser = await client(ctx.app).login(ORGANISER);
  anon = client(ctx.app);
});
afterAll(() => ctx.close());

interface Created {
  booking: { id: string };
  payment: { orderId: string; amountPaise: number };
  accessToken: string;
}

async function book(
  opts: { qty?: number; price?: number; capacity?: number; eventId?: string } = {},
) {
  const eventId =
    opts.eventId ??
    (await publishEvent(organiser, {
      pricePaise: opts.price ?? 20_000,
      capacity: opts.capacity ?? 5,
    }));
  const res = await anon.post(`/api/public/events/${eventId}/bookings`, booking(opts.qty ?? 1));
  expect(res.status).toBe(201);
  return { eventId, created: res.body as Created };
}
const q = (c: Created) => `?t=${encodeURIComponent(c.accessToken)}`;
const view = async (c: Created) =>
  (await anon.get(`/api/public/bookings/${c.booking.id}${q(c)}`)).body.booking;
const confirm = (c: Created, body: object) =>
  anon.post(`/api/public/bookings/${c.booking.id}/confirm${q(c)}`, body);
const hook = (w: { raw: string; signature: string; eventId: string }) =>
  request(ctx.app)
    .post('/api/webhooks/razorpay')
    .set('Content-Type', 'application/json')
    .set('x-razorpay-signature', w.signature)
    .set('x-razorpay-event-id', w.eventId)
    .send(w.raw);
const job = (name: string) => ctx.jobs[name]!.run();
/** Lets every open payment become due for its next provider check. */
async function reconcile() {
  ctx.advance(61_000);
  await job('reconcile-payments');
}
const row = (c: Created) =>
  ctx.db
    .selectFrom('payments')
    .selectAll()
    .where('booking_id', '=', c.booking.id)
    .executeTakeFirstOrThrow();
const events = async (c: Created) =>
  (
    await ctx.db
      .selectFrom('payment_events')
      .select('kind')
      .where('payment_id', '=', (await row(c)).id)
      .orderBy('created_at')
      .execute()
  ).map((e) => e.kind);
const ticketCount = async (c: Created) =>
  (await ctx.db.selectFrom('tickets').select('id').where('booking_id', '=', c.booking.id).execute())
    .length;
const messageCount = async (c: Created) =>
  (
    await ctx.db
      .selectFrom('messages')
      .select('id')
      .where('booking_id', '=', c.booking.id)
      .execute()
  ).length;
const remaining = async (eventId: string) =>
  (await anon.get(`/api/public/events/${eventId}`)).body.event.remaining as number;
/** Each test leaves the fake provider healthy. */
const healthy = () => {
  rz.state.mode = 'up';
  rz.state.refundOutcome = 'processed';
};

describe('getting paid', () => {
  it('does not isolate Razorpay Checkout from the booking page', async () => {
    const res = await anon.get('/healthz');
    expect(res.headers['cross-origin-opener-policy']).toBeUndefined();
  });

  it('issues tickets only after Razorpay confirms the capture (checkout path)', async () => {
    const { created } = await book({ qty: 2 });
    const paid = await confirm(created, rz.checkoutResult(rz.pay(created.payment.orderId)));
    expect(paid.status).toBe(200);
    expect(paid.body.booking).toMatchObject({
      status: 'PAID',
      payment: { status: 'CAPTURED', method: 'upi', refundStatus: 'NONE' },
    });
    expect(await ticketCount(created)).toBe(2);
    expect(await messageCount(created)).toBe(1);
    expect(await events(created)).toEqual(['PAYMENT_CAPTURED', 'TICKETS_ISSUED']);
    expect(rz.state.calls).toContain(`GET /payments/${(await row(created)).provider_payment_id}`);
  });

  it('browser closed right after paying: reconciliation finds the money and issues tickets', async () => {
    const { created } = await book();
    rz.pay(created.payment.orderId); // paid, but the confirm and the webhook never arrive
    expect((await view(created)).status).toBe('PENDING');
    await reconcile();
    expect(await view(created)).toMatchObject({ status: 'PAID', payment: { status: 'CAPTURED' } });
    expect(await messageCount(created)).toBe(1);
  });

  it('the booking page poll (refresh) re-checks with Razorpay and settles it too', async () => {
    const { created } = await book();
    rz.pay(created.payment.orderId);
    const res = await anon.post(`/api/public/bookings/${created.booking.id}/refresh${q(created)}`);
    expect(res.body.booking.status).toBe('PAID');
  });

  it('Razorpay down during confirm: shows "confirming", issues nothing, finishes later', async () => {
    const { created } = await book();
    const attempt = rz.pay(created.payment.orderId);
    rz.state.mode = 'network';
    const res = await confirm(created, rz.checkoutResult(attempt));
    expect(res.status).toBe(200);
    expect(res.body.booking).toMatchObject({
      status: 'PENDING',
      payment: { status: 'AUTHORIZED' },
    });
    expect(await ticketCount(created)).toBe(0);
    healthy();
    await reconcile();
    expect((await view(created)).status).toBe('PAID');
  });

  it('manual-capture accounts: an authorized payment is captured, then fulfilled', async () => {
    const { created } = await book();
    const attempt = rz.pay(created.payment.orderId, 'authorized');
    const res = await confirm(created, rz.checkoutResult(attempt));
    expect(res.body.booking.status).toBe('PAID');
    expect(rz.payments.get(attempt.id)!.status).toBe('captured');
    expect(rz.state.calls).toContain(`POST /payments/${attempt.id}/capture`);
  });

  it('rejects and records a forged checkout signature', async () => {
    const { created } = await book();
    const attempt = rz.pay(created.payment.orderId);
    const res = await confirm(created, {
      ...rz.checkoutResult(attempt),
      signature: 'f'.repeat(64),
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('PAYMENT_FAILED');
    expect(await events(created)).toContain('BAD_SIGNATURE');
    expect(await ticketCount(created)).toBe(0);
  });

  it('confirm, webhook, refresh and reconciliation racing issue tickets exactly once', async () => {
    const { created } = await book({ qty: 3 });
    const attempt = rz.pay(created.payment.orderId);
    ctx.advance(61_000);
    await Promise.all([
      confirm(created, rz.checkoutResult(attempt)),
      hook(rz.webhook('payment.captured', { payment: attempt })),
      hook(rz.webhook('order.paid', { payment: attempt })),
      anon.post(`/api/public/bookings/${created.booking.id}/refresh${q(created)}`),
      job('reconcile-payments'),
    ]);
    expect((await view(created)).status).toBe('PAID');
    expect(await ticketCount(created)).toBe(3);
    expect(await messageCount(created)).toBe(1);
    expect((await events(created)).filter((k) => k === 'TICKETS_ISSUED')).toHaveLength(1);
  });

  it('if the order cannot be created, the customer is told and the seats are released', async () => {
    const eventId = await publishEvent(organiser, { pricePaise: 10_000, capacity: 2 });
    rz.state.mode = '500';
    const res = await anon.post(`/api/public/events/${eventId}/bookings`, booking(2));
    healthy();
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('UPSTREAM');
    expect(await remaining(eventId)).toBe(2);
  });
});

describe('failed payments', () => {
  it('records why an attempt failed; a retry on the same order still works', async () => {
    const { created } = await book();
    const failed = rz.pay(created.payment.orderId, 'failed');
    expect((await hook(rz.webhook('payment.failed', { payment: failed }))).status).toBe(200);
    expect(await view(created)).toMatchObject({
      status: 'PENDING',
      payment: {
        status: 'FAILED',
        failureReason: 'Your bank declined the payment',
        failedAttempts: 1,
      },
    });
    expect(await ticketCount(created)).toBe(0);

    const ok = rz.pay(created.payment.orderId);
    expect((await confirm(created, rz.checkoutResult(ok))).body.booking.status).toBe('PAID');
    expect((await view(created)).payment.failureReason).toBeNull();

    // Razorpay may deliver the old failure late: a paid order never moves back.
    await hook(rz.webhook('payment.failed', { payment: failed }));
    await reconcile();
    expect(await view(created)).toMatchObject({ status: 'PAID', payment: { status: 'CAPTURED' } });
  });

  it('reconciliation alone also picks up failures (with every attempt counted)', async () => {
    const { created } = await book();
    rz.pay(created.payment.orderId, 'failed');
    rz.pay(created.payment.orderId, 'failed');
    await reconcile();
    expect((await view(created)).payment).toMatchObject({ status: 'FAILED', failedAttempts: 2 });
  });
});

describe('money without a booking goes back automatically', () => {
  it('a late payment is honoured when seats are still free', async () => {
    const { created } = await book();
    ctx.advance(16 * 60_000);
    await job('expire-holds');
    expect((await view(created)).status).toBe('EXPIRED');
    const attempt = rz.pay(created.payment.orderId);
    await hook(rz.webhook('payment.captured', { payment: attempt }));
    expect((await view(created)).status).toBe('PAID');
  });

  it('a late payment after the seats were sold is refunded, once, and the customer is told', async () => {
    const { eventId, created: late } = await book({ capacity: 1 });
    ctx.advance(16 * 60_000);
    await job('expire-holds');
    const { created: other } = await book({ eventId });
    await confirm(other, rz.checkoutResult(rz.pay(other.payment.orderId)));

    const attempt = rz.pay(late.payment.orderId);
    await hook(rz.webhook('payment.captured', { payment: attempt }));
    expect(await view(late)).toMatchObject({
      status: 'EXPIRED',
      needsRefund: true,
      payment: { status: 'CAPTURED', refundStatus: 'NONE' },
    });
    expect(await ticketCount(late)).toBe(0);

    await job('refunds');
    await job('refunds'); // a second run must not refund again
    const after = await view(late);
    expect(after.payment).toMatchObject({ status: 'REFUNDED', refundStatus: 'PROCESSED' });
    expect(after.payment.refundedAt).not.toBeNull();
    const refunds = [...rz.refunds.values()].filter((r) => r.payment_id === attempt.id);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]!.amount).toBe(20_000);
    expect(await events(late)).toEqual(
      expect.arrayContaining(['LATE_PAYMENT_REFUND', 'REFUND_PROCESSED']),
    );
  });

  it('a pending refund is followed until Razorpay settles it (webhook or polling)', async () => {
    rz.state.refundOutcome = 'pending';
    const viaHook = await lateRefundable();
    const viaPoll = await lateRefundable();
    await job('refunds');
    expect((await view(viaHook)).payment.refundStatus).toBe('PENDING');
    expect((await view(viaPoll)).payment.refundStatus).toBe('PENDING');

    const hookRow = await row(viaHook);
    const settled = rz.settleRefund(hookRow.refund_id!, 'processed');
    expect((await hook(rz.webhook('refund.processed', { refund: settled }))).status).toBe(200);
    expect((await view(viaHook)).payment.refundStatus).toBe('PROCESSED');

    rz.settleRefund((await row(viaPoll)).refund_id!, 'processed');
    ctx.advance(31 * 60_000);
    await job('refunds');
    expect((await view(viaPoll)).payment.refundStatus).toBe('PROCESSED');
    healthy();
  });

  it('a refund Razorpay rejects is marked FAILED for a human, never silently dropped', async () => {
    rz.state.refundOutcome = 'failed';
    const c = await lateRefundable();
    await job('refunds');
    expect((await view(c)).payment.refundStatus).toBe('FAILED');
    const rows = await organiser.get('/api/bookings');
    const listed = rows.body.bookings.find((b: { id: string }) => b.id === c.booking.id);
    expect(listed.payment.refundStatus).toBe('FAILED');
    healthy();
  });

  it('refunds survive provider outages and are never issued twice', async () => {
    const c = await lateRefundable();
    rz.state.mode = '500';
    await job('refunds');
    let r = await row(c);
    expect(r).toMatchObject({ refund_status: 'NONE', refund_attempts: 1 });
    healthy();
    await job('refunds'); // not due yet (backoff)
    expect((await row(c)).refund_status).toBe('NONE');
    ctx.advance(11 * 60_000);
    await job('refunds');
    r = await row(c);
    expect(r.refund_status).toBe('PROCESSED');
    expect(
      [...rz.refunds.values()].filter((x) => x.payment_id === r.provider_payment_id),
    ).toHaveLength(1);
  });

  it('a refund whose answer got lost is not repeated (same idempotency key on retry)', async () => {
    const c = await lateRefundable();
    rz.state.loseNextRefundResponse = true;
    await job('refunds');
    expect((await row(c)).refund_status).toBe('NONE'); // we do not know yet
    ctx.advance(11 * 60_000);
    await job('refunds');
    const r = await row(c);
    expect(r.refund_status).toBe('PROCESSED');
    expect(
      [...rz.refunds.values()].filter((x) => x.payment_id === r.provider_payment_id),
    ).toHaveLength(1);
  });

  it('a captured amount that does not match the order never issues tickets and is refunded', async () => {
    const { created } = await book({ price: 30_000 });
    const odd = rz.pay(created.payment.orderId, 'captured', 100);
    await hook(rz.webhook('payment.captured', { payment: odd }));
    expect(await view(created)).toMatchObject({ status: 'PENDING', needsRefund: true });
    expect(await ticketCount(created)).toBe(0);
    await job('refunds');
    expect((await view(created)).payment.refundStatus).toBe('PROCESSED');
    expect([...rz.refunds.values()].find((r) => r.payment_id === odd.id)!.amount).toBe(100);
  });

  it('cancelling an event refunds every paid booking and voids the tickets', async () => {
    const eventId = await publishEvent(organiser, { pricePaise: 15_000, capacity: 5 });
    const paid: Created[] = [];
    for (let i = 0; i < 2; i += 1) {
      const { created } = await book({ eventId });
      await confirm(created, rz.checkoutResult(rz.pay(created.payment.orderId)));
      paid.push(created);
    }
    const owner = await client(ctx.app).login(OWNER);
    expect((await owner.patch(`/api/events/${eventId}`, { status: 'CANCELLED' })).status).toBe(200);
    await job('refunds');
    for (const c of paid) {
      const b = await view(c);
      expect(b).toMatchObject({ status: 'CANCELLED', payment: { refundStatus: 'PROCESSED' } });
      expect(b.tickets.every((t: { state: string }) => t.state === 'VOID')).toBe(true);
    }
  });

  it('a refund made in the Razorpay dashboard voids the tickets', async () => {
    const { created } = await book();
    const attempt = rz.pay(created.payment.orderId);
    await confirm(created, rz.checkoutResult(attempt));
    attempt.status = 'refunded';
    const manual = {
      id: 'rfnd_dashboard_1',
      entity: 'refund' as const,
      payment_id: attempt.id,
      amount: 20_000,
      status: 'processed' as const,
    };
    await hook(rz.webhook('refund.processed', { refund: manual }));
    const b = await view(created);
    expect(b).toMatchObject({ status: 'CANCELLED', payment: { status: 'REFUNDED' } });
    expect(b.tickets.every((t: { state: string }) => t.state === 'VOID')).toBe(true);
  });
});

describe('going back from checkout', () => {
  it('releases the seats when nothing was paid', async () => {
    const { eventId, created } = await book({ capacity: 1 });
    expect(await remaining(eventId)).toBe(0);
    const res = await anon.post(`/api/public/bookings/${created.booking.id}/cancel${q(created)}`);
    expect(res.body.booking.status).toBe('CANCELLED');
    expect(await remaining(eventId)).toBe(1);
  });

  it('settles instead of cancelling when the money already arrived', async () => {
    const { created } = await book();
    rz.pay(created.payment.orderId);
    const res = await anon.post(`/api/public/bookings/${created.booking.id}/cancel${q(created)}`);
    expect(res.body.booking.status).toBe('PAID');
  });

  it('keeps the hold when Razorpay cannot be asked (no guessing)', async () => {
    const { created } = await book();
    rz.state.mode = 'network';
    const res = await anon.post(`/api/public/bookings/${created.booking.id}/cancel${q(created)}`);
    healthy();
    expect(res.body.booking.status).toBe('PENDING');
  });

  it('paying after going back is refunded automatically', async () => {
    const { created } = await book();
    await anon.post(`/api/public/bookings/${created.booking.id}/cancel${q(created)}`);
    rz.pay(created.payment.orderId); // the Razorpay window was still open in another tab
    await reconcile();
    expect(await view(created)).toMatchObject({ status: 'CANCELLED', needsRefund: true });
    await job('refunds');
    expect((await view(created)).payment.refundStatus).toBe('PROCESSED');
    expect(await ticketCount(created)).toBe(0);
  });
});

describe('webhook hygiene', () => {
  it('ignores duplicates by event id, rejects bad signatures, acknowledges unknown orders', async () => {
    const { created } = await book();
    const attempt = rz.pay(created.payment.orderId, 'failed');
    const delivery = rz.webhook('payment.failed', { payment: attempt }, 'evt_same_1');
    expect((await hook(delivery)).status).toBe(200);
    expect((await hook(delivery)).status).toBe(200);
    expect((await view(created)).payment.failedAttempts).toBe(1);
    const stored = await ctx.db
      .selectFrom('payment_events')
      .select('id')
      .where('provider_event_id', '=', 'evt_same_1')
      .execute();
    expect(stored).toHaveLength(1);

    expect((await hook({ ...delivery, signature: 'bad', eventId: 'evt_x' })).status).toBe(400);

    const stranger = { ...attempt, order_id: 'order_not_ours', id: 'pay_stranger' };
    expect((await hook(rz.webhook('payment.captured', { payment: stranger }))).status).toBe(200);
  });

  it('ignores events it does not act on', async () => {
    const w = rz.webhook('settlement.processed', {});
    expect((await hook(w)).status).toBe(200);
  });
});

describe('reconciliation schedule', () => {
  it('checks every minute while the customer is paying, then backs off to 6 hours', () => {
    expect(nextCheckDelayMs(1)).toBe(60_000);
    expect(nextCheckDelayMs(14)).toBe(60_000);
    expect(nextCheckDelayMs(15)).toBe(5 * 60_000);
    expect(nextCheckDelayMs(40)).toBe(6 * 3_600_000);
  });

  it('stops watching orders after three days', async () => {
    const { created } = await book();
    ctx.advance(3 * 24 * 3_600_000 + 60_000);
    rz.pay(created.payment.orderId);
    const before = rz.state.calls.length;
    await job('reconcile-payments');
    const asked = rz.state.calls
      .slice(before)
      .some((c) => c.includes(`/orders/${created.payment.orderId}/`));
    expect(asked).toBe(false);
  });
});

/** A booking whose payment arrived after its seats were sold: owed a refund. */
async function lateRefundable(): Promise<Created> {
  const { eventId, created } = await book({ capacity: 1 });
  ctx.advance(16 * 60_000);
  await job('expire-holds');
  const { created: other } = await book({ eventId });
  await confirm(other, rz.checkoutResult(rz.pay(other.payment.orderId)));
  await hook(rz.webhook('payment.captured', { payment: rz.pay(created.payment.orderId) }));
  return created;
}
