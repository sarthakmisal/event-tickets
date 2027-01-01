import type {
  BookingSource,
  BookingStatus,
  PayoutDirection,
  PayoutMethod,
  PayoutRequestStatus,
  PayoutSpeed,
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
import type { TicketCharge } from './money';
import type { PayoutRates } from './payout';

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
  /** Organisers only: the rate for their new events. */
  commissionBps: number | null;
}

/** What someone did at the gates. */
export interface GateStatsDto {
  entries: number;
  exits: number;
  rejected: number;
  lastScanAt: IsoDate | null;
}

/** A login with its activity: organisers and gate staff for the owner, own gate staff for an organiser. */
export type PersonDto = UserDto & GateStatsDto & { lastLoginAt: IsoDate | null };

/** Gate work on one event, per person. */
export type EventGateStaffDto = GateStatsDto & { id: string; name: string; active: boolean };
export interface EventGateDto {
  inside: number;
  /** Tickets that came in at least once. */
  arrived: number;
  staff: EventGateStaffDto[];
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

/** Owner only: everything about one organiser on one page. */
export interface OrganiserDetailDto {
  organiser: OrganiserDto;
  sales: EventSalesDto;
  ticketsSold: number;
  /** Above zero: you owe them. Below zero: they owe you. */
  duePaise: number;
  people: PersonDto[];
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

/** What a buyer sees of a ticket type: no totals, so sales cannot be worked out from it. */
export type PublicTierDto = Omit<TierDto, 'capacity' | 'sold' | 'held'>;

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
  /** Added on top of each paid ticket and shown to the buyer as "Platform charges". */
  charge: TicketCharge;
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
  /** Money from every paid booking of this event. */
  sales: EventSalesDto;
  /** The organiser asked the owner to cancel this event (it has sold tickets). */
  cancelRequestedAt: IsoDate | null;
}

export interface EventSalesDto {
  paidBookings: number;
  grossPaise: number;
  /** Part of gross that the organiser collected in cash. */
  cashPaise: number;
  platformFeePaise: number;
  organiserSharePaise: number;
  /** Part of gross that came from the organiser's platform charges. */
  chargesPaise: number;
}

/** The scanner's view of an event: nothing about prices, sales or commission. */
export interface GateEventDto {
  id: string;
  title: string;
  venue: string;
  startsAt: IsoDate;
  inside: number;
}

/** Live seat availability for the seat map (polled while choosing). */
export interface SeatMapDto {
  layout: SeatLayout;
  tiers: PublicTierDto[];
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
  /** null for a printed cash ticket sold without a number. */
  customerPhone: string | null;
  quantity: number;
  /** What the buyer pays: tickets plus platform charges. */
  amountPaise: number;
  chargePaise: number;
  platformFeePaise: number;
  organiserSharePaise: number;
  /** Opens the buyer's booking page; the panel uses it to share lost tickets. */
  accessToken: string;
  source: BookingSource;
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

/** The buyer's own view of a booking: the commission split is between the owner and the organiser. */
export type CustomerBookingDto = Omit<
  BookingDto,
  'platformFeePaise' | 'organiserSharePaise' | 'accessToken'
>;

export interface MessageDto {
  id: string;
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
  /** Numbers WhatsApp restricted, whose messages wait (owner: every organiser; organiser: own). */
  onHold: WhatsAppHoldDto[];
}

export interface WhatsAppHoldDto {
  organiserId: string | null;
  name: string;
  phone: string | null;
  since: IsoDate;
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
  cashPaise: number;
  platformFeePaise: number;
  organiserSharePaise: number;
  paidBookings: number;
  ticketsSold: number;
  liveEvents: number;
  inside: number;
  organisers: number | null;
  pendingMessages: number;
  /** Linked numbers WhatsApp has restricted; their messages are on hold. */
  whatsappOnHold: number;
  /** Events whose organiser asked for cancellation (owner: to approve; organiser: waiting). */
  cancelRequests: number;
  /** Payout requests waiting for the owner. */
  payoutRequests: number;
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
  tiers: PublicTierDto[];
}

export interface PaymentIntentDto {
  provider: PaymentProviderName;
  orderId: string;
  amountPaise: number;
  /** Razorpay public key id; null for the mock provider. */
  keyId: string | null;
}

export interface CreatedBookingDto {
  booking: CustomerBookingDto;
  /** null when the booking is free and was confirmed immediately. */
  payment: PaymentIntentDto | null;
  accessToken: string;
}

export interface PublicBookingDto {
  booking: CustomerBookingDto;
  event: PublicEventDto;
  whatsapp: TicketDeliveryDto;
  /** Emails of the tickets still possible for this booking (0 = not available). */
  emailsLeft: number;
}

/** SENT / SENDING, TAP = the buyer can ask for the tickets with `link`, NONE = not available. */
export interface TicketDeliveryDto {
  state: 'NONE' | 'TAP' | 'SENDING' | 'SENT';
  /** Opens WhatsApp with the request already typed. */
  link: string | null;
}

export interface TicketViewDto {
  ticket: TicketDto;
  eventId: string;
  eventTitle: string;
  category: EventCategory;
  venue: string;
  startsAt: IsoDate;
  posterUrl: string | null;
}

export interface MediaDto {
  id: string;
  url: string;
}

/** One page of a list. */
export interface PageInfo {
  total: number;
  page: number;
  pageSize: number;
}
export type BookingPage = PageInfo & { bookings: BookingDto[] };
export type EventPageDto = PageInfo & { events: EventDto[] };
export type MessagePage = PageInfo & {
  messages: MessageDto[];
  counts: Record<MessageStatus, number>;
};

export interface EventOptionDto {
  id: string;
  title: string;
  startsAt: IsoDate;
}

/** Who changed an event, when, and what (owner only). */
export interface EventChangeDto {
  id: string;
  actorName: string;
  action: string;
  changes: { field: string; from: string; to: string }[];
  createdAt: IsoDate;
}

/** What is still to be settled for one event. */
export interface EventBalanceDto {
  eventId: string;
  eventTitle: string;
  organiserId: string;
  organiserName: string;
  startsAt: IsoDate;
  /** Organiser's part of the money you collected online. */
  onlineSharePaise: number;
  /** Your commission on cash the organiser collected. */
  cashCommissionPaise: number;
  /** Paid to the organiser minus received from them. */
  settledPaise: number;
  /** Above zero: you owe the organiser. Below zero: they owe you. */
  duePaise: number;
  /** Payouts can be requested once the event is over. */
  over: boolean;
  /** The payout request that is waiting, if any. */
  request: PayoutRequestDto | null;
}

export interface PayoutRequestDto {
  id: string;
  eventId: string;
  eventTitle: string;
  organiserName: string;
  speed: PayoutSpeed;
  amountPaise: number;
  /** Charge for this speed, taken out of the amount. Lower if the payment comes later than asked. */
  feePaise: number;
  rates: PayoutRates;
  payTo: string;
  status: PayoutRequestStatus;
  requestedOn: string;
  /** The money should arrive by this day. */
  dueOn: string;
  requestedBy: string;
  declineReason: string;
  createdAt: IsoDate;
}
export type PayoutRequestPage = PageInfo & { requests: PayoutRequestDto[] };

export interface PayoutDto {
  id: string;
  eventId: string;
  eventTitle: string;
  organiserName: string;
  direction: PayoutDirection;
  /** Settled for the event. The organiser received this minus the charge for a quick payout. */
  amountPaise: number;
  feePaise: number;
  method: PayoutMethod;
  reference: string;
  paidOn: string;
  note: string;
  createdByName: string;
  createdAt: IsoDate;
  voidedAt: IsoDate | null;
}

export type BalancePage = PageInfo & {
  balances: EventBalanceDto[];
  /** Sums over every event, not just this page. */
  toPayPaise: number;
  toReceivePaise: number;
};
export type ScanPage = PageInfo & { scans: ScanLogDto[] };
export type PayoutPage = PageInfo & { payouts: PayoutDto[] };

/** Public facts about the business running the site (policy pages, footer). */
export interface SiteInfoDto {
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  /** False when no mail account is configured. */
  emailEnabled: boolean;
}
