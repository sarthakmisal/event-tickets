import { createHmac, randomBytes } from 'node:crypto';

type PayStatus = 'created' | 'authorized' | 'captured' | 'refunded' | 'failed';
interface Payment {
  id: string;
  entity: 'payment';
  order_id: string;
  status: PayStatus;
  amount: number;
  currency: string;
  method: string;
  error_description: string | null;
}
interface Refund {
  id: string;
  entity: 'refund';
  payment_id: string;
  amount: number;
  status: 'pending' | 'processed' | 'failed';
}

const id = (prefix: string) => `${prefix}_${randomBytes(7).toString('hex')}`;
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const apiError = (status: number, description: string) =>
  json(status, { error: { code: 'BAD_REQUEST_ERROR', description } });

/**
 * A tiny in-memory Razorpay API (the endpoints we call, with documented response shapes), plugged in as
 * the gateway's `fetch`. Lets tests run the real HTTP client, signatures and webhooks, and break things.
 */
export function fakeRazorpay(secrets: { keySecret: string; webhookSecret: string }) {
  const orders = new Map<string, { amount: number; receipt: string }>();
  const payments = new Map<string, Payment>();
  const refunds = new Map<string, Refund>();
  const refundKeys = new Map<string, string>();
  const state = {
    mode: 'up' as 'up' | 'network' | '500',
    /** Perform the next refund, then drop the connection before answering. */
    loseNextRefundResponse: false,
    refundOutcome: 'processed' as Refund['status'],
    calls: [] as string[],
  };

  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname.replace(/^\/v1/, '');
    const method = init?.method ?? 'GET';
    state.calls.push(`${method} ${path}`);
    if (state.mode === 'network') throw new TypeError('fetch failed');
    if (state.mode === '500') return apiError(500, 'Internal error');
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    const headers = new Headers(init?.headers);
    let m: RegExpMatchArray | null;

    if (method === 'POST' && path === '/orders') {
      const orderId = id('order');
      orders.set(orderId, { amount: Number(body.amount), receipt: String(body.receipt) });
      return json(200, { id: orderId, entity: 'order', amount: body.amount, status: 'created' });
    }
    if (method === 'GET' && (m = path.match(/^\/orders\/([^/]+)\/payments$/))) {
      const items = [...payments.values()].filter((p) => p.order_id === m![1]);
      return json(200, { entity: 'collection', count: items.length, items });
    }
    if (method === 'GET' && (m = path.match(/^\/payments\/([^/]+)$/))) {
      const p = payments.get(m[1]!);
      return p ? json(200, p) : apiError(400, 'The id provided does not exist');
    }
    if (method === 'POST' && (m = path.match(/^\/payments\/([^/]+)\/capture$/))) {
      const p = payments.get(m[1]!);
      if (!p) return apiError(400, 'The id provided does not exist');
      if (p.status === 'captured') return apiError(400, 'This payment has already been captured');
      if (p.status !== 'authorized')
        return apiError(400, 'Only authorized payments can be captured');
      if (Number(body.amount) !== p.amount) return apiError(400, 'Capture amount must match');
      p.status = 'captured';
      return json(200, p);
    }
    if (method === 'POST' && (m = path.match(/^\/payments\/([^/]+)\/refund$/))) {
      const key = headers.get('X-Refund-Idempotency');
      if (!key || key.length < 10) return apiError(400, 'Idempotency key required');
      const existing = refundKeys.get(key);
      if (existing) return json(200, refunds.get(existing));
      const p = payments.get(m[1]!);
      if (!p || p.status !== 'captured') return apiError(400, 'Payment is not captured');
      const refund: Refund = {
        id: id('rfnd'),
        entity: 'refund',
        payment_id: p.id,
        amount: Number(body.amount),
        status: state.refundOutcome,
      };
      if (refund.status === 'processed') p.status = 'refunded';
      refunds.set(refund.id, refund);
      refundKeys.set(key, refund.id);
      if (state.loseNextRefundResponse) {
        state.loseNextRefundResponse = false;
        throw new TypeError('socket hang up');
      }
      return json(200, refund);
    }
    if (method === 'GET' && (m = path.match(/^\/payments\/([^/]+)\/refunds\/([^/]+)$/))) {
      const r = refunds.get(m[2]!);
      return r ? json(200, r) : apiError(400, 'The id provided does not exist');
    }
    return apiError(404, `No route ${method} ${path}`);
  };

  return {
    fetch: fetchImpl,
    state,
    payments,
    refunds,
    /** A customer attempt on an order, as Razorpay would record it. */
    pay(orderId: string, status: PayStatus = 'captured', amount?: number): Payment {
      const order = orders.get(orderId);
      if (!order) throw new Error(`unknown order ${orderId}`);
      const payment: Payment = {
        id: id('pay'),
        entity: 'payment',
        order_id: orderId,
        status,
        amount: amount ?? order.amount,
        currency: 'INR',
        method: 'upi',
        error_description: status === 'failed' ? 'Your bank declined the payment' : null,
      };
      payments.set(payment.id, payment);
      return payment;
    },
    /** What Razorpay Checkout hands the browser on success. */
    checkoutResult(payment: Payment) {
      return {
        providerOrderId: payment.order_id,
        providerPaymentId: payment.id,
        signature: createHmac('sha256', secrets.keySecret)
          .update(`${payment.order_id}|${payment.id}`)
          .digest('hex'),
      };
    },
    /** A signed webhook delivery: raw body, signature and event id headers. */
    webhook(event: string, entity: { payment?: Payment; refund?: Refund }, eventId = id('evt')) {
      const payload: Record<string, unknown> = {};
      if (entity.payment) payload.payment = { entity: entity.payment };
      if (entity.refund) payload.refund = { entity: entity.refund };
      const raw = JSON.stringify({ entity: 'event', event, payload, created_at: 1 });
      const signature = createHmac('sha256', secrets.webhookSecret).update(raw).digest('hex');
      return { raw, signature, eventId };
    },
    settleRefund(refundId: string, status: 'processed' | 'failed') {
      const r = refunds.get(refundId)!;
      r.status = status;
      if (status === 'processed') payments.get(r.payment_id)!.status = 'refunded';
      return r;
    },
  };
}

export type FakeRazorpay = ReturnType<typeof fakeRazorpay>;
