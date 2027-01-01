import { Router } from 'express';
import { z } from 'zod';
import { idParam, parseBody } from '../../shared/http';
import { pageParam } from '../../shared/paging';
import { actorOf, requireRole } from '../auth/auth.middleware';
import type { MessagingService } from './messaging.service';

const pageQuery = z.object({ page: pageParam });

export function createMessagesRouter(service: MessagingService) {
  const router = Router();
  router.use(requireRole('OWNER', 'ORGANISER'));

  router.get('/', async (req, res) => {
    res.json(await service.list(actorOf(req), parseBody(pageQuery, req.query).page));
  });

  router.post('/:id/resend', async (req, res) => {
    res.json({ message: await service.resend(actorOf(req), idParam(req)) });
  });

  return router;
}
