import { sql } from 'kysely';
import type { Kysely } from 'kysely';

/**
 * The public catalogue and seat selection:
 * - media: uploaded posters/banners (kept in Postgres so every host, even one without a disk, serves them);
 * - event presentation fields (category, language, city, duration, age, poster, banner, featured);
 * - ticket_tiers: an event's ticket types; every existing event gets one "General" type;
 * - seat layouts (SEATED events) stored on the event as a description that expands into seat keys;
 * - booking_lines: one row per ticket in a booking (type, seat, price), also before payment;
 * - tickets carry their type and seat; messages can carry ticket QR images, sent in resumable parts.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    create table media (
      id uuid primary key default gen_random_uuid(),
      organiser_id uuid references organisers(id) on delete set null,
      content_type text not null check (content_type in ('image/jpeg','image/png','image/webp')),
      bytes bytea not null,
      size integer not null,
      created_at timestamptz not null default now()
    );

    alter table events
      add column category text not null default 'Other',
      add column language text not null default '',
      add column city text not null default '',
      add column duration_minutes integer,
      add column age_limit text not null default '',
      add column poster_media_id uuid references media(id) on delete set null,
      add column banner_media_id uuid references media(id) on delete set null,
      add column featured boolean not null default false,
      add column seating_mode text not null default 'GENERAL' check (seating_mode in ('GENERAL','SEATED')),
      add column seat_layout jsonb;
    create index events_public_idx on events (status, starts_at);
    -- A seated layout may have every seat blocked for a while.
    alter table events drop constraint if exists events_capacity_check;
    alter table events add constraint events_capacity_check check (capacity >= 0);

    create table ticket_tiers (
      id uuid primary key default gen_random_uuid(),
      event_id uuid not null references events(id) on delete cascade,
      name text not null,
      price_paise integer not null check (price_paise >= 0),
      color text not null default '#14b8a6',
      capacity integer,
      sort_order integer not null default 0,
      archived boolean not null default false,
      created_at timestamptz not null default now()
    );
    create index ticket_tiers_event_idx on ticket_tiers (event_id);
    insert into ticket_tiers (event_id, name, price_paise, capacity)
      select id, 'General', price_paise, capacity from events;

    create table booking_lines (
      id uuid primary key default gen_random_uuid(),
      booking_id uuid not null references bookings(id) on delete cascade,
      event_id uuid not null references events(id) on delete cascade,
      tier_id uuid not null references ticket_tiers(id),
      seat_key text,
      seat_label text,
      tier_name text not null,
      price_paise integer not null,
      position integer not null default 0
    );
    create index booking_lines_booking_idx on booking_lines (booking_id);
    create index booking_lines_event_idx on booking_lines (event_id, tier_id);
    create index booking_lines_seat_idx on booking_lines (event_id, seat_key) where seat_key is not null;
    insert into booking_lines (booking_id, event_id, tier_id, tier_name, price_paise, position)
      select b.id, b.event_id, t.id, t.name, t.price_paise, g.n
      from bookings b
      join ticket_tiers t on t.event_id = b.event_id
      cross join lateral generate_series(0, b.quantity - 1) as g(n);

    alter table tickets
      add column tier_name text,
      add column seat_label text,
      add column position integer not null default 0;

    alter table messages
      add column ticket_codes jsonb not null default '[]'::jsonb,
      add column parts_sent integer not null default 0;
  `.execute(db);
}
