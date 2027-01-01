import type { ConfirmPaymentInput, PaymentStatus } from '@et/shared';
import type { Db, Executor, PaymentEventSource } from '../../db/schema';
import { GatewayUnavailableError } from '../../integrations/payments/gateway';
import type {
  PaymentGateway,
  ProviderPayment,
  ProviderRefund,
} from '../../integrations/payments/gateway';
import type { Clock } from '../../shared/clock';
import { AppError, badRequest } from '../../shared/errors';
import type { Logger } from '../../shared/logger';
import type { FulfilmentService } from '../bookings/fulfilment.service';
import { bookingsRepository } from '../bookings/bookings.repository';
import { canStillHonour } from '../bookings/inventory';
import { eventsRepository } from '../events/events.repository';
import { messagesRepository } from '../messaging/messages.repository';
import { ticketsRepository } from '../tickets/tickets.repository';
import { OPEN_PAYMENT_STATUSES, paymentsRepository } from './payments.repository';
import type { PaymentRow } from './payments.repository';

/** Orders are watched this long; a customer can still complete a payment after the hold ends. */
const WATCH_ORDERS_MS = 3 * 24 * 3_600_000;
const RECONCILE_BATCH = 25;
const REFUND_BATCH = 10;
const MAX_REFUND_ATTEMPTS = 8;
const REFRESH_THROTTLE_MS = 5_000;

/** Every minute while a customer is likely paying, then backing off up to every 6 hours. */
export const nextCheckDelayMs = (checks: number) =>
  checks < 15 ? 60_000 : Math.min(6 * 3_600_000, 5 * 60_000 * 2 ** (checks - 15));
const refundRetryDelayMs = (attempts: number) =>
  Math.min(6 * 3_600_000, 5 * 60_000 * 2 ** attempts);

/** How sure the provider is: a later state always beats an earlier one, whatever order we hear it in. */
const RANK: Record<ProviderPayment['status'], number> = {
  created: 0,
  failed: 1,
  authorized: 2,
  captured: 3,
  refunded: 4,
};

const isOpen = (status: PaymentStatus) =>
  (OPEN_PAYMENT_STATUSES as readonly string[]).includes(status);

interface ApplyContext {
  source: PaymentEventSource;
  providerEventId?: string | null;
  eventType?: string;
}

interface ApplyResult {
  status: PaymentStatus;
  /** An authorized attempt that still has to be captured. */
  capture: ProviderPayment | null;
  refundDue: boolean;
  duplicate: boolean;
}

/**
 * The money side of bookings. Every observation of a payment (browser checkout, webhook, our own
 * reconciliation polling) goes through `apply`, which moves the payment forward only and decides,
 * under row locks, whether the booking gets its tickets or the customer gets their money back.
 *
 * Guarantees:
 * - tickets are issued only for a payment the provider reports as captured, for the exact amount;
 * - a captured payment is never marked failed, and never fulfilled twice;
 * - money taken for a booking that cannot be honoured (hold expired and seats gone, booking cancelled,
 *   event cancelled, wrong amount) is refunded automatically, and the refund is tracked to the end;
 * - a missed webhook or a closed browser is recovered by reconciliation against the provider.
 */
