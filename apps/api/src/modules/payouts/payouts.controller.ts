import { Router } from 'express';
import {
  createPayoutSchema,
  declineRequestSchema,
  payoutSettingsSchema,
  payRequestSchema,
  requestPayoutSchema,
} from '@et/shared';
import { z } from 'zod';
import { idParam, parseBody } from '../../shared/http';
import { pageParam } from '../../shared/paging';
import { actorOf, requireRole } from '../auth/auth.middleware';
import type { PayoutsService } from './payouts.service';

const pageQuery = z.object({ page: pageParam });

export function createPayoutsRouter(service: PayoutsService) {
  const router = Router();
  router.use(requireRole('OWNER', 'ORGANISER'));

  router.get('/', async (req, res) => {
    res.json(await service.list(actorOf(req), parseBody(pageQuery, req.query).page));
  });

  router.get('/balances', async (req, res) => {
    res.json(await service.balances(actorOf(req), parseBody(pageQuery, req.query).page));
  });

  router.get('/settings', async (_req, res) => {
    res.json({ rates: await service.rates() });
  });

  router.put('/settings', requireRole('OWNER'), async (req, res) => {
    res.json({ rates: await service.setRates(parseBody(payoutSettingsSchema, req.body)) });
  });

  router.get('/requests', async (req, res) => {
    res.json(await service.requests(actorOf(req), parseBody(pageQuery, req.query).page));
  });

  router.post('/requests', requireRole('ORGANISER'), async (req, res) => {
    await service.request(actorOf(req), parseBody(requestPayoutSchema, req.body));
    res.status(201).json({ ok: true });
  });

  router.post('/requests/:id/withdraw', requireRole('ORGANISER'), async (req, res) => {
    await service.withdrawRequest(actorOf(req), idParam(req));
    res.json({ ok: true });
  });

  router.post('/requests/:id/decline', requireRole('OWNER'), async (req, res) => {
    const { reason } = parseBody(declineRequestSchema, req.body);
    await service.declineRequest(actorOf(req), idParam(req), reason);
    res.json({ ok: true });
  });

  router.post('/requests/:id/pay', requireRole('OWNER'), async (req, res) => {
    await service.payRequest(actorOf(req), idParam(req), parseBody(payRequestSchema, req.body));
    res.json({ ok: true });
  });

  router.post('/', requireRole('OWNER'), async (req, res) => {
    await service.create(actorOf(req), parseBody(createPayoutSchema, req.body));
    res.status(201).json({ ok: true });
  });

  router.post('/:id/void', requireRole('OWNER'), async (req, res) => {
    await service.void(actorOf(req), idParam(req));
    res.json({ ok: true });
  });

  return router;
}
