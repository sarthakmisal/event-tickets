import { sql } from 'kysely';
import type { Kysely } from 'kysely';

/**
 * Full payment lifecycle. A payment row follows the provider's truth (never moves back from CAPTURED),
 * remembers why attempts failed, and carries its refund. payment_events is an append-only audit trail
 * of everything we saw (checkout, webhook, reconciliation), also used to drop duplicate webhooks.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    alter table payments drop constraint if exists payments_status_check;
    alter table payments add constraint payments_status_check
      check (status in ('CREATED','AUTHORIZED','CAPTURED','FAILED','REFUNDED'));
    alter table payments
      add column method text,
      add column failure_reason text,
      add column failed_attempts integer not null default 0,
      add column captured_paise integer,
      add column captured_at timestamptz,
      add column refund_status text not null default 'NONE'
        check (refund_status in ('NONE','PENDING','PROCESSED','FAILED')),
      add column refund_id text unique,
      add column refund_error text,
      add column refund_attempts integer not null default 0,
      add column refund_next_at timestamptz,
      add column refunded_at timestamptz,
      add column checks integer not null default 0,
      add column next_check_at timestamptz not null default now(),
      add column updated_at timestamptz not null default now();
    create index payments_open_idx on payments (next_check_at)
      where status in ('CREATED','AUTHORIZED','FAILED');
    create index payments_refund_idx on payments (refund_next_at)
      where refund_status in ('NONE','PENDING') and status = 'CAPTURED';

    create table payment_events (
      id uuid primary key default gen_random_uuid(),
      payment_id uuid references payments(id) on delete cascade,
      source text not null check (source in ('CHECKOUT','WEBHOOK','RECONCILE','SYSTEM')),
      kind text not null,
      provider_event_id text unique,
      detail jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now()
    );
    create index payment_events_payment_idx on payment_events (payment_id, created_at);
  `.execute(db);
}
