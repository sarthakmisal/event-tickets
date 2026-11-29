import express, { Router } from 'express';
import type { PaymentsService } from './payments.service';

/**
 * Razorpay webhook. Must be mounted BEFORE the JSON body parser: the signature is computed over the
 * exact raw bytes. Answers 200 once the event is durably applied (or is a duplicate / irrelevant),
 * 400 for a bad signature, and 5xx on failure so Razorpay retries (handling is idempotent).
 */
export function createWebhooksRouter(payments: PaymentsService) {
  const router = Router();

  router.post('/razorpay', express.raw({ type: '*/*', limit: '256kb' }), async (req, res) => {
    const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    await payments.handleWebhook(
      body,
      req.get('x-razorpay-signature'),
      req.get('x-razorpay-event-id') ?? undefined,
    );
    res.json({ ok: true });
  });

  return router;
}
