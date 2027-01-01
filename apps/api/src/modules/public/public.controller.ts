import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { confirmPaymentSchema, createBookingSchema, emailTicketsSchema } from '@et/shared';
import { idParam, parseBody } from '../../shared/http';
import type { BookingsService } from '../bookings/bookings.service';
import type { EventsService } from '../events/events.service';
import type { SiteInfoDto } from '@et/shared';
import type { TicketsService } from '../tickets/tickets.service';

const tokenQuery = z.object({ t: z.string().min(10).max(100) });

interface PublicDeps {
  events: EventsService;
  bookings: BookingsService;
  tickets: TicketsService;
  site: SiteInfoDto;
  /** Present only with the mock payment provider, for the development checkout. */
  mockPay?: (
    orderId: string,
    outcome?: 'captured' | 'authorized' | 'failed',
  ) => {
    providerOrderId: string;
    providerPaymentId: string;
    signature: string;
  };
  limitRequests: boolean;
}

/** Customer-facing endpoints: no login, protected by unguessable booking/ticket tokens. */
export function createPublicRouter({
  events,
  bookings,
  tickets,
  site,
  mockPay,
  limitRequests,
}: PublicDeps) {
  const router = Router();

  const bookingLimiter = rateLimit({
    windowMs: 60_000,
    limit: limitRequests ? 20 : 1_000_000,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many requests, slow down' } },
  });

  // Every email leaves from the business's own account, so one visitor may only ask for a few.
  const emailLimiter = rateLimit({
    windowMs: 60 * 60_000,
    limit: limitRequests ? 10 : 1_000_000,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many emails, try again later' } },
  });

  router.get('/site', (_req, res) => {
    res.set('Cache-Control', 'public, max-age=300').json({ site });
  });

  router.get('/events', async (_req, res) => {
    res.json({ events: await events.listPublic() });
  });

  router.get('/events/:id', async (req, res) => {
    res.json({ event: await events.getPublic(idParam(req)) });
  });

  router.get('/events/:id/seats', async (req, res) => {
    res.set('Cache-Control', 'no-store').json(await events.seatMap(idParam(req)));
  });

  router.post('/events/:id/bookings', bookingLimiter, async (req, res) => {
    const created = await bookings.create(idParam(req), parseBody(createBookingSchema, req.body));
    res.status(201).json(created);
  });

  router.get('/bookings/:id', async (req, res) => {
    const { t } = parseBody(tokenQuery, req.query);
    res.json(await bookings.getPublic(idParam(req), t));
  });

  router.post('/bookings/:id/confirm', bookingLimiter, async (req, res) => {
    const { t } = parseBody(tokenQuery, req.query);
    res.json(await bookings.confirm(idParam(req), t, parseBody(confirmPaymentSchema, req.body)));
  });

  router.post('/bookings/:id/refresh', async (req, res) => {
    const { t } = parseBody(tokenQuery, req.query);
    res.json(await bookings.refresh(idParam(req), t));
  });

  router.post('/bookings/:id/cancel', bookingLimiter, async (req, res) => {
    const { t } = parseBody(tokenQuery, req.query);
    res.json(await bookings.cancel(idParam(req), t));
  });

  router.post('/bookings/:id/email', emailLimiter, async (req, res) => {
    const { t } = parseBody(tokenQuery, req.query);
    const { email } = parseBody(emailTicketsSchema, req.body);
    res.json(await bookings.emailTickets(idParam(req), t, email));
  });

  router.get('/tickets/:code/qr.png', async (req, res) => {
    const png = await tickets.qrPng(String(req.params.code));
    res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=86400' }).send(png);
  });

  router.get('/tickets/:code', async (req, res) => {
    res.json(await tickets.view(String(req.params.code)));
  });

  if (mockPay) {
    router.post('/dev/mock-pay', (req, res) => {
      const { orderId, outcome } = parseBody(
        z.object({
          orderId: z.string().startsWith('order_mock_'),
          outcome: z.enum(['captured', 'authorized', 'failed']).default('captured'),
        }),
        req.body,
      );
      res.json(mockPay(orderId, outcome));
    });
  }

  return router;
}
