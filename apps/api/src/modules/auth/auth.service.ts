import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { phoneSchema, RESET_CODE_ATTEMPTS, RESET_CODE_MINUTES } from '@et/shared';
import type { UserDto } from '@et/shared';
import { createHash, randomUUID } from 'node:crypto';
import { hmacSha256Hex, randomIntBelow, randomToken } from '../../shared/crypto';
import { badRequest, forbidden, unauthenticated } from '../../shared/errors';
import { toUserDto } from '../users/user.mapper';
import type { UsersRepository, UserWithOrg } from '../users/users.repository';
import type { Actor } from './actor';
import type { SessionsRepository } from './sessions.repository';

export const SESSION_HOURS = 12;
export const RESET_MINUTES = 30;

/** Only this is stored, so a copy of the database cannot be used to reset anything. */
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

const tokenPayload = z.object({
  sub: z.string().uuid(),
  pv: z.number().int(),
  jti: z.string().uuid(),
  exp: z.number(),
});

interface AuthConfig {
  secret: string;
  bcryptCost: number;
}

export function createAuthService(
  users: UsersRepository,
  sessions: SessionsRepository,
  config: AuthConfig,
) {
  // Compared against when the user does not exist, so response time doesn't reveal valid logins.
  const dummyHash = bcrypt.hashSync('not-a-real-password', config.bcryptCost);

  const isUsable = (u: UserWithOrg) => u.active && u.organiser_active !== false;
  const toActor = (u: UserWithOrg): Actor => ({
    id: u.id,
    name: u.name,
    role: u.role,
    organiserId: u.organiser_id,
  });

  function lookupKey(login: string) {
    if (login.includes('@')) return { email: login.trim().toLowerCase() };
    const phone = phoneSchema.safeParse(login);
    return phone.success ? { phone: phone.data } : null;
  }

  const readToken = (token: string) => {
    try {
      return tokenPayload.parse(jwt.verify(token, config.secret, { algorithms: ['HS256'] }));
    } catch {
      return null;
    }
  };

  /** Also signs the account out everywhere. */
  async function setPassword(user: UserWithOrg, password: string): Promise<void> {
    await users.update(user.id, {
      password_hash: await bcrypt.hash(password, config.bcryptCost),
      pw_version: user.pw_version + 1,
    });
  }

  /** Keyed, because six digits alone could be guessed from a plain hash in a database copy. */
  const staffCodeHash = (userId: string, code: string) =>
    hmacSha256Hex(config.secret, `staff-code:${userId}:${code}`);

  return {
    hashPassword: (plain: string) => bcrypt.hash(plain, config.bcryptCost),

    async login(login: string, password: string): Promise<{ token: string; user: UserDto }> {
      const key = lookupKey(login);
      const user = key ? await users.findByEmailOrPhone(key) : undefined;
      const valid = await bcrypt.compare(password, user?.password_hash ?? dummyHash);
      if (!user || !valid) throw unauthenticated('Wrong login or password');
      if (!isUsable(user)) throw forbidden('This account is disabled');
      await users.update(user.id, { last_login_at: new Date() });
      const token = jwt.sign({ pv: user.pw_version }, config.secret, {
        algorithm: 'HS256',
        subject: user.id,
        jwtid: randomUUID(),
        expiresIn: `${SESSION_HOURS}h`,
      });
      return { token, user: toUserDto(user) };
    },

    /** Validates a session token against the current database state. */
    async authenticate(token: string | undefined): Promise<Actor> {
      if (!token) throw unauthenticated();
      const payload = readToken(token);
      if (!payload || (await sessions.isRevoked(payload.jti))) {
        throw unauthenticated('Session expired, please sign in again');
      }
      const user = await users.findById(payload.sub);
      if (!user || !isUsable(user) || user.pw_version !== payload.pv) {
        throw unauthenticated('Session expired, please sign in again');
      }
      return toActor(user);
    },

    /** Ends this session on the server, so a copied cookie stops working too. */
    async logout(token: string | undefined): Promise<void> {
      const payload = token ? readToken(token) : null;
      if (payload) await sessions.revoke(payload.jti, new Date(payload.exp * 1000));
    },

    /**
     * Emails a link that sets a new password. The caller always gets the same answer, so nobody can
     * find out which emails have an account.
     */
    async requestReset(email: string, send: (user: UserWithOrg, token: string) => Promise<void>) {
      const user = await users.findByEmailOrPhone({ email });
      // Gate staff always go through their organiser (see useStaffCode).
      if (!user || !isUsable(user) || user.role === 'GATE_STAFF') return;
      const token = randomToken(32);
      const expiresAt = new Date(Date.now() + RESET_MINUTES * 60_000);
      if (!(await sessions.addReset(user.id, hashToken(token), expiresAt))) return;
      await send(user, token);
    },

    /** Uses the link once: sets the password and signs the account out everywhere. */
    async resetPassword(token: string, password: string): Promise<void> {
      const userId = await sessions.useReset(hashToken(token));
      const user = userId ? await users.findById(userId) : undefined;
      if (!user || !isUsable(user) || user.role === 'GATE_STAFF') {
        throw badRequest('This link has expired or was already used. Ask for a new one', 'token');
      }
      await setPassword(user, password);
    },

    setPassword,

    /** A new 6-digit code for one gate staff member. Replaces any earlier one. */
    async createStaffCode(userId: string, by: string): Promise<{ code: string; expiresAt: Date }> {
      const code = String(randomIntBelow(1_000_000)).padStart(6, '0');
      const expiresAt = new Date(Date.now() + RESET_CODE_MINUTES * 60_000);
      await sessions.saveStaffCode(userId, staffCodeHash(userId, code), expiresAt, by);
      return { code, expiresAt };
    },

    /** Gate staff set their own new password with the code. Every failure gets the same answer. */
    async useStaffCode(phone: string, code: string, password: string): Promise<void> {
      const user = await users.findByEmailOrPhone({ phone });
      const usable = user && isUsable(user) && user.role === 'GATE_STAFF' ? user : null;
      const ok =
        usable &&
        (await sessions.useStaffCode(
          usable.id,
          staffCodeHash(usable.id, code),
          RESET_CODE_ATTEMPTS,
        ));
      if (!usable || !ok) {
        throw badRequest('Wrong or expired code. Ask your organiser for a new one', 'code');
      }
      await setPassword(usable, password);
    },

    async me(actor: Actor): Promise<UserDto> {
      const user = await users.findById(actor.id);
      if (!user) throw unauthenticated();
      return toUserDto(user);
    },

    async changePassword(actor: Actor, current: string, next: string): Promise<void> {
      const user = await users.findById(actor.id);
      if (!user || !(await bcrypt.compare(current, user.password_hash))) {
        throw badRequest('Current password is wrong', 'currentPassword');
      }
      await setPassword(user, next);
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
