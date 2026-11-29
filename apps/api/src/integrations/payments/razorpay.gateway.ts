import { z } from 'zod';
import { AppError } from '../../shared/errors';
import { hmacSha256Hex, safeEqual } from '../../shared/crypto';
import { GatewayUnavailableError } from './gateway';
import type { GatewayWebhook, PaymentGateway, ProviderPayment, ProviderRefund } from './gateway';

interface RazorpayConfig {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  /** Test seam. */
  fetch?: typeof fetch;
  baseUrl?: string;
}

const paymentEntity = z.object({
  id: z.string(),
  order_id: z.string().nullable().optional(),
  status: z.enum(['created', 'authorized', 'captured', 'refunded', 'failed']),
  amount: z.number(),
  currency: z.string(),
  method: z.string().nullable().optional(),
  error_description: z.string().nullable().optional(),
  error_reason: z.string().nullable().optional(),
});
const refundEntity = z.object({
  id: z.string(),
  payment_id: z.string(),
  status: z.enum(['pending', 'processed', 'failed']),
});
const orderEntity = z.object({ id: z.string() });
const collection = z.object({ items: z.array(paymentEntity) });
const webhookBody = z.object({
  event: z.string(),
  payload: z
    .object({
      payment: z.object({ entity: paymentEntity }).optional(),
      refund: z.object({ entity: refundEntity }).optional(),
    })
    .optional(),
});
const errorBody = z.object({ error: z.object({ description: z.string().optional() }) });

const toPayment = (p: z.infer<typeof paymentEntity>): ProviderPayment => ({
  paymentId: p.id,
  orderId: p.order_id ?? '',
  status: p.status,
  amountPaise: p.amount,
  currency: p.currency,
  method: p.method ?? null,
  error: p.status === 'failed' ? (p.error_description ?? p.error_reason ?? 'Payment failed') : null,
});
const toRefund = (r: z.infer<typeof refundEntity>): ProviderRefund => ({
  refundId: r.id,
  paymentId: r.payment_id,
  status: r.status,
});

/** Razorpay Orders / Payments / Refunds REST API, Checkout signature and webhooks (no SDK). */
export function createRazorpayGateway(config: RazorpayConfig): PaymentGateway {
  const auth = `Basic ${Buffer.from(`${config.keyId}:${config.keySecret}`).toString('base64')}`;
  const http = config.fetch ?? fetch;
  const base = config.baseUrl ?? 'https://api.razorpay.com/v1';

  /** Network trouble and 5xx are "unavailable" (retry later); 4xx are real answers. */
  async function call<T>(
    schema: z.ZodType<T>,
    path: string,
    init: { method?: 'GET' | 'POST'; body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<T> {
    let res: Response;
    try {
      res = await http(`${base}${path}`, {
        method: init.method ?? 'GET',
        headers: {
          Authorization: auth,
          'Content-Type': 'application/json',
          ...init.headers,
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch {
      throw new GatewayUnavailableError();
    }
    const text = await res.text().catch(() => '');
    if (res.status >= 500 || res.status === 429) throw new GatewayUnavailableError();
    let json: unknown = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      throw new GatewayUnavailableError('Payment provider sent an unreadable answer');
    }
    if (!res.ok) {
      const description = errorBody.safeParse(json).data?.error.description;
      throw new AppError(
        502,
        'UPSTREAM',
        description ?? `Payment provider refused (${res.status})`,
      );
    }
    const parsed = schema.safeParse(json);
    if (!parsed.success)
      throw new GatewayUnavailableError('Payment provider sent an unexpected answer');
    return parsed.data;
  }

  const gateway: PaymentGateway = {
    name: 'razorpay',
    publicKeyId: config.keyId,

    async createOrder({ amountPaise, receipt, notes }) {
      const order = await call(orderEntity, '/orders', {
        method: 'POST',
        body: { amount: amountPaise, currency: 'INR', receipt, notes },
      });
      return { orderId: order.id };
    },

    verifyCheckout: ({ orderId, paymentId, signature }) =>
      safeEqual(hmacSha256Hex(config.keySecret, `${orderId}|${paymentId}`), signature),

    async fetchPayment(paymentId) {
      return toPayment(await call(paymentEntity, `/payments/${encodeURIComponent(paymentId)}`));
    },

    async fetchOrderPayments(orderId) {
      const list = await call(collection, `/orders/${encodeURIComponent(orderId)}/payments`);
      return list.items.map(toPayment);
    },

    async capture(paymentId, amountPaise) {
      try {
        return toPayment(
          await call(paymentEntity, `/payments/${encodeURIComponent(paymentId)}/capture`, {
            method: 'POST',
            body: { amount: amountPaise, currency: 'INR' },
          }),
        );
      } catch (err) {
        // "already captured" (auto-capture won the race) and similar: the payment itself is the truth.
        if (err instanceof AppError) return gateway.fetchPayment(paymentId);
        throw err;
      }
    },

    async refund({ paymentId, amountPaise, idempotencyKey, notes }) {
      return toRefund(
        await call(refundEntity, `/payments/${encodeURIComponent(paymentId)}/refund`, {
          method: 'POST',
          body: { amount: amountPaise, speed: 'normal', notes },
          headers: { 'X-Refund-Idempotency': idempotencyKey },
        }),
      );
    },

    async fetchRefund(paymentId, refundId) {
      return toRefund(
        await call(
          refundEntity,
          `/payments/${encodeURIComponent(paymentId)}/refunds/${encodeURIComponent(refundId)}`,
        ),
      );
    },

    parseWebhook(rawBody, signature, eventId): GatewayWebhook | null {
      if (!signature || !safeEqual(hmacSha256Hex(config.webhookSecret, rawBody), signature)) {
        throw new AppError(400, 'VALIDATION', 'Invalid webhook signature');
      }
      let json: unknown;
      try {
        json = JSON.parse(rawBody.toString('utf8'));
      } catch {
        return null;
      }
      const parsed = webhookBody.safeParse(json);
      if (!parsed.success) return null;
      const { event, payload } = parsed.data;
      const id = eventId ?? null;
      if (event.startsWith('payment.') || event === 'order.paid') {
        const entity = payload?.payment?.entity;
        if (!entity?.order_id) return null;
        return { kind: 'payment', eventId: id, type: event, payment: toPayment(entity) };
      }
      if (event.startsWith('refund.')) {
        const entity = payload?.refund?.entity;
        if (!entity) return null;
        return { kind: 'refund', eventId: id, type: event, refund: toRefund(entity) };
      }
      return null;
    },
  };
  return gateway;
}
