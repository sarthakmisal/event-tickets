import { Router } from 'express';
import { z } from 'zod';
import { cashSaleSchema } from '@et/shared';
import { idParam, parseBody } from '../../shared/http';
import { pageParam } from '../../shared/paging';
import { actorOf, requireRole } from '../auth/auth.middleware';
import type { BookingsService } from './bookings.service';

const filterSchema = z.object({
  eventId: z.string().uuid().optional(),
  search: z
    .string()
    .trim()
    .max(80)
    .optional()
    .transform((v) => v || undefined),
  page: pageParam,
});

/** Panel view of bookings (owner: all, organiser: own events). Customer-facing routes are in /public. */
export function createBookingsRouter(service: BookingsService) {
  const router = Router();
  router.use(requireRole('OWNER', 'ORGANISER'));

  router.get('/', async (req, res) => {
    const filter = parseBody(filterSchema, req.query);
    res.json(await service.list(actorOf(req), filter));
  });

  router.get('/guest-list/:eventId', async (req, res) => {
    const { title, csv } = await service.guestList(actorOf(req), idParam(req, 'eventId'));
    const file = `${title.replace(/[^A-Za-z0-9 _-]/g, '').trim() || 'event'} guest list.csv`;
    res
      .set({ 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'no-store' })
      .attachment(file)
      .send(csv);
  });

  router.post('/cash/:eventId', requireRole('ORGANISER'), async (req, res) => {
    const input = parseBody(cashSaleSchema, req.body);
    const booking = await service.sellForCash(actorOf(req), idParam(req, 'eventId'), input);
    res.status(201).json({ booking });
  });

  router.get('/:id', async (req, res) => {
    res.json({ booking: await service.get(actorOf(req), idParam(req)) });
  });

  router.post('/:id/cancel-cash', requireRole('ORGANISER'), async (req, res) => {
    res.json({ booking: await service.cancelCashSale(actorOf(req), idParam(req)) });
  });

  return router;
}
