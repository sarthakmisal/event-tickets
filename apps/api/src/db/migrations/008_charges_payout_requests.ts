import { sql } from 'kysely';
import type { Kysely } from 'kysely';

/**
 * - events.charge_*: what the organiser adds on top of each paid ticket; bookings.charge_paise keeps what
 *   the buyer really paid, so a later change never touches old bookings;
 * - platform_settings: one row with the owner's rates for quick payouts;
 * - payout_requests: an organiser asks for a payout, the owner pays or declines. Rates are copied in, so
 *   changing them does not change a request already made. One open request per event;
 * - payouts.fee_paise: charge kept back from that payout;
 * - staff_reset_codes: one short-lived code per gate staff member, stored only as a keyed hash;
 * - users.last_login_at.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table events
      add column charge_mode text not null default 'NONE' check (charge_mode in ('NONE','FIXED','PERCENT')),
      add column charge_value integer not null default 0 check (charge_value >= 0);
    alter table bookings
      add column charge_paise integer not null default 0 check (charge_paise >= 0);
    alter table users add column last_login_at timestamptz;

    create table platform_settings (
      id smallint primary key default 1 check (id = 1),
      same_day_bps integer not null default 200 check (same_day_bps between 0 and 2000),
      next_day_bps integer not null default 100 check (next_day_bps between 0 and 2000)
    );
    insert into platform_settings default values;

    alter table payouts
      add column fee_paise bigint not null default 0 check (fee_paise >= 0 and fee_paise < amount_paise);

    create table payout_requests (
      id uuid primary key default gen_random_uuid(),
      organiser_id uuid not null references organisers(id) on delete restrict,
      event_id uuid not null references events(id) on delete restrict,
      speed text not null check (speed in ('SAME_DAY','NEXT_DAY','STANDARD')),
      amount_paise bigint not null check (amount_paise > 0),
      same_day_bps integer not null,
      next_day_bps integer not null,
      pay_to text not null,
      status text not null default 'PENDING' check (status in ('PENDING','PAID','DECLINED','WITHDRAWN')),
      requested_on date not null,
      requested_by uuid not null references users(id) on delete restrict,
      created_at timestamptz not null default now(),
      decided_by uuid references users(id) on delete restrict,
      decided_at timestamptz,
      decline_reason text not null default '',
      payout_id uuid references payouts(id) on delete restrict
    );
    create unique index payout_requests_open_idx on payout_requests (event_id) where status = 'PENDING';
    create index payout_requests_recent_idx on payout_requests (created_at desc);

    create table staff_reset_codes (
      user_id uuid primary key references users(id) on delete cascade,
      code_hash text not null,
      attempts integer not null default 0,
      expires_at timestamptz not null,
      created_by uuid not null references users(id) on delete cascade
    );

    create index scan_logs_staff_idx on scan_logs (scanned_by, created_at desc);
  `.execute(db);
}
