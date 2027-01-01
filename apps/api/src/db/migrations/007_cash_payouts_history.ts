import { sql } from 'kysely';
import type { Kysely } from 'kysely';

/**
 * - bookings.source / sold_by: tickets an organiser sells in person for cash;
 * - payouts: every settlement between the platform and an organiser. Never edited or deleted: a wrong
 *   entry is voided. What is still owed is always calculated, never stored;
 * - event_changes: who changed what on an event;
 * - password_resets: only a hash of the emailed token is kept;
 * - indexes for the paged lists and for finding a booking by phone.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table bookings
      alter column customer_phone drop not null,
      add column source text not null default 'ONLINE' check (source in ('ONLINE','CASH')),
      add column sold_by uuid references users(id) on delete restrict,
      add column ticket_emails integer not null default 0;

    create table payouts (
      id uuid primary key default gen_random_uuid(),
      organiser_id uuid not null references organisers(id) on delete restrict,
      event_id uuid not null references events(id) on delete restrict,
      direction text not null check (direction in ('TO_ORGANISER','FROM_ORGANISER')),
      amount_paise bigint not null check (amount_paise > 0),
      method text not null check (method in ('UPI','BANK','CASH')),
      reference text not null default '',
      paid_on date not null,
      note text not null default '',
      created_by uuid not null references users(id) on delete restrict,
      created_at timestamptz not null default now(),
      voided_at timestamptz,
      voided_by uuid references users(id) on delete restrict
    );
    create index payouts_event_idx on payouts (event_id);
    create index payouts_organiser_idx on payouts (organiser_id, created_at desc);

    create table event_changes (
      id uuid primary key default gen_random_uuid(),
      event_id uuid not null references events(id) on delete restrict,
      actor_id uuid not null references users(id) on delete restrict,
      action text not null,
      changes jsonb not null default '[]'::jsonb,
      created_at timestamptz not null default clock_timestamp()
    );
    create index event_changes_event_idx on event_changes (event_id, created_at desc);

    create table password_resets (
      token_hash text primary key,
      user_id uuid not null references users(id) on delete cascade,
      expires_at timestamptz not null,
      created_at timestamptz not null default now()
    );
    create index password_resets_user_idx on password_resets (user_id);

    create index bookings_recent_idx on bookings (event_id, created_at desc);
    create index bookings_phone_idx on bookings (customer_phone);
    create index messages_recent_idx on messages (created_at desc);
  `.execute(db);
}
