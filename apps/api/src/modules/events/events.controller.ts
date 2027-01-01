import { Router } from 'express';
import { createEventSchema, updateEventSchema, updateSeatingSchema } from '@et/shared';
import { z } from 'zod';
import { idParam, parseBody } from '../../shared/http';
import { pageParam } from '../../shared/paging';
import { actorOf, requireRole } from '../auth/auth.middleware';
import type { GateService } from '../gate/gate.service';
import type { EventsService } from './events.service';

const listQuery = z.object({ page: pageParam, organiserId: z.string().uuid().optional() });
const scansQuery = z.object({ page: pageParam, staffId: z.string().uuid().optional() });

export function createEventsRouter(service: EventsService, gate: GateService) {
  const router = Router();
  router.use(requireRole('OWNER', 'ORGANISER'));

  router.get('/', async (req, res) => {
    const { page, organiserId } = parseBody(listQuery, req.query);
    res.json(await service.list(actorOf(req), page, organiserId));
  });

  router.post('/', requireRole('ORGANISER'), async (req, res) => {
    const event = await service.create(actorOf(req), parseBody(createEventSchema, req.body));
    res.status(201).json({ event });
  });

  router.get('/options', async (req, res) => {
    res.json({ events: await service.options(actorOf(req)) });
  });

  router.get('/:id', async (req, res) => {
    res.json({ event: await service.get(actorOf(req), idParam(req)) });
  });

  router.patch('/:id', async (req, res) => {
    const event = await service.update(
      actorOf(req),
      idParam(req),
      parseBody(updateEventSchema, req.body),
    );
    res.json({ event });
  });

  router.put('/:id/seating', async (req, res) => {
    const event = await service.updateSeating(
      actorOf(req),
      idParam(req),
      parseBody(updateSeatingSchema, req.body),
    );
    res.json({ event });
  });

  // Who worked the gate, and every scan.
  router.get('/:id/gate', async (req, res) => {
    res.json({ gate: await gate.activity(actorOf(req), idParam(req)) });
  });

  router.get('/:id/scans', async (req, res) => {
    const { page, staffId } = parseBody(scansQuery, req.query);
    res.json(await gate.scans(actorOf(req), idParam(req), page, staffId));
  });

  router.get('/:id/history', requireRole('OWNER'), async (req, res) => {
    res.json({ history: await service.history(idParam(req)) });
  });

  router.post('/:id/cancel-request', requireRole('ORGANISER'), async (req, res) => {
    res.json({ event: await service.setCancelRequest(actorOf(req), idParam(req), true) });
  });

  router.delete('/:id/cancel-request', async (req, res) => {
    res.json({ event: await service.setCancelRequest(actorOf(req), idParam(req), false) });
  });

  return router;
}
