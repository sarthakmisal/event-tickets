import { sql } from 'kysely';
import type { Kysely } from 'kysely';

/**
 * Access and WhatsApp safety:
 * - revoked_sessions: signing out ends that session on the server, not only in the browser;
 * - events.cancel_requested_at: organisers ask, the owner cancels events that have sold tickets;
 * - bookings.whatsapp_consent and messages in AWAITING: nothing is sent to a buyer who did not ask;
 * - whatsapp_usage / whatsapp_numbers: the daily limit and a new number's slow start survive restarts
 *   and re-linking;
 * - whatsapp_restrictions: messages of a number WhatsApp restricted wait instead of moving elsewhere.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table revoked_sessions (
      id uuid primary key,
      expires_at timestamptz not null
    );

    alter table events add column cancel_requested_at timestamptz;

    alter table bookings add column whatsapp_consent boolean not null default false;
    -- Bookings made before the consent box existed keep the behaviour they were made under.
    update bookings set whatsapp_consent = true;

    alter table messages drop constraint if exists messages_status_check;
    alter table messages
      add constraint messages_status_check
        check (status in ('AWAITING','QUEUED','SENDING','SENT','FAILED')),
      add column request_code text,
      add column reply_jid text,
      add column reply_via text,
      add column resend_count integer not null default 0,
      add column last_resend_at timestamptz;
    create unique index messages_request_code_key on messages (request_code)
      where request_code is not null;

    create table whatsapp_numbers (
      phone text primary key,
      first_linked_at timestamptz not null default now()
    );
    -- Numbers already in use are not new: they keep the full daily limit.
    insert into whatsapp_numbers (phone, first_linked_at)
      select distinct phone, now() - interval '30 days' from whatsapp_sessions
      where registered and coalesce(phone, '') <> '';

    create table whatsapp_usage (
      phone text not null,
      day date not null,
      sent integer not null default 0,
      primary key (phone, day)
    );

    create table whatsapp_restrictions (
      owner_key text primary key,
      phone text,
      restricted_at timestamptz not null default now()
    );

    -- Organisers disabled earlier must not keep a live WhatsApp link.
    delete from whatsapp_sessions s using organisers o
      where o.id::text = s.owner_key and not o.active;
  `.execute(db);
}
