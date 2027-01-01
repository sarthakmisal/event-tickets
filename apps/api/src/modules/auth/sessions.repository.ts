import { sql } from 'kysely';
import type { Executor } from '../../db/schema';

const MAX_RESETS_PER_HOUR = 3;

/** Sessions ended by signing out. Kept only until their token would have expired anyway. */
export const sessionsRepository = (db: Executor) => ({
  async revoke(id: string, expiresAt: Date): Promise<void> {
    await db
      .deleteFrom('revoked_sessions')
      .where('expires_at', '<', sql<Date>`now()`)
      .execute();
    await db
      .insertInto('revoked_sessions')
      .values({ id, expires_at: expiresAt })
      .onConflict((oc) => oc.column('id').doNothing())
      .execute();
  },

  /** Remembers a password link. False when this account asked too often in the last hour. */
  async addReset(userId: string, tokenHash: string, expiresAt: Date): Promise<boolean> {
    await db
      .deleteFrom('password_resets')
      .where('created_at', '<', sql<Date>`now() - interval '1 day'`)
      .execute();
    const { n } = await db
      .selectFrom('password_resets')
      .select(sql<number>`count(*)::int`.as('n'))
      .where('user_id', '=', userId)
      .where('created_at', '>', sql<Date>`now() - interval '1 hour'`)
      .executeTakeFirstOrThrow();
    if (n >= MAX_RESETS_PER_HOUR) return false;
    await db
      .insertInto('password_resets')
      .values({ token_hash: tokenHash, user_id: userId, expires_at: expiresAt })
      .execute();
    return true;
  },

  /** Spends the link and every other open link of that account. Returns whose it was, if still valid. */
  async useReset(tokenHash: string): Promise<string | null> {
    const used = await db
      .deleteFrom('password_resets')
      .where('token_hash', '=', tokenHash)
      .where('expires_at', '>', sql<Date>`now()`)
      .returning('user_id')
      .executeTakeFirst();
    if (!used) return null;
    await db.deleteFrom('password_resets').where('user_id', '=', used.user_id).execute();
    return used.user_id;
  },

  async saveStaffCode(userId: string, codeHash: string, expiresAt: Date, by: string) {
    const values = { code_hash: codeHash, expires_at: expiresAt, created_by: by, attempts: 0 };
    await db
      .insertInto('staff_reset_codes')
      .values({ user_id: userId, ...values })
      .onConflict((oc) => oc.column('user_id').doUpdateSet(values))
      .execute();
  },

  /** Counts the try first, so parallel guesses cannot go past the limit. A right code works once. */
  async useStaffCode(userId: string, codeHash: string, maxAttempts: number): Promise<boolean> {
    const tried = await db
      .updateTable('staff_reset_codes')
      .set((eb) => ({ attempts: eb('attempts', '+', 1) }))
      .where('user_id', '=', userId)
      .where('attempts', '<', maxAttempts)
      .where('expires_at', '>', sql<Date>`now()`)
      .returning('user_id')
      .executeTakeFirst();
    if (!tried) return false;
    const used = await db
      .deleteFrom('staff_reset_codes')
      .where('user_id', '=', userId)
      .where('code_hash', '=', codeHash)
      .returning('user_id')
      .executeTakeFirst();
    return used !== undefined;
  },

  async isRevoked(id: string): Promise<boolean> {
    const row = await db
      .selectFrom('revoked_sessions')
      .select('id')
      .where('id', '=', id)
      .executeTakeFirst();
    return row !== undefined;
  },
});

export type SessionsRepository = ReturnType<typeof sessionsRepository>;
