import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  resetPasswordSchema,
  staffResetSchema,
} from '@et/shared';
import { parseBody } from '../../shared/http';
import { actorOf, authenticate, SESSION_COOKIE } from './auth.middleware';
import type { Logger } from '../../shared/logger';
import { AppError } from '../../shared/errors';
import type { UserWithOrg } from '../users/users.repository';
import type { AuthService } from './auth.service';
import { SESSION_HOURS } from './auth.service';

export function createAuthRouter(
  auth: AuthService,
  opts: {
    secureCookie: boolean;
    limitLogins: boolean;
    /** Null when no mail account is configured. */
    sendReset: ((user: UserWithOrg, token: string) => Promise<void>) | null;
    log: Logger;
  },
) {
  const router = Router();

  // Only failed attempts count, so legitimate users are never locked out by their own successes.
  const loginLimiter = rateLimit({
    windowMs: 15 * 60_000,
    limit: opts.limitLogins ? 10 : 1_000_000,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts, try again later' } },
  });

  router.post('/login', loginLimiter, async (req, res) => {
    const { login, password } = parseBody(loginSchema, req.body);
    const { token, user } = await auth.login(login, password);
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: opts.secureCookie,
      maxAge: SESSION_HOURS * 3_600_000,
      path: '/',
    });
    res.json({ user });
  });

  router.post('/logout', async (req, res) => {
    const cookies = req.cookies as Record<string, string | undefined> | undefined;
    await auth.logout(cookies?.[SESSION_COOKIE]);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  const resetLimiter = rateLimit({
    windowMs: 60 * 60_000,
    limit: opts.limitLogins ? 10 : 1_000_000,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: { code: 'RATE_LIMITED', message: 'Too many attempts, try again later' } },
  });

  router.post('/forgot', resetLimiter, (req, res) => {
    const { email } = parseBody(forgotPasswordSchema, req.body);
    if (!opts.sendReset) {
      throw new AppError(503, 'UPSTREAM', 'Email is not set up. Ask the platform owner for help');
    }
    // Not awaited: the time it takes would reveal whether the account exists.
    auth
      .requestReset(email, opts.sendReset)
      .catch((err: unknown) => opts.log.error({ err }, 'password email failed'));
    res.json({ ok: true });
  });

  router.post('/reset', resetLimiter, async (req, res) => {
    const { token, newPassword } = parseBody(resetPasswordSchema, req.body);
    await auth.resetPassword(token, newPassword);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  router.post('/staff-reset', resetLimiter, async (req, res) => {
    const { phone, code, newPassword } = parseBody(staffResetSchema, req.body);
    await auth.useStaffCode(phone, code, newPassword);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  router.get('/me', authenticate(auth), async (req, res) => {
    res.json({ user: await auth.me(actorOf(req)) });
  });

  router.post('/password', authenticate(auth), async (req, res) => {
    const { currentPassword, newPassword } = parseBody(changePasswordSchema, req.body);
    await auth.changePassword(actorOf(req), currentPassword, newPassword);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    res.json({ ok: true });
  });

  return router;
}
