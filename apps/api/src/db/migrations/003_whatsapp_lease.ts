import { sql } from 'kysely';
import type { Kysely } from 'kysely';

/**
 * A linked WhatsApp session may only run in one process at a time (two copies kick each other out,
 * which looks like random disconnects). The process holding the lease renews it; others wait.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table whatsapp_sessions
      add column lease_holder text,
      add column lease_until timestamptz;
  `.execute(db);
}
