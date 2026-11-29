import type { ColumnType, Generated, Kysely, Transaction } from 'kysely';
import type {
  BookingStatus,
  EventStatus,
  MessageStatus,
  PaymentProviderName,
  PaymentStatus,
  RefundStatus,
  Role,
  SeatingMode,
  SeatLayout,
  ScanMode,
  TicketState,
} from '@et/shared';

export interface OrganisersTable {
  id: Generated<string>;
  name: string;
  phone: string;
  email: string;
  commission_bps: number;
  active: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface UsersTable {
  id: Generated<string>;
  name: string;
  phone: string;
  email: string | null;
  password_hash: string;
  role: Role;
  organiser_id: string | null;
  active: Generated<boolean>;
  /** Bumped on password change so older session tokens stop working. */
  pw_version: Generated<number>;
  created_at: Generated<Date>;
}

export interface EventsTable {
  id: Generated<string>;
  organiser_id: string;
  title: string;
  description: Generated<string>;
  venue: string;
  starts_at: Date;
  ends_at: Date | null;
  price_paise: number;
  capacity: number;
  status: Generated<EventStatus>;
  /** Snapshot of the organiser's commission when the event was created. */
  commission_bps: number;
  category: Generated<string>;
  language: Generated<string>;
  city: Generated<string>;
  duration_minutes: number | null;
  age_limit: Generated<string>;
  poster_media_id: string | null;
  banner_media_id: string | null;
  featured: Generated<boolean>;
  seating_mode: Generated<SeatingMode>;
  /** jsonb SeatLayout (SEATED events). */
  seat_layout: ColumnType<SeatLayout | null, string | null | undefined, string | null>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface MediaTable {
  id: Generated<string>;
  organiser_id: string | null;
  content_type: string;
  bytes: Buffer;
  size: number;
  created_at: Generated<Date>;
}

export interface TicketTiersTable {
  id: Generated<string>;
  event_id: string;
  name: string;
  price_paise: number;
  color: Generated<string>;
  /** GENERAL seating only. */
  capacity: number | null;
  sort_order: Generated<number>;
  /** Removed by the organiser after it was used in a booking; kept for history. */
  archived: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface BookingLinesTable {
  id: Generated<string>;
  booking_id: string;
  event_id: string;
  tier_id: string;
  seat_key: string | null;
  seat_label: string | null;
  tier_name: string;
  price_paise: number;
  position: Generated<number>;
}

export interface BookingsTable {
  id: Generated<string>;
  event_id: string;
  customer_name: string;
  customer_phone: string;
  quantity: number;
  /** jsonb: read as string[], written as a JSON string. */
  attendee_names: ColumnType<string[], string | undefined, string>;
  amount_paise: number;
  status: BookingStatus;
  hold_expires_at: Date | null;
  access_token: string;
  platform_fee_paise: Generated<number>;
  organiser_share_paise: Generated<number>;
  needs_refund: Generated<boolean>;
  paid_at: Date | null;
  created_at: Generated<Date>;
}

export interface TicketsTable {
  id: Generated<string>;
  booking_id: string;
  event_id: string;
  code: string;
  attendee_name: string;
  state: Generated<TicketState>;
  tier_name: string | null;
  seat_label: string | null;
  position: Generated<number>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface ScanLogsTable {
  id: Generated<string>;
  event_id: string | null;
  ticket_id: string | null;
  code: string;
  mode: ScanMode;
  ok: boolean;
  reason: string | null;
  scanned_by: string;
  created_at: Generated<Date>;
}

export type PaymentEventSource = 'CHECKOUT' | 'WEBHOOK' | 'RECONCILE' | 'SYSTEM';

export interface PaymentsTable {
  id: Generated<string>;
  booking_id: string;
  provider: PaymentProviderName;
  provider_order_id: string;
  provider_payment_id: string | null;
  amount_paise: number;
  status: Generated<PaymentStatus>;
  method: string | null;
  failure_reason: string | null;
  failed_attempts: Generated<number>;
  /** What the provider actually captured (normally equal to amount_paise). */
  captured_paise: number | null;
  captured_at: Date | null;
  refund_status: Generated<RefundStatus>;
  refund_id: string | null;
  refund_error: string | null;
  refund_attempts: Generated<number>;
  refund_next_at: Date | null;
  refunded_at: Date | null;
  /** Reconciliation: how often we asked the provider, and when to ask next. */
  checks: Generated<number>;
  next_check_at: Generated<Date>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface PaymentEventsTable {
  id: Generated<string>;
  payment_id: string | null;
  source: PaymentEventSource;
  kind: string;
  provider_event_id: string | null;
  detail: ColumnType<Record<string, unknown>, string | undefined, string>;
  created_at: Generated<Date>;
}

export interface MessagesTable {
  id: Generated<string>;
  booking_id: string | null;
  template: string;
  to_phone: string;
  body: string;
  status: Generated<MessageStatus>;
  attempts: Generated<number>;
  next_attempt_at: Generated<Date>;
  locked_at: Date | null;
  last_error: string | null;
  created_at: Generated<Date>;
  sent_at: Date | null;
  /** Tickets whose QR images go out with the message (jsonb string[]). */
  ticket_codes: ColumnType<string[], string | undefined, string>;
  /** Parts already delivered (text/images), so a retry continues instead of repeating. */
  parts_sent: Generated<number>;
}

export interface WhatsappSessionsTable {
  owner_key: string;
  /** Baileys credentials, serialised with BufferJSON. */
  creds: string;
  registered: Generated<boolean>;
  phone: string | null;
  updated_at: Generated<Date>;
  /** Which process runs this session right now, and until when (renewed while it runs). */
  lease_holder: string | null;
  lease_until: Date | null;
}

export interface WhatsappAuthKeysTable {
  owner_key: string;
  type: string;
  id: string;
  /** Serialised with BufferJSON. */
  value: string;
}

export interface Database {
  organisers: OrganisersTable;
  users: UsersTable;
  events: EventsTable;
  media: MediaTable;
  ticket_tiers: TicketTiersTable;
  booking_lines: BookingLinesTable;
  bookings: BookingsTable;
  tickets: TicketsTable;
  scan_logs: ScanLogsTable;
  payments: PaymentsTable;
  payment_events: PaymentEventsTable;
  messages: MessagesTable;
  whatsapp_sessions: WhatsappSessionsTable;
  whatsapp_auth_keys: WhatsappAuthKeysTable;
}

export type Db = Kysely<Database>;
/** Repositories accept either, so the same code runs inside or outside a transaction. */
export type Executor = Kysely<Database> | Transaction<Database>;
