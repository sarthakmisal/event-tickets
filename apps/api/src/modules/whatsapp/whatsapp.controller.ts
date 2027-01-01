import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { phoneSchema } from '@et/shared';
import { z } from 'zod';
import { idParam, parseBody } from '../../shared/http';
import { actorOf, requireRole } from '../auth/auth.middleware';
import type { WhatsAppService } from './whatsapp.service';

const testSchema = z.object({ phone: phoneSchema });

export function createWhatsAppRouter(service: WhatsAppService, limitRequests: boolean) {
  const router = Router();
  router.use(requireRole('OWNER', 'ORGANISER'));

  // Per account: a test message can go to any number, so it must not become a way to message people.
  const testLimiter = rateLimit({
    windowMs: 60 * 60_000,
    limit: limitRequests ? 5 : 1_000_000,
    keyGenerator: (req) => actorOf(req).id,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Only 5 test messages an hour' } },
  });

  router.get('/', async (req, res) => {
    res.json({ whatsapp: await service.status(actorOf(req)) });
  });

  router.post('/connect', async (req, res) => {
    res.json({ whatsapp: await service.connect(actorOf(req)) });
  });

  router.post('/disconnect', async (req, res) => {
    res.json({ whatsapp: await service.disconnect(actorOf(req)) });
  });

  router.post('/holds/:id/release', requireRole('OWNER'), async (req, res) => {
    res.json({ whatsapp: await service.releaseHold(actorOf(req), idParam(req)) });
  });

  router.post('/test', testLimiter, async (req, res) => {
    const { phone } = parseBody(testSchema, req.body);
    await service.sendTest(actorOf(req), phone);
    res.json({ ok: true });
  });

  return router;
}
