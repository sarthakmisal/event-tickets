import { BRAND } from '../../lib/brand';
import type { ConfirmPaymentInput, PaymentIntentDto } from '@et/shared';

interface RazorpayResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}
interface RazorpayOptions {
  key: string;
  order_id: string;
  amount: number;
  currency: 'INR';
  name: string;
  prefill: { name: string; contact: string };
  handler: (r: RazorpayResponse) => void;
  modal: { ondismiss: () => void };
}
interface RazorpayFailure {
  error?: { description?: string; reason?: string };
}
type RazorpayCtor = new (options: RazorpayOptions) => {
  open(): void;
  on(event: 'payment.failed', handler: (r: RazorpayFailure) => void): void;
};

let loading: Promise<RazorpayCtor> | null = null;

function loadRazorpay(): Promise<RazorpayCtor> {
  const existing = (window as unknown as { Razorpay?: RazorpayCtor }).Razorpay;
  if (existing) return Promise.resolve(existing);
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve((window as unknown as { Razorpay: RazorpayCtor }).Razorpay);
    script.onerror = () => {
      loading = null;
      reject(new Error('Could not load the payment window. Check your connection.'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

export type CheckoutResult =
  | { kind: 'paid'; confirm: ConfirmPaymentInput }
  /** Closed without paying; `lastError` is why the last attempt inside the window failed, if one did. */
  | { kind: 'closed'; lastError: string | null };

/**
 * Opens Razorpay Checkout. Failed attempts stay inside the window (the customer can retry there); we
 * only remember the last reason to show it if they close it.
 */
export async function payWithRazorpay(
  intent: PaymentIntentDto,
  customer: { name: string; phone: string },
): Promise<CheckoutResult> {
  const Razorpay = await loadRazorpay();
  return new Promise((resolve) => {
    let lastError: string | null = null;
    const checkout = new Razorpay({
      key: intent.keyId ?? '',
      order_id: intent.orderId,
      amount: intent.amountPaise,
      currency: 'INR',
      name: BRAND,
      prefill: { name: customer.name, contact: customer.phone },
      handler: (r) =>
        resolve({
          kind: 'paid',
          confirm: {
            providerOrderId: r.razorpay_order_id,
            providerPaymentId: r.razorpay_payment_id,
            signature: r.razorpay_signature,
          },
        }),
      modal: { ondismiss: () => resolve({ kind: 'closed', lastError }) },
    });
    checkout.on('payment.failed', (r) => {
      lastError = r.error?.description ?? r.error?.reason ?? 'Payment failed';
    });
    checkout.open();
  });
}
