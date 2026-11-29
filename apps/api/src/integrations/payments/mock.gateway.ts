import { hmacSha256Hex, randomToken, safeEqual } from '../../shared/crypto';
import { AppError } from '../../shared/errors';
import { GatewayUnavailableError } from './gateway';
import type { PaymentGateway, ProviderPayment, ProviderRefund } from './gateway';

export type MockOutcome = 'captured' | 'authorized' | 'failed';

/**
 * Development/test gateway that behaves like Razorpay: it keeps orders, attempts and refunds in memory,
 * uses the same checkout signature (HMAC-SHA256 of "orderId|paymentId"), and can be told to be down,
 * so every reconciliation and failure path is exercised for real.
 */
export function createMockGateway(secret: string) {
  const sign = (orderId: string, paymentId: string) =>
    hmacSha256Hex(secret, `${orderId}|${paymentId}`);
  const orders = new Map<string, { amountPaise: number; payments: ProviderPayment[] }>();
  const refunds = new Map<string, ProviderRefund>();
  const refundKeys = new Map<string, string>();
  let down = false;
  let autoProcessRefunds = true;

  const up = () => {
    if (down) throw new GatewayUnavailableError();
  };
  const findPayment = (paymentId: string): ProviderPayment => {
    for (const order of orders.values()) {
      const found = order.payments.find((p) => p.paymentId === paymentId);
      if (found) return found;
    }
    throw new AppError(502, 'UPSTREAM', 'The id provided does not exist');
  };

  const gateway: PaymentGateway = {
    name: 'mock',
    publicKeyId: null,
    async createOrder({ amountPaise }) {
      up();
      const orderId = `order_mock_${randomToken(9)}`;
      orders.set(orderId, { amountPaise, payments: [] });
      return { orderId };
    },
    verifyCheckout: ({ orderId, paymentId, signature }) =>
      safeEqual(sign(orderId, paymentId), signature),
    async fetchPayment(paymentId) {
      up();
      return { ...findPayment(paymentId) };
    },
    async fetchOrderPayments(orderId) {
      up();
      return (orders.get(orderId)?.payments ?? []).map((p) => ({ ...p }));
    },
    async capture(paymentId) {
      up();
      const payment = findPayment(paymentId);
      if (payment.status === 'authorized') payment.status = 'captured';
      return { ...payment };
    },
    async refund({ paymentId, idempotencyKey }) {
      up();
      const existing = refundKeys.get(idempotencyKey);
      if (existing) return { ...refunds.get(existing)! };
      const payment = findPayment(paymentId);
      if (payment.status !== 'captured')
        throw new AppError(502, 'UPSTREAM', 'Payment not captured');
      const refund: ProviderRefund = {
        refundId: `rfnd_mock_${randomToken(9)}`,
        paymentId,
        status: autoProcessRefunds ? 'processed' : 'pending',
      };
      if (autoProcessRefunds) payment.status = 'refunded';
      refunds.set(refund.refundId, refund);
      refundKeys.set(idempotencyKey, refund.refundId);
      return { ...refund };
    },
    async fetchRefund(_paymentId, refundId) {
      up();
      const refund = refunds.get(refundId);
      if (!refund) throw new AppError(502, 'UPSTREAM', 'The id provided does not exist');
      return { ...refund };
    },
    parseWebhook: () => null,
  };

  return {
    ...gateway,
    /** Records an attempt on the order like the checkout would; returns what the browser receives. */
    simulatePayment(orderId: string, outcome: MockOutcome = 'captured', amountPaise?: number) {
      const order = orders.get(orderId);
      if (!order) throw new AppError(404, 'NOT_FOUND', 'Unknown order');
      const paymentId = `pay_mock_${randomToken(9)}`;
      order.payments.push({
        paymentId,
        orderId,
        status: outcome,
        amountPaise: amountPaise ?? order.amountPaise,
        currency: 'INR',
        method: 'upi',
        error: outcome === 'failed' ? 'Payment declined by the bank (test)' : null,
      });
      return {
        providerOrderId: orderId,
        providerPaymentId: paymentId,
        signature: sign(orderId, paymentId),
      };
    },
    /** Test controls. */
    setDown(value: boolean) {
      down = value;
    },
    setRefundsPending(value: boolean) {
      autoProcessRefunds = !value;
    },
    processRefund(refundId: string, status: 'processed' | 'failed' = 'processed') {
      const refund = refunds.get(refundId);
      if (!refund) return;
      refund.status = status;
      if (status === 'processed') findPayment(refund.paymentId).status = 'refunded';
    },
    orderCount: () => orders.size,
  };
}

export type MockGateway = ReturnType<typeof createMockGateway>;
