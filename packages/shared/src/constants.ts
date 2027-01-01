export const ROLES = ['OWNER', 'ORGANISER', 'GATE_STAFF'] as const;
export type Role = (typeof ROLES)[number];

export const EVENT_STATUSES = ['DRAFT', 'PUBLISHED', 'CANCELLED'] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

export const BOOKING_STATUSES = ['PENDING', 'PAID', 'EXPIRED', 'CANCELLED'] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/** ISSUED = never scanned, INSIDE = entered, EXITED = left (may re-enter), VOID = cancelled. */
export const TICKET_STATES = ['ISSUED', 'INSIDE', 'EXITED', 'VOID'] as const;
export type TicketState = (typeof TICKET_STATES)[number];

export const SCAN_MODES = ['ENTRY', 'EXIT'] as const;
export type ScanMode = (typeof SCAN_MODES)[number];

/** AWAITING: the buyer has not asked for WhatsApp yet, so nothing is sent until they do. */
export const MESSAGE_STATUSES = ['AWAITING', 'QUEUED', 'SENDING', 'SENT', 'FAILED'] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

/**
 * CREATED: order made, no money seen. AUTHORIZED: bank approved, not yet captured. CAPTURED: money is
 * ours (never moves back). FAILED: the last attempt failed; the customer may retry on the same order.
 * REFUNDED: fully refunded.
 */
export const PAYMENT_STATUSES = [
  'CREATED',
  'AUTHORIZED',
  'CAPTURED',
  'FAILED',
  'REFUNDED',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const REFUND_STATUSES = ['NONE', 'PENDING', 'PROCESSED', 'FAILED'] as const;
export type RefundStatus = (typeof REFUND_STATUSES)[number];

export const PAYMENT_PROVIDERS = ['mock', 'razorpay'] as const;
export type PaymentProviderName = (typeof PAYMENT_PROVIDERS)[number];

/** ONLINE: paid through the site (or free). CASH: sold in person by the organiser, who keeps the cash. */
export const BOOKING_SOURCES = ['ONLINE', 'CASH'] as const;
export type BookingSource = (typeof BOOKING_SOURCES)[number];

export const PAYOUT_METHODS = ['UPI', 'BANK', 'CASH'] as const;
export type PayoutMethod = (typeof PAYOUT_METHODS)[number];

/** Which way the money went: you paid the organiser, or they paid you (commission on cash sales). */
export const PAYOUT_DIRECTIONS = ['TO_ORGANISER', 'FROM_ORGANISER'] as const;
export type PayoutDirection = (typeof PAYOUT_DIRECTIONS)[number];

/** How soon an organiser wants a payout. Sooner can cost a percentage, set by the platform owner. */
export const PAYOUT_SPEEDS = ['SAME_DAY', 'NEXT_DAY', 'STANDARD'] as const;
export type PayoutSpeed = (typeof PAYOUT_SPEEDS)[number];
export const PAYOUT_REQUEST_STATUSES = ['PENDING', 'PAID', 'DECLINED', 'WITHDRAWN'] as const;
export type PayoutRequestStatus = (typeof PAYOUT_REQUEST_STATUSES)[number];

/** What an organiser adds on top of the ticket price; buyers see it as "Platform charges". */
export const CHARGE_MODES = ['NONE', 'FIXED', 'PERCENT'] as const;
export type ChargeMode = (typeof CHARGE_MODES)[number];
/** Per ticket, so a slip of the finger cannot double a price. */
export const MAX_CHARGE_PAISE = 50_000;

/** Codes an organiser gives gate staff who forgot their password. */
export const RESET_CODE_MINUTES = 10;
export const RESET_CODE_ATTEMPTS = 5;

/** Rows per page in the panel's lists. */
export const PAGE_SIZE = 25;
/** How often one booking's tickets can be emailed. */
export const MAX_TICKET_EMAILS = 3;

/** How long seats stay reserved while the customer pays. */
export const HOLD_MINUTES = 15;
export const MAX_TICKETS_PER_BOOKING = 10;
export const BPS_DENOMINATOR = 10_000;
export const MAX_COMMISSION_BPS = 5_000;

export const TICKET_CODE_LENGTH = 10;
/** Crockford base32 — no I, L, O, U so codes survive being read aloud or typed. */
export const TICKET_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** What kind of show an event is; drives the public site's category navigation. */
export const EVENT_CATEGORIES = [
  'Music',
  'Comedy',
  'Theatre',
  'Dance',
  'Workshop',
  'Festival',
  'Sports',
  'Kids',
  'Spiritual',
  'Screening',
  'Other',
] as const;
export type EventCategory = (typeof EVENT_CATEGORIES)[number];

/** GENERAL: ticket types with a head-count each. SEATED: customers pick seats on a map. */
export const SEATING_MODES = ['GENERAL', 'SEATED'] as const;
export type SeatingMode = (typeof SEATING_MODES)[number];

/** Default colours offered for ticket types (also used to draw them on the seat map). */
export const TIER_COLORS = [
  '#14b8a6',
  '#a855f7',
  '#f43f5e',
  '#3b82f6',
  '#f59e0b',
  '#ec4899',
  '#22c55e',
  '#6366f1',
] as const;

export const MAX_TIERS = 10;
export const MAX_SEATS_PER_LAYOUT = 6000;
export const MAX_MEDIA_BYTES = 4 * 1024 * 1024;
