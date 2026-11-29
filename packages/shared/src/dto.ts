import type {
  BookingStatus,
  EventCategory,
  EventStatus,
  SeatingMode,
  MessageStatus,
  PaymentProviderName,
  PaymentStatus,
  RefundStatus,
  Role,
  ScanMode,
  TicketState,
} from './constants';
import type { ScanRejection } from './ticket';
import type { SeatLayout } from './seating';

/** Dates travel as ISO-8601 strings. */
export type IsoDate = string;

export interface UserDto {
  id: string;
  name: string;
  role: Role;
  phone: string;
  email: string | null;
  organiserId: string | null;
  organiserName: string | null;
  active: boolean;
}

export interface OrganiserDto {
  id: string;
  name: string;
  phone: string;
  email: string;
  commissionBps: number;
  active: boolean;
  eventCount: number;
  createdAt: IsoDate;
}

/** A ticket type ("Gold", "Balcony", "Early bird") with its live availability. */
export interface TierDto {
  id: string;
  name: string;
  pricePaise: number;
  color: string;
  /** GENERAL seating: tickets of this type in total; SEATED: sellable seats of this type. */
  capacity: number;
  sold: number;
  held: number;
  remaining: number;
}

/** Presentation fields shared by the panel and the public site. */
export interface EventDetailsDto {
  category: EventCategory;
  language: string;
  city: string;
  durationMinutes: number | null;
  ageLimit: string;
  posterId: string | null;
  bannerId: string | null;
  /** Ready-to-use image URLs (null when not uploaded). */
  posterUrl: string | null;
  bannerUrl: string | null;
  featured: boolean;
  seatingMode: SeatingMode;
}

export interface EventDto extends EventDetailsDto {
  id: string;
  organiserId: string;
  organiserName: string;
  title: string;
  description: string;
  venue: string;
  startsAt: IsoDate;
  endsAt: IsoDate | null;
  /** Lowest ticket price ("from ₹…"). */
  pricePaise: number;
  capacity: number;
  status: EventStatus;
  commissionBps: number;
  sold: number;
  held: number;
  remaining: number;
  inside: number;
  tiers: TierDto[];
  seatLayout: SeatLayout | null;
}

/** Live seat availability for the seat map (polled while choosing). */
export interface SeatMapDto {
  layout: SeatLayout;
  tiers: TierDto[];
  /** Paid seats. */
  sold: string[];
  /** Seats held by someone who is paying right now (may free up). */
  held: string[];
}

export interface TicketDto {
  id: string;
  code: string;
  attendeeName: string;
  state: TicketState;
  tierName: string | null;
  /** "Balcony · F-10" for seated events. */
  seatLabel: string | null;
}

/** One ticket in a booking (also before payment, when no ticket exists yet). */
export interface BookingItemDto {
  tierName: string;
  seatLabel: string | null;
  pricePaise: number;
}

/** Where the money for a booking stands, as last confirmed with the payment provider. */
export interface BookingPaymentDto {
  status: PaymentStatus;
  /** upi / card / netbanking / wallet, once known. */
  method: string | null;
  /** Why the last attempt failed (provider's words), if it did. */
  failureReason: string | null;
  failedAttempts: number;
  refundStatus: RefundStatus;
  refundedAt: IsoDate | null;
}

export interface BookingDto {
  id: string;
  eventId: string;
  eventTitle: string;
  customerName: string;
  customerPhone: string;
  quantity: number;
  amountPaise: number;
  platformFeePaise: number;
  organiserSharePaise: number;
  status: BookingStatus;
  needsRefund: boolean;
  /** null for free bookings. */
  payment: BookingPaymentDto | null;
  holdExpiresAt: IsoDate | null;
  paidAt: IsoDate | null;
  createdAt: IsoDate;
  items: BookingItemDto[];
  tickets: TicketDto[];
}

export interface MessageDto {
  id: string;
  /** Text + ticket images: how many pieces, and how many are delivered. */
  parts: number;
  partsSent: number;
  bookingId: string | null;
  toPhone: string;
  body: string;
  status: MessageStatus;
  attempts: number;
  lastError: string | null;
  createdAt: IsoDate;
  sentAt: IsoDate | null;
}

export type WhatsAppConnectionState = 'DISCONNECTED' | 'CONNECTING' | 'QR' | 'CONNECTED';

/** Linked-number status for the signed-in owner (platform number) or organiser (their own). */
export interface WhatsAppStatusDto {
  /** False when the server is not running the QR sender; the panel hides the card. */
  supported: boolean;
  scope: 'PLATFORM' | 'ORGANISER';
  state: WhatsAppConnectionState;
  /** Raw QR string to render while state is QR. */
  qr: string | null;
  phone: string | null;
  /** Why the last connection attempt ended (shown to the user), if it did. */
  error: string | null;
  /** Organisers only: true when the platform number will send for them until they link their own. */
  fallbackConnected: boolean;
}

export interface ScanResultDto {
  ok: boolean;
  mode: ScanMode;
  code: string;
  reason: ScanRejection | null;
  message: string;
  attendeeName: string | null;
  eventTitle: string | null;
  /** Shown big on the gate screen so staff can point people to the right block. */
  ticketType: string | null;
  seatLabel: string | null;
  inside: number | null;
}

export interface ScanLogDto {
  id: string;
  code: string;
  mode: ScanMode;
  ok: boolean;
  reason: ScanRejection | null;
  attendeeName: string | null;
  scannedBy: string;
  createdAt: IsoDate;
}

export interface DashboardDto {
  scope: 'platform' | 'organiser';
  grossPaise: number;
  platformFeePaise: number;
  organiserSharePaise: number;
  paidBookings: number;
  ticketsSold: number;
  liveEvents: number;
  inside: number;
  organisers: number | null;
  pendingMessages: number;
}

export interface PublicEventDto extends EventDetailsDto {
  id: string;
  title: string;
  description: string;
  venue: string;
  startsAt: IsoDate;
  endsAt: IsoDate | null;
  /** Lowest ticket price ("from ₹…"). */
  pricePaise: number;
  remaining: number;
  maxPerBooking: number;
  organiserName: string;
  open: boolean;
  tiers: TierDto[];
}

export interface PaymentIntentDto {
  provider: PaymentProviderName;
  orderId: string;
  amountPaise: number;
  /** Razorpay public key id; null for the mock provider. */
  keyId: string | null;
}

export interface CreatedBookingDto {
  booking: BookingDto;
  /** null when the booking is free and was confirmed immediately. */
  payment: PaymentIntentDto | null;
  accessToken: string;
}

export interface PublicBookingDto {
  booking: BookingDto;
  event: PublicEventDto;
}

export interface TicketViewDto {
  ticket: TicketDto;
  eventId: string;
  eventTitle: string;
  venue: string;
  startsAt: IsoDate;
  posterUrl: string | null;
}

export interface MediaDto {
  id: string;
  url: string;
}
