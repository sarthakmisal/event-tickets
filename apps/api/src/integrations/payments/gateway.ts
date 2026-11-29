import type { PaymentProviderName } from '@et/shared';

/** The provider's view of one payment attempt (Razorpay statuses). */
export interface ProviderPayment {
  paymentId: string;
  orderId: string;
  status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed';
  amountPaise: number;
  currency: string;
  method: string | null;
  /** Human-readable reason when the attempt failed. */
  error: string | null;
}

export interface ProviderRefund {
  refundId: string;
  paymentId: string;
  status: 'pending' | 'processed' | 'failed';
}

/** A verified webhook we act on. Anything else is acknowledged and ignored. */
export type GatewayWebhook =
  | { kind: 'payment'; eventId: string | null; type: string; payment: ProviderPayment }
  | { kind: 'refund'; eventId: string | null; type: string; refund: ProviderRefund };

/**
 * The provider could not be reached or answered 5xx. Callers keep state as it is and retry later;
 * this never means "the payment failed".
 */
export class GatewayUnavailableError extends Error {
  constructor(message = 'Payment provider is unavailable') {
    super(message);
    this.name = 'GatewayUnavailableError';
  }
}

/** What the booking module needs from any payment provider. */
export interface PaymentGateway {
  readonly name: PaymentProviderName;
  /** Public key the browser checkout needs (Razorpay key id); null when not applicable. */
  readonly publicKeyId: string | null;
  createOrder(input: {
    amountPaise: number;
    receipt: string;
    notes: Record<string, string>;
  }): Promise<{ orderId: string }>;
  /** Verifies the signature the checkout returns to the browser after payment. */
  verifyCheckout(input: { orderId: string; paymentId: string; signature: string }): boolean;
  fetchPayment(paymentId: string): Promise<ProviderPayment>;
  /** Every attempt made on an order: the source of truth for reconciliation. */
  fetchOrderPayments(orderId: string): Promise<ProviderPayment[]>;
  /** Captures an authorized payment (no-op result if it is already captured). */
  capture(paymentId: string, amountPaise: number): Promise<ProviderPayment>;
  /** Full refund. The idempotency key makes a retried call return the same refund. */
  refund(input: {
    paymentId: string;
    amountPaise: number;
    idempotencyKey: string;
    notes: Record<string, string>;
  }): Promise<ProviderRefund>;
  fetchRefund(paymentId: string, refundId: string): Promise<ProviderRefund>;
  /** Verifies and parses a webhook; null for events we do not act on. Throws if the signature is bad. */
  parseWebhook(
    rawBody: Buffer,
    signature: string | undefined,
    eventId: string | undefined,
  ): GatewayWebhook | null;
}
