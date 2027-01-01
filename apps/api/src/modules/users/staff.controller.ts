import { Router } from 'express';
import { z } from 'zod';
import { createStaffSchema, setPasswordSchema } from '@et/shared';
import { idParam, parseBody } from '../../shared/http';
import { actorOf, requireRole } from '../auth/auth.middleware';
import type { StaffService } from './staff.service';

const setActiveSchema = z.object({ active: z.boolean() });

export function createStaffRouter(service: StaffService) {
  const router = Router();
  router.use(requireRole('OWNER', 'ORGANISER'));

  router.get('/', async (req, res) => {
    res.json({ staff: await service.list(actorOf(req)) });
  });

  router.post('/', async (req, res) => {
    const staff = await service.create(actorOf(req), parseBody(createStaffSchema, req.body));
    res.status(201).json({ staff });
  });

  router.post('/:id/reset-code', async (req, res) => {
    res.status(201).json(await service.createResetCode(actorOf(req), idParam(req)));
  });

  router.post('/:id/password', requireRole('OWNER'), async (req, res) => {
    const { password } = parseBody(setPasswordSchema, req.body);
    await service.setPassword(idParam(req), password);
    res.json({ ok: true });
  });

  router.patch('/:id', async (req, res) => {
    const { active } = parseBody(setActiveSchema, req.body);
    res.json({ staff: await service.setActive(actorOf(req), idParam(req), active) });
  });

  return router;
}