export function createPaymentsService(deps: {
  db: Db;
  gateway: PaymentGateway;
  fulfilment: FulfilmentService;
  clock: Clock;
  log: Logger;
}) {
  const { db, gateway, fulfilment, clock, log } = deps;
  const lastRefresh = new Map<string, number>();
  let refundsRunning = false;

  async function apply(
    orderId: string,
    observed: ProviderPayment[],
    ctx: ApplyContext,
  ): Promise<ApplyResult | null> {
    const result = await db.transaction().execute(async (trx) => {
      const found = await paymentsRepository(trx).findByOrderId(orderId);
      if (!found) {
        await paymentsRepository(trx).recordEvent({
          paymentId: null,
          source: ctx.source,
          kind: 'UNKNOWN_ORDER',
          providerEventId: ctx.providerEventId,
          detail: { orderId, eventType: ctx.eventType },
        });
        return null;
      }
      const preview = await bookingsRepository(trx).findById(found.booking_id);
      if (!preview) return null;

      // Lock order is always event -> booking -> payment, matching the booking flow.
      const event = await eventsRepository(trx).lockById(preview.event_id);
      const booking = await bookingsRepository(trx).lockById(preview.id);
      const payment = await paymentsRepository(trx).lockById(found.id);
      if (!event || !booking || !payment) return null;
      const repo = paymentsRepository(trx);

      const attempts = observed.filter((p) => p.orderId === orderId);
      const best = [...attempts].sort((a, b) => RANK[b.status] - RANK[a.status])[0];

      const fresh = await repo.recordEvent({
        paymentId: payment.id,
        source: ctx.source,
        kind: best ? `PAYMENT_${best.status.toUpperCase()}` : 'NO_ATTEMPT',
        providerEventId: ctx.providerEventId,
        detail: {
          eventType: ctx.eventType,
          attempts: attempts.map((p) => ({
            id: p.paymentId,
            status: p.status,
            amount: p.amountPaise,
            method: p.method,
            error: p.error,
          })),
        },
      });
      const none: ApplyResult = {
        status: payment.status,
        capture: null,
        refundDue: false,
        duplicate: !fresh,
      };
      if (!fresh) return none; // this exact webhook was handled before
      if (!best) return none;

      const now = clock();
      const failed = attempts.filter((p) => p.status === 'failed');

      // --- refunded outside our refund flow (e.g. from the Razorpay dashboard) ---
      if (best.status === 'refunded') {
        if (payment.status === 'REFUNDED') return none;
        await repo.update(payment.id, {
          status: 'REFUNDED',
          provider_payment_id: payment.provider_payment_id ?? best.paymentId,
          refund_status: 'PROCESSED',
          refunded_at: now,
        });
        await cancelRefundedBooking(trx, booking.id, booking.status);
        return { ...none, status: 'REFUNDED' as const };
      }
      if (payment.status === 'REFUNDED') return none;

      // --- money captured ---
      if (best.status === 'captured') {
        if (payment.status === 'CAPTURED') {
          if (payment.provider_payment_id && payment.provider_payment_id !== best.paymentId) {
            log.error({ orderId, paymentId: best.paymentId }, 'second capture on a paid order');
            await repo.recordEvent({
              paymentId: payment.id,
              source: 'SYSTEM',
              kind: 'DUPLICATE_CAPTURE',
              detail: { paymentId: best.paymentId, amount: best.amountPaise },
            });
          }
          return none;
        }
        await repo.update(payment.id, {
          status: 'CAPTURED',
          provider_payment_id: best.paymentId,
          captured_paise: best.amountPaise,
          captured_at: now,
          method: best.method,
          failure_reason: null,
          failed_attempts: Math.max(payment.failed_attempts, failed.length),
        });
        const captured = { ...none, status: 'CAPTURED' as const };

        if (best.amountPaise !== payment.amount_paise || best.currency !== 'INR') {
          // Should never happen (the order fixes the amount). Never issue tickets on it; give it back.
          log.error(
            { orderId, got: best.amountPaise, want: payment.amount_paise, currency: best.currency },
            'payment amount mismatch',
          );
          await repo.recordEvent({
            paymentId: payment.id,
            source: 'SYSTEM',
            kind: 'AMOUNT_MISMATCH_REFUND',
            detail: { got: best.amountPaise, want: payment.amount_paise, currency: best.currency },
          });
          if (booking.status !== 'PAID') {
            await bookingsRepository(trx).update(booking.id, { needs_refund: true });
          }
          return { ...captured, refundDue: booking.status !== 'PAID' };
        }
        if (booking.status === 'PAID') return captured;

        const holdLive =
          booking.status === 'PENDING' &&
          booking.hold_expires_at !== null &&
          booking.hold_expires_at > now;
        if (!holdLive) {
          // Paid after the hold lapsed (or after cancelling): honour it only if seats are still free.
          const canHonour =
            booking.status !== 'CANCELLED' &&
            event.status === 'PUBLISHED' &&
            (await canStillHonour(trx, event, booking.id, now));
          if (!canHonour) {
            await bookingsRepository(trx).update(booking.id, {
              needs_refund: true,
              hold_expires_at: null,
              status: booking.status === 'PENDING' ? 'EXPIRED' : booking.status,
            });
            await repo.recordEvent({
              paymentId: payment.id,
              source: 'SYSTEM',
              kind: 'LATE_PAYMENT_REFUND',
              detail: { bookingStatus: booking.status, eventStatus: event.status },
            });
            return { ...captured, refundDue: true };
          }
        }
        await fulfilment.fulfil(trx, event, booking);
        await repo.recordEvent({ paymentId: payment.id, source: 'SYSTEM', kind: 'TICKETS_ISSUED' });
        return captured;
      }

      // Nothing below may touch a payment that already holds money.
      if (!isOpen(payment.status)) return none;

      // --- bank approved, not captured yet ---
      if (best.status === 'authorized') {
        if (payment.status !== 'AUTHORIZED') {
          await repo.update(payment.id, {
            status: 'AUTHORIZED',
            provider_payment_id: best.paymentId,
            method: best.method,
            failure_reason: null,
            next_check_at: new Date(now.getTime() + 30_000),
          });
        }
        return { ...none, status: 'AUTHORIZED' as const, capture: best };
      }

      // --- the attempt failed; the customer may try again on the same order ---
      if (best.status === 'failed') {
        // An approved attempt is not undone by another attempt failing.
        if (payment.status === 'AUTHORIZED') return none;
        const latest = failed[failed.length - 1] ?? best;
        await repo.update(payment.id, {
          status: 'FAILED',
          failure_reason: (latest.error ?? 'Payment failed').slice(0, 300),
          // Reconciliation sees every attempt; a webhook or checkout reports one new attempt.
          failed_attempts:
            ctx.source === 'RECONCILE'
              ? Math.max(payment.failed_attempts, failed.length)
              : payment.failed_attempts + 1,
          method: latest.method,
        });
        return { ...none, status: 'FAILED' as const };
      }
      return none;
    });

    if (result?.capture) {
      const pending = result.capture;
      // Webhooks must be answered quickly, so their captures run in the background.
      const run = captureAndApply(orderId, pending);
      if (ctx.source === 'WEBHOOK') void run;
      else await run;
    }
    // Owed refunds are started by the refund job (every minute), never inline with a payment update.
    return result;
  }

  async function captureAndApply(orderId: string, attempt: ProviderPayment): Promise<void> {
    try {
      const payment = await paymentsRepository(db).findByOrderId(orderId);
      if (!payment) return;
      const captured = await gateway.capture(attempt.paymentId, payment.amount_paise);
      await apply(orderId, [captured], { source: 'SYSTEM', eventType: 'capture' });
    } catch (err) {
      // Stays AUTHORIZED; reconciliation retries the capture.
      log.warn({ err, orderId }, 'payment capture failed, will retry');
    }
  }

  async function cancelRefundedBooking(trx: Executor, bookingId: string, status: string) {
    await bookingsRepository(trx).update(bookingId, {
      status: status === 'PENDING' || status === 'PAID' ? 'CANCELLED' : undefined,
      needs_refund: true,
      hold_expires_at: null,
    });
    await ticketsRepository(trx).voidForBooking(bookingId);
    await messagesRepository(trx).dropPending({ bookingId });
  }

  async function applyRefund(
    payment: PaymentRow,
    refund: ProviderRefund,
    source: PaymentEventSource,
    providerEventId?: string | null,
  ): Promise<void> {
    await db.transaction().execute(async (trx) => {
      const repo = paymentsRepository(trx);
      const fresh = await repo.recordEvent({
        paymentId: payment.id,
        source,
        kind: `REFUND_${refund.status.toUpperCase()}`,
        providerEventId,
        detail: { refundId: refund.refundId },
      });
      if (!fresh) return;
      const locked = await repo.lockById(payment.id);
      if (!locked || locked.refund_status === 'PROCESSED') return;
      const now = clock();
      if (refund.status === 'processed') {
        await repo.update(payment.id, {
          status: 'REFUNDED',
          refund_status: 'PROCESSED',
          refund_id: refund.refundId,
          refund_error: null,
          refunded_at: now,
          refund_next_at: null,
        });
        const booking = await bookingsRepository(trx).lockById(payment.booking_id);
        if (booking) await cancelRefundedBooking(trx, booking.id, booking.status);
      } else if (refund.status === 'pending') {
        await repo.update(payment.id, {
          refund_status: 'PENDING',
          refund_id: refund.refundId,
          refund_next_at: new Date(now.getTime() + 30 * 60_000),
        });
      } else {
        log.error(
          { paymentId: payment.id, refundId: refund.refundId },
          'refund failed at provider',
        );
        await repo.update(payment.id, {
          refund_status: 'FAILED',
          refund_id: refund.refundId,
          refund_error: 'The payment provider could not complete the refund',
          refund_next_at: null,
        });
      }
    });
  }

  /** Asks the provider for every attempt on this order and applies the answer. False if unreachable. */
  async function reconcileOne(payment: PaymentRow): Promise<boolean> {
    const now = clock();
    try {
      const observed = await gateway.fetchOrderPayments(payment.provider_order_id);
      await apply(payment.provider_order_id, observed, { source: 'RECONCILE' });
      return true;
    } catch (err) {
      if (!(err instanceof GatewayUnavailableError)) {
        log.error({ err, paymentId: payment.id }, 'payment reconciliation failed');
      }
      return false;
    } finally {
      await paymentsRepository(db)
        .update(payment.id, {
          checks: payment.checks + 1,
          next_check_at: new Date(now.getTime() + nextCheckDelayMs(payment.checks + 1)),
        })
        .catch((err: unknown) => log.warn({ err }, 'could not schedule next payment check'));
    }
  }

  async function processRefunds(): Promise<number> {
    if (refundsRunning) return 0;
    refundsRunning = true;
    try {
      const due = await paymentsRepository(db).dueForRefund(clock(), REFUND_BATCH);
      for (const payment of due) await refundOne(payment);
      return due.length;
    } finally {
      refundsRunning = false;
    }
  }

  async function refundOne(payment: PaymentRow): Promise<void> {
    const repo = paymentsRepository(db);
    const now = clock();
    try {
      if (payment.refund_status === 'PENDING' && payment.refund_id) {
        const refund = await gateway.fetchRefund(
          payment.provider_payment_id ?? '',
          payment.refund_id,
        );
        if (refund.status === 'pending') {
          await repo.update(payment.id, { refund_next_at: new Date(now.getTime() + 30 * 60_000) });
          return;
        }
        await applyRefund(payment, refund, 'RECONCILE');
        return;
      }
      if (!payment.provider_payment_id) return;
      const refund = await gateway.refund({
        paymentId: payment.provider_payment_id,
        amountPaise: payment.captured_paise ?? payment.amount_paise,
        // Same key on every retry: the provider returns the same refund instead of refunding twice.
        idempotencyKey: `refund_${payment.id}`,
        notes: { booking_id: payment.booking_id },
      });
      await applyRefund(payment, refund, 'SYSTEM');
    } catch (err) {
      const attempts = payment.refund_attempts + 1;
      const giveUp = attempts >= MAX_REFUND_ATTEMPTS && !(err instanceof GatewayUnavailableError);
      const message = err instanceof Error ? err.message : String(err);
      log.error({ err, paymentId: payment.id, attempts }, 'refund attempt failed');
      await repo
        .update(payment.id, {
          refund_attempts: attempts,
          refund_error: message.slice(0, 300),
          refund_next_at: new Date(now.getTime() + refundRetryDelayMs(attempts)),
          ...(giveUp ? { refund_status: 'FAILED' as const } : {}),
        })
        .catch(() => undefined);
    }
  }

  return {
    apply,

    /**
     * The browser says the checkout succeeded. The signature proves Razorpay sent it, but we still ask
     * Razorpay what actually happened before issuing anything.
     */
    async confirmCheckout(bookingId: string, input: ConfirmPaymentInput): Promise<void> {
      const payment = await paymentsRepository(db).findByOrderId(input.providerOrderId);
      if (!payment || payment.booking_id !== bookingId) {
        throw badRequest('Order does not belong to this booking');
      }
      const valid = gateway.verifyCheckout({
        orderId: input.providerOrderId,
        paymentId: input.providerPaymentId,
        signature: input.signature,
      });
      if (!valid) {
        await paymentsRepository(db).recordEvent({
          paymentId: payment.id,
          source: 'CHECKOUT',
          kind: 'BAD_SIGNATURE',
          detail: { paymentId: input.providerPaymentId },
        });
        throw new AppError(400, 'PAYMENT_FAILED', 'Payment could not be verified');
      }
      let observed: ProviderPayment;
      try {
        observed = await gateway.fetchPayment(input.providerPaymentId);
      } catch (err) {
        if (!(err instanceof GatewayUnavailableError)) throw err;
        // A valid signature means the bank authorised it. Record that much; reconciliation finishes it.
        observed = {
          paymentId: input.providerPaymentId,
          orderId: input.providerOrderId,
          status: 'authorized',
          amountPaise: payment.amount_paise,
          currency: 'INR',
          method: null,
          error: null,
        };
      }
      if (observed.orderId !== input.providerOrderId) {
        throw badRequest('Payment does not belong to this order');
      }
      await apply(input.providerOrderId, [observed], { source: 'CHECKOUT' });
    },

    /** Customer-triggered status check (the booking page polls this), throttled per payment. */
    async refresh(bookingId: string): Promise<void> {
      const payment = await paymentsRepository(db).latestForBooking(bookingId);
      if (!payment) return;
      if (!isOpen(payment.status)) return;
      const last = lastRefresh.get(payment.id) ?? 0;
      if (Date.now() - last < REFRESH_THROTTLE_MS) return;
      lastRefresh.set(payment.id, Date.now());
      if (lastRefresh.size > 5_000) lastRefresh.clear();
      await reconcileOne(payment);
    },

    reconcileOne,

    /** Job: checks every open payment whose turn has come. */
    async reconcileDue(): Promise<number> {
      const due = await paymentsRepository(db).dueForCheck(
        clock(),
        WATCH_ORDERS_MS,
        RECONCILE_BATCH,
      );
      for (const payment of due) await reconcileOne(payment);
      return due.length;
    },

    /** Job: starts owed refunds and follows pending ones until the provider settles them. */
    processRefunds,

    /** Verified Razorpay webhook. Duplicates (same event id) are ignored. */
    async handleWebhook(rawBody: Buffer, signature?: string, eventId?: string): Promise<void> {
      const hook = gateway.parseWebhook(rawBody, signature, eventId);
      if (!hook) return;
      if (hook.kind === 'payment') {
        await apply(hook.payment.orderId, [hook.payment], {
          source: 'WEBHOOK',
          providerEventId: hook.eventId,
          eventType: hook.type,
        });
        return;
      }
      const payment =
        (await paymentsRepository(db).findByRefundId(hook.refund.refundId)) ??
        (await db
          .selectFrom('payments')
          .selectAll()
          .where('provider_payment_id', '=', hook.refund.paymentId)
          .executeTakeFirst());
      if (!payment) return;
      await applyRefund(payment, hook.refund, 'WEBHOOK', hook.eventId);
    },
  };
}

export type PaymentsService = ReturnType<typeof createPaymentsService>;
