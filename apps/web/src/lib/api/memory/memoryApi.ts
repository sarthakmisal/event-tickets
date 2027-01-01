import type { ZodTypeAny, z } from 'zod';
import {
  addDays,
  chargeOn,
  dayInIndia,
  daysBetween,
  declineRequestSchema,
  PAYOUT_DAYS,
  payoutFee,
  payoutSettingsSchema,
  payRequestSchema,
  requestPayoutSchema,
  RESET_CODE_MINUTES,
  staffResetSchema,
  cashSaleSchema,
  createPayoutSchema,
  isEventOver,
  PAGE_SIZE,
  setPasswordSchema,
  changePasswordSchema,
  auditoriumLayout,
  confirmPaymentSchema,
  createBookingSchema,
  createEventSchema,
  createOrganiserSchema,
  createStaffSchema,
  decideScan,
  extractTicketCode,
  formatINR,
  generateTicketCode,
  holdExpiresAt,
  isEventOpen,
  loginSchema,
  MAX_RESENDS,
  RESEND_GAP_MINUTES,
  ticketRequestLink,
  MAX_TICKETS_PER_BOOKING,
  MESSAGE_TEMPLATES,
  phoneSchema,
  renderTemplate,
  scanSchema,
  SCAN_REJECTION_MESSAGES,
  layoutProblems,
  requestedCount,
  seatLabel,
  seatsRemaining,
  sellableSeats,
  splitCommission,
  TIER_COLORS,
  updateEventSchema,
  updateOrganiserSchema,
  updateSeatingSchema,
} from '@et/shared';
import type {
  PayoutRates,
  PayoutRequestDto,
  PersonDto,
  TicketCharge,
  BookingDto,
  BookingSource,
  EventBalanceDto,
  EventChangeDto,
  PayoutDto,
  TicketChoice,
  BookingPaymentDto,
  BookingStatus,
  CustomerBookingDto,
  DashboardDto,
  EventSalesDto,
  PublicTierDto,
  TicketDeliveryDto,
  EventCategory,
  EventDto,
  EventStatus,
  SeatingMode,
  SeatLayout,
  TierDto,
  MessageDto,
  MessageStatus,
  OrganiserDto,
  PublicEventDto,
  Role,
  ScanLogDto,
  ScanMode,
  ScanRejection,
  TicketState,
  UserDto,
  WhatsAppStatusDto,
} from '@et/shared';
import { ApiError } from '../types';
import type { Api } from '../types';

/**
 * In-browser implementation of the API. It reuses the exact rules from @et/shared (commission
 * split, gate state machine, capacity, validation schemas) and mirrors the server's behaviour and
 * error codes, so what you see here is what the real backend does — minus the database.
 */

interface Org {
  id: string;
  name: string;
  phone: string;
  email: string;
  commissionBps: number;
  active: boolean;
  createdAt: Date;
}
interface User {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  password: string;
  role: Role;
  organiserId: string | null;
  active: boolean;
  lastLoginAt?: Date;
}
interface Ev {
  id: string;
  organiserId: string;
  title: string;
  description: string;
  venue: string;
  startsAt: Date;
  endsAt: Date | null;
  pricePaise: number;
  capacity: number;
  status: EventStatus;
  commissionBps: number;
  category: EventCategory;
  language: string;
  city: string;
  durationMinutes: number | null;
  ageLimit: string;
  posterId: string | null;
  bannerId: string | null;
  featured: boolean;
  seatingMode: SeatingMode;
  seatLayout: SeatLayout | null;
  tiers: Tier[];
  cancelRequestedAt: Date | null;
  charge: TicketCharge;
}
interface Tier {
  id: string;
  name: string;
  pricePaise: number;
  color: string;
  capacity: number | null;
}
interface Line {
  tierId: string;
  tierName: string;
  seatKey: string | null;
  seatLabel: string | null;
  pricePaise: number;
}
interface Bk {
  id: string;
  eventId: string;
  customerName: string;
  customerPhone: string | null;
  source: BookingSource;
  quantity: number;
  attendeeNames: string[];
  amountPaise: number;
  chargePaise: number;
  status: BookingStatus;
  holdExpiresAt: Date | null;
  accessToken: string;
  platformFeePaise: number;
  organiserSharePaise: number;
  needsRefund: boolean;
  paidAt: Date | null;
  createdAt: Date;
  lines: Line[];
  whatsappConsent: boolean;
}
interface Tk {
  id: string;
  bookingId: string;
  eventId: string;
  code: string;
  attendeeName: string;
  state: TicketState;
  tierName: string;
  seatLabel: string | null;
}
interface Msg {
  id: string;
  bookingId: string;
  toPhone: string;
  body: string;
  status: MessageStatus;
  attempts: number;
  nextAttemptAt: Date;
  lastError: string | null;
  createdAt: Date;
  sentAt: Date | null;
  requestCode: string;
  resends: number;
  lastResendAt: Date | null;
}
interface Scan {
  id: string;
  eventId: string | null;
  ticketId: string | null;
  code: string;
  mode: ScanMode;
  ok: boolean;
  reason: ScanRejection | null;
  userId: string;
  createdAt: Date;
}
interface Pay {
  orderId: string;
  bookingId: string;
  amountPaise: number;
  captured: boolean;
  status: BookingPaymentDto['status'];
  failureReason: string | null;
  failedAttempts: number;
  refundStatus: BookingPaymentDto['refundStatus'];
  refundedAt: Date | null;
}

export interface Persona {
  label: string;
  login: string;
  role: Role;
}

export interface DemoControls {
  personas: Persona[];
  /** Jump the demo clock forward (e.g. to let a seat hold expire). */
  advanceMinutes(minutes: number): void;
  /** Make WhatsApp sends fail so the retry/backoff behaviour is visible. */
  setWhatsAppFailing(failing: boolean): void;
  isWhatsAppFailing(): boolean;
  /** Ticket codes of an event, for quick scanner testing. */
  ticketCodes(
    eventId?: string,
  ): { code: string; attendeeName: string; state: TicketState; eventId: string }[];
  publicEventId(): string | null;
  subscribe(listener: () => void): () => void;
}

export const DEMO_PASSWORD = 'demo1234';
const WEB_URL = 'https://tickets.example.com';
const SLOW = 140;
const DAY = 86_400_000;
const MAX_ATTEMPTS = 5;

const uid = () => crypto.randomUUID();
const randomInt = (max: number) => crypto.getRandomValues(new Uint32Array(1))[0]! % max;
const token = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) =>
    b.toString(36).padStart(2, '0'),
  ).join('');

const when = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Kolkata',
});

const fail = (status: number, code: string, message: string, field?: string): never => {
  throw new ApiError(code, message, field, status);
};
const notFound = (what: string) => fail(404, 'NOT_FOUND', `${what} not found`);
const forbidden = () => fail(403, 'FORBIDDEN', 'You do not have access to this');

function parse<T extends ZodTypeAny>(schema: T, input: unknown): z.infer<T> {
  const r = schema.safeParse(input);
  if (r.success) return r.data;
  const issue = r.error.issues[0];
  return fail(
    400,
    'VALIDATION',
    issue?.message ?? 'Invalid input',
    issue?.path.join('.') || undefined,
  );
}

export function createMemoryApi(): { api: Api; demo: DemoControls } {
  let offset = 0;
  let failingWhatsApp = false;
  let sessionUserId: string | null = null;
  const now = () => new Date(Date.now() + offset);

  const orgs: Org[] = [];
  const users: User[] = [];
  const events: Ev[] = [];
  const bookings: Bk[] = [];
  const tickets: Tk[] = [];
  const messages: Msg[] = [];
  const waLinks = new Map<string, { since: number; connected: boolean }>();
  const waKey = (u: User) => u.organiserId ?? 'platform';
  const waStatus = (u: User): WhatsAppStatusDto => {
    const link = waLinks.get(waKey(u));
    if (link && !link.connected && Date.now() - link.since > 4000) link.connected = true;
    const state = !link ? 'DISCONNECTED' : link.connected ? 'CONNECTED' : 'QR';
    return {
      supported: true,
      scope: u.organiserId ? 'ORGANISER' : 'PLATFORM',
      state,
      qr: state === 'QR' ? `DEMO-QR-${waKey(u)}-${link?.since ?? 0}` : null,
      phone: state === 'CONNECTED' ? '919999999999' : null,
      error: null,
      fallbackConnected: false,
      onHold: [],
    };
  };
  const scans: Scan[] = [];
  const payments: Pay[] = [];
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((l) => l());

  // ---------- seed (mirrors apps/api/src/db/seed.ts) ----------
  const org: Org = {
    id: uid(),
    name: 'Demo Organiser',
    phone: '9000000001',
    email: 'organiser@example.com',
    commissionBps: 1000,
    active: true,
    createdAt: now(),
  };
  orgs.push(org);
  users.push(
    {
      id: uid(),
      name: 'Platform Owner',
      phone: '7498605559',
      email: 'owner@example.com',
      password: DEMO_PASSWORD,
      role: 'OWNER',
      organiserId: null,
      active: true,
    },
    {
      id: uid(),
      name: 'Demo Organiser',
      phone: org.phone,
      email: org.email,
      password: DEMO_PASSWORD,
      role: 'ORGANISER',
      organiserId: org.id,
      active: true,
    },
    {
      id: uid(),
      name: 'Gate Staff',
      phone: '9000000002',
      email: null,
      password: DEMO_PASSWORD,
      role: 'GATE_STAFF',
      organiserId: org.id,
      active: true,
    },
  );
  /** Demo images are object URLs held in memory. */
  const media = new Map<string, string>();
  const makeEvent = (
    fields: Partial<Ev> & Pick<Ev, 'title' | 'venue' | 'category'>,
    tiers: { name: string; rupees: number; capacity?: number }[],
    layout?: (ids: string[]) => SeatLayout,
    inDays = 7,
    hour = 19,
  ): Ev => {
    const ts: Tier[] = tiers.map((t, i) => ({
      id: uid(),
      name: t.name,
      pricePaise: t.rupees * 100,
      color: TIER_COLORS[i % TIER_COLORS.length]!,
      capacity: layout ? null : (t.capacity ?? 0),
    }));
    const seatLayout = layout ? layout(ts.map((t) => t.id)) : null;
    const start = new Date(Date.now() + inDays * DAY);
    start.setUTCHours(0, hour * 60 + (hour === 18 ? 30 : 0) - 330, 0, 0);
    const e: Ev = {
      id: uid(),
      organiserId: org.id,
      description: '',
      startsAt: start,
      endsAt: new Date(start.getTime() + (fields.durationMinutes ?? 180) * 60_000),
      pricePaise: Math.min(...ts.map((t) => t.pricePaise)),
      capacity: seatLayout
        ? sellableSeats(seatLayout).size
        : ts.reduce((n, t) => n + (t.capacity ?? 0), 0),
      status: 'PUBLISHED',
      commissionBps: org.commissionBps,
      language: '',
      city: 'Pune',
      durationMinutes: 180,
      ageLimit: '5+',
      posterId: null,
      bannerId: null,
      featured: false,
      seatingMode: seatLayout ? 'SEATED' : 'GENERAL',
      seatLayout,
      tiers: ts,
      cancelRequestedAt: null,
      charge: { mode: 'NONE', value: 0 },
      ...fields,
    };
    events.push(e);
    return e;
  };
  makeEvent(
    {
      title: 'Lokdhara — A Night of Marathi Folk',
      description:
        'Powada, lavani, gondhal and bharud on one stage: forty artists carry Maharashtra’s folk traditions from village squares into the auditorium.',
      venue: 'Balgandharva Rangmandir, Shivajinagar',
      category: 'Music',
      language: 'Marathi',
      featured: true,
    },
    [
      { name: 'Platinum', rupees: 1500 },
      { name: 'Gold', rupees: 1000 },
      { name: 'Silver', rupees: 600 },
      { name: 'Balcony', rupees: 400 },
    ],
    auditoriumLayout,
    9,
    18,
  );
  const live = makeEvent(
    {
      title: 'Navratri Garba Night',
      description: 'Live dhol, food stalls and a full night of garba.',
      venue: 'Shaniwar Wada Grounds',
      category: 'Festival',
      language: 'Gujarati, Hindi',
      durationMinutes: 300,
      ageLimit: 'All ages',
      featured: true,
    },
    [
      { name: 'Early Bird', rupees: 399, capacity: 100 },
      { name: 'Regular', rupees: 599, capacity: 300 },
      { name: 'VIP Lounge', rupees: 1499, capacity: 40 },
    ],
  );
  makeEvent(
    {
      title: 'Stand-up Saturday: Pune Edition',
      description: 'Five of Pune’s sharpest comics, ninety minutes, zero filter.',
      venue: 'The Box, Erandwane',
      category: 'Comedy',
      language: 'Hindi, English',
      durationMinutes: 90,
      ageLimit: '16+',
    },
    [{ name: 'Entry', rupees: 349, capacity: 120 }],
    undefined,
    5,
    20,
  );
  makeEvent(
    {
      title: 'Open Mic Evening (draft)',
      venue: 'Cafe Roots',
      category: 'Comedy',
      status: 'DRAFT',
    },
    [{ name: 'Free entry', rupees: 0, capacity: 50 }],
    undefined,
    14,
  );
  {
    const tier = live.tiers[1]!;
    const amount = tier.pricePaise * 2;
    const split = splitCommission(amount, live.commissionBps);
    const id = uid();
    bookings.push({
      id,
      eventId: live.id,
      customerName: 'Asha Patil',
      customerPhone: '9876543210',
      source: 'ONLINE',
      quantity: 2,
      attendeeNames: ['Asha Patil', 'Rohan Patil'],
      amountPaise: amount,
      chargePaise: 0,
      status: 'PAID',
      holdExpiresAt: null,
      accessToken: token(),
      platformFeePaise: split.platformFeePaise,
      organiserSharePaise: split.organiserSharePaise,
      needsRefund: false,
      paidAt: now(),
      createdAt: now(),
      whatsappConsent: true,
      lines: [0, 1].map(() => ({
        tierId: tier.id,
        tierName: tier.name,
        seatKey: null,
        seatLabel: null,
        pricePaise: tier.pricePaise,
      })),
    });
    for (const name of ['Asha Patil', 'Rohan Patil'])
      tickets.push({
        id: uid(),
        bookingId: id,
        eventId: live.id,
        code: generateTicketCode(randomInt),
        attendeeName: name,
        state: 'ISSUED',
        tierName: tier.name,
        seatLabel: null,
      });
  }

  // A finished show with sales and scans, so payouts and gate reports have something to show.
  {
    const past = makeEvent(
      {
        title: 'Natyasangeet Evening',
        description: 'Songs from the golden age of Marathi musical theatre.',
        venue: 'Bharat Natya Mandir',
        category: 'Theatre',
        language: 'Marathi',
        charge: { mode: 'FIXED', value: 3000 },
      },
      [{ name: 'Entry', rupees: 500, capacity: 200 }],
      undefined,
      -2,
    );
    const tier = past.tiers[0]!;
    const guard = users.find((u) => u.role === 'GATE_STAFF')!;
    ['Meera Joshi', 'Sahil Kale', 'Anita Desai', 'Vikram Pawar'].forEach((customerName, i) => {
      const id = uid();
      const at = new Date(past.startsAt.getTime() - (9 - i) * 86_400_000);
      const amount = tier.pricePaise * 2;
      const split = splitCommission(amount, past.commissionBps);
      bookings.push({
        id,
        eventId: past.id,
        customerName,
        customerPhone: `98765400${10 + i}`,
        source: 'ONLINE',
        quantity: 2,
        attendeeNames: [],
        amountPaise: amount + 6000,
        chargePaise: 6000,
        status: 'PAID',
        holdExpiresAt: null,
        accessToken: token(),
        platformFeePaise: split.platformFeePaise,
        organiserSharePaise: split.organiserSharePaise + 6000,
        needsRefund: false,
        paidAt: at,
        createdAt: at,
        whatsappConsent: false,
        lines: [0, 1].map(() => ({
          tierId: tier.id,
          tierName: tier.name,
          seatKey: null,
          seatLabel: null,
          pricePaise: tier.pricePaise,
        })),
      });
      for (const attendeeName of [customerName, `${customerName} +1`]) {
        const code = generateTicketCode(randomInt);
        const ticketId = uid();
        tickets.push({
          id: ticketId,
          bookingId: id,
          eventId: past.id,
          code,
          attendeeName,
          state: 'EXITED',
          tierName: tier.name,
          seatLabel: null,
        });
        scans.push({
          id: uid(),
          eventId: past.id,
          ticketId,
          code,
          mode: 'ENTRY',
          ok: true,
          reason: null,
          userId: guard.id,
          createdAt: new Date(past.startsAt.getTime() - (20 - i * 3) * 60_000),
        });
      }
    });
  }

  // ---------- helpers ----------
  const sleep = () => new Promise((r) => setTimeout(r, SLOW));
  async function call<T>(fn: () => T): Promise<T> {
    await sleep();
    drainOutbox();
    return fn();
  }

  const byId = <T extends { id: string }>(list: T[], id: string, what: string): T =>
    list.find((x) => x.id === id) ?? notFound(what);
  const currentUser = (): User => {
    const user = users.find((u) => u.id === sessionUserId);
    const orgActive = !user?.organiserId || orgs.find((o) => o.id === user.organiserId)?.active;
    if (!user || !user.active || !orgActive) return fail(401, 'UNAUTHENTICATED', 'Please sign in');
    return user;
  };
  const requireRole = (...roles: Role[]): User => {
    const user = currentUser();
    return roles.includes(user.role) ? user : forbidden();
  };
  /** null = all organisers (owner). */
  const scopeOf = (u: User): string | null =>
    u.role === 'OWNER' ? null : (u.organiserId ?? forbidden());
  const gateScope = (u: User): string | null => (u.role === 'OWNER' ? null : u.organiserId);

  const counts = (e: Ev) => {
    const t = now();
    const mine = bookings.filter((b) => b.eventId === e.id);
    return {
      sold: mine.filter((b) => b.status === 'PAID').reduce((n, b) => n + b.quantity, 0),
      held: mine
        .filter((b) => b.status === 'PENDING' && b.holdExpiresAt !== null && b.holdExpiresAt > t)
        .reduce((n, b) => n + b.quantity, 0),
      inside: tickets.filter((k) => k.eventId === e.id && k.state === 'INSIDE').length,
    };
  };
  const orgOf = (e: Ev) => byId(orgs, e.organiserId, 'Organiser');

  /** Live bookings (paid, or holding) of an event, optionally ignoring one. */
  const liveBookings = (e: Ev, except?: string) => {
    const t = now();
    return bookings.filter(
      (b) =>
        b.eventId === e.id &&
        b.id !== except &&
        (b.status === 'PAID' ||
          (b.status === 'PENDING' && b.holdExpiresAt !== null && b.holdExpiresAt > t)),
    );
  };
  const takenSeats = (e: Ev, except?: string) => {
    const sold: string[] = [];
    const held: string[] = [];
    for (const b of liveBookings(e, except))
      for (const l of b.lines) if (l.seatKey) (b.status === 'PAID' ? sold : held).push(l.seatKey);
    return { sold, held };
  };
  const tierDtos = (e: Ev): TierDto[] => {
    const seats = new Map<string, number>();
    if (e.seatingMode === 'SEATED' && e.seatLayout)
      for (const seat of sellableSeats(e.seatLayout).values())
        seats.set(seat.tierId, (seats.get(seat.tierId) ?? 0) + 1);
    const live = liveBookings(e);
    return e.tiers.map((t) => {
      const count = (paid: boolean) =>
        live
          .filter((b) => (b.status === 'PAID') === paid)
          .reduce((n, b) => n + b.lines.filter((l) => l.tierId === t.id).length, 0);
      const capacity = e.seatingMode === 'SEATED' ? (seats.get(t.id) ?? 0) : (t.capacity ?? 0);
      const sold = count(true);
      const held = count(false);
      return {
        id: t.id,
        name: t.name,
        pricePaise: t.pricePaise,
        color: t.color,
        capacity,
        sold,
        held,
        remaining: seatsRemaining(capacity, sold, held),
      };
    });
  };
  const details = (e: Ev) => ({
    category: e.category,
    language: e.language,
    city: e.city,
    durationMinutes: e.durationMinutes,
    ageLimit: e.ageLimit,
    posterId: e.posterId,
    bannerId: e.bannerId,
    posterUrl: e.posterId ? (media.get(e.posterId) ?? null) : null,
    bannerUrl: e.bannerId ? (media.get(e.bannerId) ?? null) : null,
    featured: e.featured,
    seatingMode: e.seatingMode,
    charge: e.charge,
  });

  const salesOf = (list: Bk[]): EventSalesDto => {
    const paid = list.filter((b) => b.status === 'PAID');
    return {
      paidBookings: paid.length,
      grossPaise: paid.reduce((n, b) => n + b.amountPaise, 0),
      cashPaise: paid.filter((b) => b.source === 'CASH').reduce((n, b) => n + b.amountPaise, 0),
      platformFeePaise: paid.reduce((n, b) => n + b.platformFeePaise, 0),
      organiserSharePaise: paid.reduce((n, b) => n + b.organiserSharePaise, 0),
      chargesPaise: paid.reduce((n, b) => n + b.chargePaise, 0),
    };
  };
  const publicTier = ({ id, name, pricePaise, color, remaining }: TierDto): PublicTierDto => ({
    id,
    name,
    pricePaise,
    color,
    remaining,
  });
  const eventDto = (e: Ev): EventDto => {
    const c = counts(e);
    return {
      ...details(e),
      tiers: tierDtos(e),
      seatLayout: e.seatLayout,
      id: e.id,
      organiserId: e.organiserId,
      organiserName: orgOf(e).name,
      title: e.title,
      description: e.description,
      venue: e.venue,
      startsAt: e.startsAt.toISOString(),
      endsAt: e.endsAt?.toISOString() ?? null,
      pricePaise: e.pricePaise,
      capacity: e.capacity,
      status: e.status,
      commissionBps: e.commissionBps,
      ...c,
      remaining: seatsRemaining(e.capacity, c.sold, c.held),
      sales: salesOf(bookings.filter((b) => b.eventId === e.id)),
      cancelRequestedAt: e.cancelRequestedAt?.toISOString() ?? null,
    };
  };
  const publicEventDto = (e: Ev): PublicEventDto => {
    const tiers = tierDtos(e);
    return {
      ...details(e),
      tiers: tiers.map(publicTier),
      id: e.id,
      title: e.title,
      description: e.description,
      venue: e.venue,
      startsAt: e.startsAt.toISOString(),
      endsAt: e.endsAt?.toISOString() ?? null,
      pricePaise: e.pricePaise,
      remaining: tiers.reduce((n, t) => n + t.remaining, 0),
      maxPerBooking: MAX_TICKETS_PER_BOOKING,
      organiserName: orgOf(e).name,
      open: orgOf(e).active && isEventOpen(e.status, e.startsAt, e.endsAt, now()),
    };
  };
  const paymentDto = (bookingId: string): BookingPaymentDto | null => {
    const p = payments.find((x) => x.bookingId === bookingId);
    return p
      ? {
          status: p.status,
          method: p.captured ? 'upi' : null,
          failureReason: p.failureReason,
          failedAttempts: p.failedAttempts,
          refundStatus: p.refundStatus,
          refundedAt: p.refundedAt?.toISOString() ?? null,
        }
      : null;
  };
  const bookingDto = (b: Bk): BookingDto => ({
    ...customerBookingDto(b),
    accessToken: b.accessToken,
    platformFeePaise: b.platformFeePaise,
    organiserSharePaise: b.organiserSharePaise,
  });
  const customerBookingDto = (b: Bk): CustomerBookingDto => ({
    id: b.id,
    eventId: b.eventId,
    eventTitle: byId(events, b.eventId, 'Event').title,
    customerName: b.customerName,
    customerPhone: b.customerPhone,
    quantity: b.quantity,
    amountPaise: b.amountPaise,
    chargePaise: b.chargePaise,
    source: b.source,
    status: b.status,
    needsRefund: b.needsRefund,
    payment: paymentDto(b.id),
    holdExpiresAt: b.holdExpiresAt?.toISOString() ?? null,
    paidAt: b.paidAt?.toISOString() ?? null,
    createdAt: b.createdAt.toISOString(),
    items: b.lines.map((l) => ({
      tierName: l.tierName,
      seatLabel: l.seatLabel,
      pricePaise: l.pricePaise,
    })),
    tickets: tickets.filter((t) => t.bookingId === b.id).map(ticketDto),
  });
  const ticketDto = (t: Tk) => ({
    id: t.id,
    code: t.code,
    attendeeName: t.attendeeName,
    state: t.state,
    tierName: t.tierName,
    seatLabel: t.seatLabel,
  });
  const userDto = (u: User): UserDto => ({
    id: u.id,
    name: u.name,
    role: u.role,
    phone: u.phone,
    email: u.email,
    organiserId: u.organiserId,
    organiserName: orgs.find((o) => o.id === u.organiserId)?.name ?? null,
    active: u.active,
    commissionBps:
      u.role === 'ORGANISER'
        ? (orgs.find((o) => o.id === u.organiserId)?.commissionBps ?? null)
        : null,
  });
  const orgDto = (o: Org): OrganiserDto => ({
    id: o.id,
    name: o.name,
    phone: o.phone,
    email: o.email,
    commissionBps: o.commissionBps,
    active: o.active,
    eventCount: events.filter((e) => e.organiserId === o.id).length,
    createdAt: o.createdAt.toISOString(),
  });
  const msgDto = (m: Msg): MessageDto => ({
    id: m.id,
    bookingId: m.bookingId,
    toPhone: m.toPhone,
    body: m.body,
    status: m.status,
    attempts: m.attempts,
    lastError: m.lastError,
    createdAt: m.createdAt.toISOString(),
    sentAt: m.sentAt?.toISOString() ?? null,
  });

  const manageableEvent = (u: User, id: string): Ev => {
    const e = events.find((x) => x.id === id);
    const scope = scopeOf(u);
    return !e || (scope && e.organiserId !== scope) ? notFound('Event') : e;
  };
  const ownBookingIds = (u: User) => {
    const scope = scopeOf(u);
    return bookings.filter((b) => !scope || byId(events, b.eventId, 'Event').organiserId === scope);
  };

  const chargesOn = (e: Ev, lines: Line[]) =>
    lines.reduce((n, l) => n + chargeOn(l.pricePaise, e.charge), 0);

  // ---------- fulfilment (mirrors fulfilment.service.ts) ----------
  function fulfil(e: Ev, b: Bk) {
    const split = splitCommission(b.amountPaise - b.chargePaise, e.commissionBps);
    Object.assign(b, {
      status: 'PAID',
      paidAt: now(),
      holdExpiresAt: null,
      platformFeePaise: split.platformFeePaise,
      organiserSharePaise: split.organiserSharePaise + b.chargePaise,
    });
    b.lines.forEach((line, i) => {
      const name =
        b.attendeeNames[i]?.trim() || (i === 0 ? b.customerName : `${b.customerName} +${i}`);
      tickets.push({
        id: uid(),
        bookingId: b.id,
        eventId: e.id,
        code: generateTicketCode(randomInt),
        attendeeName: name,
        state: 'ISSUED',
        tierName: line.tierName,
        seatLabel: line.seatLabel,
      });
    });
    if (b.customerPhone && !messages.some((m) => m.bookingId === b.id)) {
      messages.push({
        id: uid(),
        bookingId: b.id,
        toPhone: `91${b.customerPhone}`,
        status:
          b.whatsappConsent && (b.amountPaise > 0 || b.source === 'CASH') ? 'QUEUED' : 'AWAITING',
        attempts: 0,
        nextAttemptAt: now(),
        lastError: null,
        createdAt: now(),
        sentAt: null,
        requestCode: generateTicketCode(randomInt),
        resends: 0,
        lastResendAt: null,
        body: renderTemplate(MESSAGE_TEMPLATES.BOOKING_CONFIRMED, {
          name: b.customerName,
          event: e.title,
          items: describeLines(b.lines),
          amount: b.amountPaise === 0 ? 'Free' : formatINR(b.amountPaise),
          link: `${WEB_URL}/b/${b.id}?t=${b.accessToken}`,
        }),
      });
      setTimeout(() => {
        drainOutbox();
        changed();
      }, 1500);
    }
  }

  function describeLines(lines: Line[]) {
    const groups = new Map<string, Line[]>();
    for (const l of lines) groups.set(l.tierName, [...(groups.get(l.tierName) ?? []), l]);
    return [...groups.entries()]
      .map(([tier, ls]) => {
        const seats = ls.map((l) => l.seatLabel).filter(Boolean);
        return `${tier} × ${ls.length}${seats.length ? ` (${seats.join(', ')})` : ''}`;
      })
      .join(', ');
  }

  /** Can a booking whose hold lapsed still get exactly what it picked? (mirrors inventory.ts) */
  function canStillHonour(e: Ev, b: Bk) {
    if (b.lines.some((l) => l.seatKey)) {
      if (!e.seatLayout) return false;
      const sellable = sellableSeats(e.seatLayout);
      const taken = takenSeats(e, b.id);
      const busy = new Set([...taken.sold, ...taken.held]);
      return b.lines.every((l) => l.seatKey && sellable.has(l.seatKey) && !busy.has(l.seatKey));
    }
    const tiers = tierDtos(e);
    return b.lines.every((l) => {
      const t = tiers.find((x) => x.id === l.tierId);
      return t !== undefined && t.remaining >= b.lines.filter((x) => x.tierId === l.tierId).length;
    });
  }

  /** Mirrors reserveLines() in apps/api/src/modules/bookings/inventory.ts. */
  function reserve(e: Ev, i: TicketChoice): Line[] {
    if (e.seatingMode === 'SEATED') {
      if (!i.seats) return fail(400, 'VALIDATION', 'Pick your seats on the map', 'seats');
      const sellable = sellableSeats(e.seatLayout!);
      const multiple = e.seatLayout!.sections.length > 1;
      const taken = takenSeats(e);
      const busy = new Set([...taken.sold, ...taken.held]);
      return i.seats.map((key) => {
        const seat = sellable.get(key);
        const tier = seat ? e.tiers.find((t) => t.id === seat.tierId) : undefined;
        if (!seat || !tier)
          return fail(400, 'VALIDATION', 'One of the seats is not available', 'seats');
        const label = multiple ? `${seat.sectionName} · ${seatLabel(seat)}` : seatLabel(seat);
        if (busy.has(key))
          return fail(
            409,
            'SEAT_TAKEN',
            `Seat ${label} was just taken. Please pick another`,
            'seats',
          );
        return {
          tierId: tier.id,
          tierName: tier.name,
          seatKey: key,
          seatLabel: label,
          pricePaise: tier.pricePaise,
        };
      });
    }
    let items = i.items;
    if (!items) {
      if (e.tiers.length !== 1) return fail(400, 'VALIDATION', 'Choose a ticket type', 'items');
      items = [{ tierId: e.tiers[0]!.id, quantity: requestedCount(i) }];
    }
    const tiers = tierDtos(e);
    return items.flatMap((item) => {
      const t = tiers.find((x) => x.id === item.tierId);
      if (!t) return fail(400, 'VALIDATION', 'That ticket type is no longer available', 'items');
      if (item.quantity > t.remaining) {
        const what = tiers.length > 1 ? `${t.name}: ` : '';
        return fail(
          409,
          'SOLD_OUT',
          t.remaining === 0 ? `${what}Sold out` : `${what}Only ${t.remaining} ticket(s) left`,
          'quantity',
        );
      }
      return Array.from({ length: item.quantity }, () => ({
        tierId: t.id,
        tierName: t.name,
        seatKey: null,
        seatLabel: null,
        pricePaise: t.pricePaise,
      }));
    });
  }

  function settle(orderId: string) {
    const pay = payments.find((p) => p.orderId === orderId) ?? notFound('Payment');
    if (pay.captured) return;
    pay.captured = true;
    pay.status = 'CAPTURED';
    pay.failureReason = null;
    const b = byId(bookings, pay.bookingId, 'Booking');
    const e = byId(events, b.eventId, 'Event');
    if (b.status === 'PAID') return;
    const holdLive = b.status === 'PENDING' && b.holdExpiresAt !== null && b.holdExpiresAt > now();
    if (!holdLive) {
      const canHonour =
        b.status !== 'CANCELLED' && e.status === 'PUBLISHED' && canStillHonour(e, b);
      if (!canHonour) {
        // Demo: the automatic refund completes at once.
        b.needsRefund = true;
        if (b.status === 'PENDING') b.status = 'EXPIRED';
        pay.status = 'REFUNDED';
        pay.refundStatus = 'PROCESSED';
        pay.refundedAt = now();
        return;
      }
    }
    fulfil(e, b);
  }

  /** Stands in for the background outbox worker. */
  function drainOutbox() {
    const t = now();
    for (const m of messages) {
      if (m.status !== 'QUEUED' || m.nextAttemptAt > t) continue;
      if (failingWhatsApp) {
        m.attempts += 1;
        m.lastError = 'WhatsApp gateway unreachable (simulated)';
        m.status = m.attempts >= MAX_ATTEMPTS ? 'FAILED' : 'QUEUED';
        m.nextAttemptAt = new Date(t.getTime() + 2 ** m.attempts * 60_000);
      } else {
        m.status = 'SENT';
        m.sentAt = t;
        m.lastError = null;
      }
    }
    for (const b of bookings)
      if (b.status === 'PENDING' && b.holdExpiresAt && b.holdExpiresAt <= t) b.status = 'EXPIRED';
  }

  /** Mirrors ticketDelivery(): the request link appears once a number is linked (WhatsApp page). */
  function delivery(e: Ev, b: Bk): TicketDeliveryDto {
    const m = b.status === 'PAID' ? messages.find((x) => x.bookingId === b.id) : undefined;
    if (!m) return { state: 'NONE', link: null };
    if (m.status === 'SENT') return { state: 'SENT', link: null };
    if (m.status === 'QUEUED' || m.status === 'SENDING') return { state: 'SENDING', link: null };
    const linked = waLinks.get(e.organiserId)?.connected || waLinks.get('platform')?.connected;
    return linked
      ? { state: 'TAP', link: ticketRequestLink('919999999999', m.requestCode) }
      : { state: 'NONE', link: null };
  }

  // ---------- lists, history and settlements ----------
  function paged<T>(all: T[], page = 1) {
    const start = (page - 1) * PAGE_SIZE;
    return {
      rows: all.slice(start, start + PAGE_SIZE),
      total: all.length,
      page,
      pageSize: PAGE_SIZE,
    };
  }
  const history: (EventChangeDto & { eventId: string })[] = [];
  const note = (e: Ev, u: User, action: string, changes: EventChangeDto['changes'] = []) =>
    history.push({
      id: uid(),
      eventId: e.id,
      actorName: u.name,
      action,
      changes,
      createdAt: now().toISOString(),
    });
  const WATCHED: [string, (e: Ev) => string][] = [
    ['Name', (e) => e.title],
    ['Venue', (e) => e.venue],
    ['City', (e) => e.city],
    ['Starts', (e) => when.format(e.startsAt)],
    ['Ends', (e) => (e.endsAt ? when.format(e.endsAt) : '')],
    ['Price from', (e) => `₹${e.pricePaise / 100}`],
    ['Capacity', (e) => String(e.capacity)],
    ['Platform charges', (e) => (e.charge.mode === 'NONE' ? '' : `${e.charge.value / 100}`)],
  ];
  function assertNotOver(u: User, e: Ev, sold: number) {
    if (u.role !== 'OWNER' && sold > 0 && isEventOver(e.startsAt, e.endsAt, now()))
      fail(403, 'FORBIDDEN', 'This event is over, so it can no longer be changed');
  }
  const payouts: (PayoutDto & { organiserId: string })[] = [];
  const requests: (PayoutRequestDto & { organiserId: string; payoutId?: string })[] = [];
  let rates: PayoutRates = { sameDayBps: 200, nextDayBps: 100 };
  const staffCodes = new Map<string, { code: string; until: number }>();
  const openRequest = (eventId: string) =>
    requests.find((r) => r.eventId === eventId && r.status === 'PENDING') ?? null;
  const personDto = (u: User): PersonDto => {
    const mine = scans.filter((x) => x.userId === u.id);
    return {
      ...userDto(u),
      ...gateStats(mine),
      lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
    };
  };
  const gateStats = (list: Scan[]) => ({
    entries: list.filter((x) => x.ok && x.mode === 'ENTRY').length,
    exits: list.filter((x) => x.ok && x.mode === 'EXIT').length,
    rejected: list.filter((x) => !x.ok).length,
    lastScanAt: list.at(-1)?.createdAt.toISOString() ?? null,
  });
  const scanDto = (x: Scan): ScanLogDto => ({
    id: x.id,
    code: x.code,
    mode: x.mode,
    ok: x.ok,
    reason: x.reason,
    attendeeName: tickets.find((t) => t.id === x.ticketId)?.attendeeName ?? null,
    scannedBy: users.find((u) => u.id === x.userId)?.name ?? '',
    createdAt: x.createdAt.toISOString(),
  });
  function balancesFor(scope: string | null): EventBalanceDto[] {
    return events.flatMap((e) => {
      if (scope && e.organiserId !== scope) return [];
      const paid = bookings.filter(
        (b) => b.eventId === e.id && b.status === 'PAID' && b.amountPaise > 0 && !b.needsRefund,
      );
      const made = payouts.filter((p) => p.eventId === e.id && !p.voidedAt);
      if (!paid.length && !made.length) return [];
      const onlineSharePaise = paid
        .filter((b) => b.source === 'ONLINE')
        .reduce((n, b) => n + b.organiserSharePaise, 0);
      const cashCommissionPaise = paid
        .filter((b) => b.source === 'CASH')
        .reduce((n, b) => n + b.platformFeePaise, 0);
      const settledPaise = made.reduce(
        (n, p) => n + (p.direction === 'TO_ORGANISER' ? p.amountPaise : -p.amountPaise),
        0,
      );
      return [
        {
          eventId: e.id,
          eventTitle: e.title,
          organiserId: e.organiserId,
          organiserName: orgOf(e).name,
          startsAt: e.startsAt.toISOString(),
          onlineSharePaise,
          cashCommissionPaise,
          settledPaise,
          duePaise: onlineSharePaise - cashCommissionPaise - settledPaise,
          over: isEventOver(e.startsAt, e.endsAt, now()),
          request: openRequest(e.id),
        },
      ];
    });
  }

  function publicBooking(id: string, t: string) {
    const b = bookings.find((x) => x.id === id);
    if (!b || b.accessToken !== t) return notFound('Booking');
    const e = byId(events, b.eventId, 'Event');
    return {
      booking: customerBookingDto(b),
      event: publicEventDto(e),
      whatsapp: delivery(e, b),
      emailsLeft: 0,
    };
  }

  const api: Api = {
    auth: {
      login: (input) =>
        call(() => {
          const { login, password } = parse(loginSchema, input);
          const phone = phoneSchema.safeParse(login);
          const user = users.find((u) =>
            login.includes('@')
              ? u.email?.toLowerCase() === login.trim().toLowerCase()
              : phone.success && u.phone === phone.data,
          );
          if (!user || user.password !== password)
            return fail(401, 'UNAUTHENTICATED', 'Wrong login or password');
          if (
            !user.active ||
            (user.organiserId && !orgs.find((o) => o.id === user.organiserId)?.active)
          )
            return forbidden();
          sessionUserId = user.id;
          user.lastLoginAt = now();
          return userDto(user);
        }),
      logout: () =>
        call(() => {
          sessionUserId = null;
        }),
      changePassword: (currentPassword, newPassword) =>
        call(() => {
          const u = currentUser();
          const i = parse(changePasswordSchema, { currentPassword, newPassword });
          if (u.password !== i.currentPassword)
            return fail(400, 'VALIDATION', 'Current password is wrong', 'currentPassword');
          u.password = i.newPassword;
        }),
      forgot: () => call(() => fail(503, 'UPSTREAM', 'Email is not available in the demo')),
      reset: () => call(() => fail(503, 'UPSTREAM', 'Email is not available in the demo')),
      staffReset: (input) =>
        call(() => {
          const i = parse(staffResetSchema, input);
          const u = users.find((x) => x.phone === i.phone && x.role === 'GATE_STAFF' && x.active);
          const saved = u && staffCodes.get(u.id);
          if (!u || !saved || saved.code !== i.code || saved.until < Date.now())
            return fail(
              400,
              'VALIDATION',
              'Wrong or expired code. Ask your organiser for a new one',
              'code',
            );
          staffCodes.delete(u.id);
          u.password = i.newPassword;
        }),
      me: () =>
        call(() => {
          try {
            return userDto(currentUser());
          } catch {
            return null;
          }
        }),
    },

    dashboard: {
      get: () =>
        call((): DashboardDto => {
          const u = requireRole('OWNER', 'ORGANISER');
          const scope = scopeOf(u);
          const paid = ownBookingIds(u).filter((b) => b.status === 'PAID');
          const mine = events.filter((e) => !scope || e.organiserId === scope);
          const t = now();
          return {
            scope: scope ? 'organiser' : 'platform',
            grossPaise: paid.reduce((n, b) => n + b.amountPaise, 0),
            cashPaise: salesOf(paid).cashPaise,
            platformFeePaise: paid.reduce((n, b) => n + b.platformFeePaise, 0),
            organiserSharePaise: paid.reduce((n, b) => n + b.organiserSharePaise, 0),
            paidBookings: paid.length,
            ticketsSold: paid.reduce((n, b) => n + b.quantity, 0),
            liveEvents: mine.filter((e) => isEventOpen(e.status, e.startsAt, e.endsAt, t)).length,
            inside: tickets.filter(
              (k) => k.state === 'INSIDE' && mine.some((e) => e.id === k.eventId),
            ).length,
            organisers: scope ? null : orgs.length,
            pendingMessages: messages.filter(
              (m) =>
                m.status !== 'SENT' &&
                m.status !== 'AWAITING' &&
                ownBookingIds(u).some((b) => b.id === m.bookingId),
            ).length,
            whatsappOnHold: 0,
            cancelRequests: mine.filter((e) => e.cancelRequestedAt && e.status !== 'CANCELLED')
              .length,
            payoutRequests: requests.filter(
              (q) => q.status === 'PENDING' && (!scope || q.organiserId === scope),
            ).length,
          };
        }),
    },

    organisers: {
      detail: (id) =>
        call(() => {
          requireRole('OWNER');
          const o = byId(orgs, id, 'Organiser');
          const own = new Set(events.filter((e) => e.organiserId === id).map((e) => e.id));
          const mine = bookings.filter((b) => own.has(b.eventId));
          return {
            organiser: orgDto(o),
            sales: salesOf(mine),
            ticketsSold: mine
              .filter((b) => b.status === 'PAID')
              .reduce((n, b) => n + b.quantity, 0),
            duePaise: balancesFor(id).reduce((n, b) => n + b.duePaise, 0),
            people: users.filter((x) => x.organiserId === id).map(personDto),
          };
        }),
      list: () =>
        call(() => {
          requireRole('OWNER');
          return [...orgs].reverse().map(orgDto);
        }),
      create: (input) =>
        call(() => {
          requireRole('OWNER');
          const i = parse(createOrganiserSchema, input);
          if (users.some((u) => u.phone === i.phone || u.email?.toLowerCase() === i.email))
            return fail(409, 'CONFLICT', 'A user with this phone or email already exists', 'phone');
          const o: Org = {
            id: uid(),
            name: i.name,
            phone: i.phone,
            email: i.email,
            commissionBps: i.commissionBps,
            active: true,
            createdAt: now(),
          };
          orgs.push(o);
          users.push({
            id: uid(),
            name: i.name,
            phone: i.phone,
            email: i.email,
            password: i.password,
            role: 'ORGANISER',
            organiserId: o.id,
            active: true,
          });
          return orgDto(o);
        }),
      update: (id, input) =>
        call(() => {
          requireRole('OWNER');
          const i = parse(updateOrganiserSchema, input);
          const o = byId(orgs, id, 'Organiser');
          if (i.commissionBps !== undefined) o.commissionBps = i.commissionBps; // existing events keep their snapshot
          if (i.active !== undefined) o.active = i.active;
          if (i.active === false) waLinks.delete(o.id);
          return orgDto(o);
        }),
    },

    events: {
      gate: (id) =>
        call(() => {
          manageableEvent(requireRole('OWNER', 'ORGANISER'), id);
          const all = scans.filter((x) => x.eventId === id);
          return {
            inside: tickets.filter((t) => t.eventId === id && t.state === 'INSIDE').length,
            arrived: new Set(all.filter((x) => x.ok && x.mode === 'ENTRY').map((x) => x.ticketId))
              .size,
            staff: users.flatMap((x) => {
              const mine = all.filter((q) => q.userId === x.id);
              return mine.length
                ? [{ id: x.id, name: x.name, active: x.active, ...gateStats(mine) }]
                : [];
            }),
          };
        }),
      scans: (id, page, staffId) =>
        call(() => {
          manageableEvent(requireRole('OWNER', 'ORGANISER'), id);
          const all = scans
            .filter((x) => x.eventId === id && (!staffId || x.userId === staffId))
            .reverse();
          const { rows, ...info } = paged(all, page);
          return { scans: rows.map(scanDto), ...info };
        }),
      list: (page, organiserId) =>
        call(() => {
          const scope = scopeOf(requireRole('OWNER', 'ORGANISER')) ?? organiserId;
          const mine = events
            .filter((e) => !scope || e.organiserId === scope)
            .sort((a, b) => +b.startsAt - +a.startsAt);
          const { rows, ...info } = paged(mine, page);
          return { events: rows.map(eventDto), ...info };
        }),
      options: () =>
        call(() => {
          const scope = scopeOf(requireRole('OWNER', 'ORGANISER'));
          return events
            .filter((e) => !scope || e.organiserId === scope)
            .map((e) => ({ id: e.id, title: e.title, startsAt: e.startsAt.toISOString() }));
        }),
      history: (id) =>
        call(() => {
          requireRole('OWNER');
          return history.filter((h) => h.eventId === id).reverse();
        }),
      get: (id) => call(() => eventDto(manageableEvent(requireRole('OWNER', 'ORGANISER'), id))),
      create: (input) =>
        call(() => {
          const u = requireRole('ORGANISER');
          const i = parse(createEventSchema, input);
          const o = byId(orgs, u.organiserId ?? '', 'Organiser');
          const e: Ev = {
            id: uid(),
            organiserId: o.id,
            title: i.title,
            description: i.description,
            venue: i.venue,
            startsAt: new Date(i.startsAt),
            endsAt: i.endsAt ? new Date(i.endsAt) : null,
            pricePaise: i.pricePaise,
            capacity: i.capacity,
            status: 'DRAFT',
            commissionBps: o.commissionBps,
            category: i.category,
            language: i.language,
            city: i.city,
            durationMinutes: i.durationMinutes,
            ageLimit: i.ageLimit,
            posterId: i.posterId,
            bannerId: i.bannerId,
            featured: false,
            seatingMode: 'GENERAL',
            seatLayout: null,
            cancelRequestedAt: null,
            charge: i.charge,
            tiers: [
              {
                id: uid(),
                name: 'General',
                pricePaise: i.pricePaise,
                color: TIER_COLORS[0],
                capacity: i.capacity,
              },
            ],
          };
          events.push(e);
          note(e, u, 'CREATED');
          return eventDto(e);
        }),
      update: (id, input) =>
        call(() => {
          const u = requireRole('OWNER', 'ORGANISER');
          const i = parse(updateEventSchema, input);
          const e = manageableEvent(u, id);
          if (e.status === 'CANCELLED')
            return fail(409, 'CONFLICT', 'A cancelled event cannot be changed');
          const c = counts(e);
          assertNotOver(u, e, c.sold);
          if (u.role !== 'OWNER' && i.title !== undefined && i.title !== e.title && c.sold + c.held)
            return fail(
              409,
              'CONFLICT',
              'Tickets are already sold, so the event name cannot change',
              'title',
            );
          const before = { ...e };
          const startsAt = i.startsAt ? new Date(i.startsAt) : e.startsAt;
          const endsAt = i.endsAt !== undefined ? (i.endsAt ? new Date(i.endsAt) : null) : e.endsAt;
          if (endsAt && endsAt <= startsAt)
            return fail(409, 'CONFLICT', 'End must be after start', 'endsAt');
          if (i.capacity !== undefined && i.capacity < c.sold + c.held)
            return fail(
              409,
              'CONFLICT',
              `Capacity cannot be below the ${c.sold + c.held} seats already taken`,
              'capacity',
            );
          if (i.status === 'DRAFT' && c.sold > 0)
            return fail(
              409,
              'CONFLICT',
              'Tickets are already sold; cancel the event instead of unpublishing',
            );
          if (i.featured !== undefined && u.role !== 'OWNER')
            return fail(403, 'FORBIDDEN', 'Only the platform owner can feature events');
          if (i.status === 'CANCELLED' && u.role !== 'OWNER' && c.sold + c.held > 0)
            return fail(
              403,
              'FORBIDDEN',
              'Tickets are already sold. Ask the platform owner to cancel this event',
            );
          const single = e.seatingMode === 'GENERAL' && e.tiers.length === 1 ? e.tiers[0] : null;
          const changesPrice = i.pricePaise !== undefined && i.pricePaise !== e.pricePaise;
          const changesCapacity = i.capacity !== undefined && i.capacity !== e.capacity;
          if (!single && (changesPrice || changesCapacity))
            return fail(
              409,
              'CONFLICT',
              'This event has several ticket types or a seat map: change prices under Tickets & seating',
            );
          if (single) {
            if (i.pricePaise !== undefined) single.pricePaise = i.pricePaise;
            if (i.capacity !== undefined) single.capacity = i.capacity;
          }
          Object.assign(
            e,
            { startsAt, endsAt },
            Object.fromEntries(
              Object.entries(i).filter(
                ([k, v]) => v !== undefined && !['startsAt', 'endsAt'].includes(k),
              ),
            ),
          );
          if (i.status === 'CANCELLED') {
            e.cancelRequestedAt = null;
            for (const b of bookings.filter((x) => x.eventId === e.id)) {
              const pay = payments.find((p) => p.bookingId === b.id);
              if (b.status === 'PAID' && pay?.captured) {
                // Demo: the automatic refund completes at once.
                pay.status = 'REFUNDED';
                pay.refundStatus = 'PROCESSED';
                pay.refundedAt = now();
              }
              if (b.status === 'PAID') b.needsRefund = true;
              if (b.status === 'PAID' && b.source === 'CASH') b.status = 'CANCELLED';
              if (b.status === 'PENDING') {
                b.status = 'CANCELLED';
                b.holdExpiresAt = null;
              }
            }
            for (const t of tickets.filter((x) => x.eventId === e.id)) t.state = 'VOID';
          }
          const changes = WATCHED.flatMap(([field, read]) =>
            read(before) === read(e) ? [] : [{ field, from: read(before), to: read(e) }],
          );
          const action = { PUBLISHED: 'PUBLISHED', DRAFT: 'UNPUBLISHED', CANCELLED: 'CANCELLED' };
          if (e.status !== before.status) note(e, u, action[e.status], changes);
          else if (changes.length) note(e, u, 'EDITED', changes);
          return eventDto(e);
        }),
      requestCancel: (id, requested) =>
        call(() => {
          const u = requested ? requireRole('ORGANISER') : requireRole('OWNER', 'ORGANISER');
          const e = manageableEvent(u, id);
          if (e.status === 'CANCELLED')
            return fail(409, 'CONFLICT', 'This event is already cancelled');
          assertNotOver(u, e, counts(e).sold);
          e.cancelRequestedAt = requested ? now() : null;
          note(e, u, requested ? 'CANCEL_REQUESTED' : 'CANCEL_REQUEST_CLOSED');
          return eventDto(e);
        }),
      saveSeating: (id, input) =>
        call(() => {
          const u = requireRole('OWNER', 'ORGANISER');
          const i = parse(updateSeatingSchema, input);
          const e = manageableEvent(u, id);
          if (e.status === 'CANCELLED')
            return fail(409, 'CONFLICT', 'A cancelled event cannot be changed');
          assertNotOver(u, e, counts(e).sold);
          const used = tierDtos(e);
          const live = (tid: string) => {
            const t = used.find((x) => x.id === tid);
            return t ? t.sold + t.held : 0;
          };
          if (i.mode !== e.seatingMode && used.some((t) => t.sold + t.held > 0))
            return fail(
              409,
              'CONFLICT',
              'Tickets are already sold or being paid for, so the seating type cannot change',
            );
          for (const t of e.tiers)
            if (!i.tiers.some((x) => x.id === t.id) && live(t.id) > 0)
              return fail(
                409,
                'CONFLICT',
                `"${t.name}" tickets are already sold, so this ticket type must stay`,
              );
          let capacity = 0;
          if (i.mode === 'GENERAL') {
            for (const t of i.tiers) {
              if ((t.capacity ?? 0) < live(t.id))
                return fail(
                  409,
                  'CONFLICT',
                  `"${t.name}" already has ${live(t.id)} tickets taken; capacity cannot be lower`,
                );
              capacity += t.capacity ?? 0;
            }
          } else {
            const problems = layoutProblems(
              i.layout!,
              i.tiers.map((t) => t.id),
            );
            if (problems.length) return fail(400, 'VALIDATION', problems[0]!, 'layout');
            const sellable = sellableSeats(i.layout!);
            for (const b of liveBookings(e))
              for (const l of b.lines)
                if (l.seatKey && sellable.get(l.seatKey)?.tierId !== l.tierId)
                  return fail(
                    409,
                    'CONFLICT',
                    `Seat ${l.seatLabel} is already booked; keep it in the layout with the same ticket type`,
                  );
            capacity = sellable.size;
          }
          e.tiers = i.tiers.map((t) => ({
            id: t.id,
            name: t.name,
            pricePaise: t.pricePaise,
            color: t.color,
            capacity: i.mode === 'GENERAL' ? t.capacity : null,
          }));
          e.seatingMode = i.mode;
          e.seatLayout = i.mode === 'SEATED' ? i.layout : null;
          e.capacity = capacity;
          e.pricePaise = Math.min(...i.tiers.map((t) => t.pricePaise));
          note(e, u, 'TICKETS_CHANGED');
          return eventDto(e);
        }),
    },

    media: {
      upload: (file) =>
        call(() => {
          requireRole('OWNER', 'ORGANISER');
          const id = uid();
          const url = URL.createObjectURL(file);
          media.set(id, url);
          return { id, url };
        }),
    },

    bookings: {
      list: ({ eventId, search, page }) =>
        call(() => {
          const q = search?.trim().toLowerCase() ?? '';
          const digits = q.replace(/\D/g, '').slice(-10);
          const found = ownBookingIds(requireRole('OWNER', 'ORGANISER'))
            .filter((b) => !eventId || b.eventId === eventId)
            .filter(
              (b) =>
                !q ||
                b.customerName.toLowerCase().includes(q) ||
                (digits.length >= 3 && b.customerPhone?.includes(digits)) ||
                tickets.some((t) => t.bookingId === b.id && t.code.toLowerCase() === q),
            )
            .sort((a, b) => +b.createdAt - +a.createdAt);
          const { rows, ...info } = paged(found, page);
          return { bookings: rows.map(bookingDto), ...info };
        }),
      get: (id) =>
        call(() => {
          const b = ownBookingIds(requireRole('OWNER', 'ORGANISER')).find((x) => x.id === id);
          return b ? bookingDto(b) : notFound('Booking');
        }),
      sellForCash: (eventId, input) =>
        call(() => {
          const u = requireRole('ORGANISER');
          const i = parse(cashSaleSchema, input);
          const e = manageableEvent(u, eventId);
          if (!isEventOpen(e.status, e.startsAt, e.endsAt, now()))
            return fail(409, 'CONFLICT', 'Tickets can be sold only while the event is live');
          const lines = reserve(e, i);
          const charge = chargesOn(e, lines);
          const b: Bk = {
            id: uid(),
            eventId: e.id,
            customerName: i.customerName,
            customerPhone: i.customerPhone,
            source: 'CASH',
            quantity: lines.length,
            lines,
            attendeeNames: [],
            amountPaise: lines.reduce((n, l) => n + l.pricePaise, 0) + charge,
            chargePaise: charge,
            status: 'PAID',
            holdExpiresAt: null,
            accessToken: token(),
            platformFeePaise: 0,
            organiserSharePaise: 0,
            needsRefund: false,
            paidAt: now(),
            createdAt: now(),
            whatsappConsent: i.whatsappConsent,
          };
          bookings.push(b);
          fulfil(e, b);
          return bookingDto(b);
        }),
      cancelCash: (id) =>
        call(() => {
          const u = requireRole('ORGANISER');
          const b = ownBookingIds(u).find((x) => x.id === id) ?? notFound('Booking');
          const mine = tickets.filter((t) => t.bookingId === id);
          if (b.source !== 'CASH' || b.status !== 'PAID')
            return fail(409, 'CONFLICT', 'Only a valid cash sale can be cancelled here');
          if (mine.some((t) => t.state !== 'ISSUED'))
            return fail(409, 'CONFLICT', 'A ticket from this sale was already used at the gate');
          for (const t of mine) t.state = 'VOID';
          b.status = 'CANCELLED';
          note(byId(events, b.eventId, 'Event'), u, 'CASH_SALE_CANCELLED');
          return bookingDto(b);
        }),
      guestListUrl: () => '#',
    },

    payouts: {
      balances: (page) =>
        call(() => {
          const all = balancesFor(scopeOf(requireRole('OWNER', 'ORGANISER'))).sort(
            (a, b) => Number(b.duePaise !== 0) - Number(a.duePaise !== 0),
          );
          const { rows, ...info } = paged(all, page);
          return {
            balances: rows,
            toPayPaise: all.reduce((n, b) => n + Math.max(0, b.duePaise), 0),
            toReceivePaise: all.reduce((n, b) => n + Math.max(0, -b.duePaise), 0),
            ...info,
          };
        }),
      list: (page) =>
        call(() => {
          const scope = scopeOf(requireRole('OWNER', 'ORGANISER'));
          const mine = payouts.filter((p) => !scope || p.organiserId === scope).reverse();
          const { rows, ...info } = paged(mine, page);
          return { payouts: rows, ...info };
        }),
      create: (input) =>
        call(() => {
          const u = requireRole('OWNER');
          const i = parse(createPayoutSchema, input);
          const b = balancesFor(null).find((x) => x.eventId === i.eventId) ?? notFound('Event');
          if (openRequest(i.eventId))
            return fail(
              409,
              'CONFLICT',
              'The organiser has requested this payout. Pay or decline the request',
            );
          const open = Math.max(0, i.direction === 'TO_ORGANISER' ? b.duePaise : -b.duePaise);
          if (i.amountPaise > open)
            return fail(
              409,
              'CONFLICT',
              `Only ${formatINR(open)} is left for this event`,
              'amountPaise',
            );
          payouts.push({
            id: uid(),
            organiserId: b.organiserId,
            eventId: b.eventId,
            eventTitle: b.eventTitle,
            organiserName: b.organiserName,
            direction: i.direction,
            amountPaise: i.amountPaise,
            feePaise: 0,
            method: i.method,
            reference: i.reference,
            paidOn: i.paidOn,
            note: i.note,
            createdByName: u.name,
            createdAt: now().toISOString(),
            voidedAt: null,
          });
        }),
      void: (id) =>
        call(() => {
          requireRole('OWNER');
          byId(payouts, id, 'Payout').voidedAt = now().toISOString();
          const q = requests.find((x) => x.payoutId === id);
          if (q) {
            q.status = 'DECLINED';
            q.declineReason = 'The payment entry was voided. Please request again';
          }
        }),
      rates: () => call(() => rates),
      setRates: (input) =>
        call(() => {
          requireRole('OWNER');
          rates = parse(payoutSettingsSchema, input);
          return rates;
        }),
      requests: (page) =>
        call(() => {
          const scope = scopeOf(requireRole('OWNER', 'ORGANISER'));
          const mine = requests
            .filter((q) => !scope || q.organiserId === scope)
            .reverse()
            .sort((a, b) => Number(b.status === 'PENDING') - Number(a.status === 'PENDING'));
          const { rows, ...info } = paged(mine, page);
          return { requests: rows, ...info };
        }),
      request: (input) =>
        call(() => {
          const u = requireRole('ORGANISER');
          const i = parse(requestPayoutSchema, input);
          const b =
            balancesFor(u.organiserId).find((x) => x.eventId === i.eventId) ?? notFound('Event');
          if (!b.over)
            return fail(409, 'CONFLICT', 'You can request the payout once the event is over');
          if (b.request) return fail(409, 'CONFLICT', 'You already requested this payout');
          if (b.duePaise <= 0)
            return fail(409, 'CONFLICT', 'Nothing is left to pay out for this event');
          const day = dayInIndia(now());
          requests.push({
            id: uid(),
            organiserId: b.organiserId,
            eventId: b.eventId,
            eventTitle: b.eventTitle,
            organiserName: b.organiserName,
            speed: i.speed,
            amountPaise: b.duePaise,
            feePaise: payoutFee(b.duePaise, i.speed, rates),
            rates,
            payTo: i.payTo,
            status: 'PENDING',
            requestedOn: day,
            dueOn: addDays(day, PAYOUT_DAYS[i.speed]),
            requestedBy: u.name,
            declineReason: '',
            createdAt: now().toISOString(),
          });
        }),
      withdraw: (id) =>
        call(() => {
          const u = requireRole('ORGANISER');
          const q = byId(requests, id, 'Request');
          if (q.organiserId !== u.organiserId) return notFound('Request');
          if (q.status !== 'PENDING')
            return fail(409, 'CONFLICT', 'This request was already answered');
          q.status = 'WITHDRAWN';
        }),
      decline: (id, reason) =>
        call(() => {
          requireRole('OWNER');
          const q = byId(requests, id, 'Request');
          if (q.status !== 'PENDING')
            return fail(409, 'CONFLICT', 'This request was already answered');
          q.declineReason = parse(declineRequestSchema, { reason }).reason;
          q.status = 'DECLINED';
        }),
      pay: (id, input) =>
        call(() => {
          const u = requireRole('OWNER');
          const i = parse(payRequestSchema, input);
          const q = byId(requests, id, 'Request');
          if (q.status !== 'PENDING')
            return fail(409, 'CONFLICT', 'This request was already answered');
          const days = daysBetween(q.requestedOn, i.paidOn);
          if (days < 0)
            return fail(409, 'CONFLICT', 'That is before the request was made', 'paidOn');
          if (i.paidOn > dayInIndia(now()))
            return fail(409, 'CONFLICT', 'Pick today or earlier', 'paidOn');
          const payoutId = uid();
          payouts.push({
            id: payoutId,
            organiserId: q.organiserId,
            eventId: q.eventId,
            eventTitle: q.eventTitle,
            organiserName: q.organiserName,
            direction: 'TO_ORGANISER',
            amountPaise: q.amountPaise,
            feePaise: payoutFee(q.amountPaise, q.speed, q.rates, days),
            method: i.method,
            reference: i.reference,
            paidOn: i.paidOn,
            note: i.note,
            createdByName: u.name,
            createdAt: now().toISOString(),
            voidedAt: null,
          });
          q.status = 'PAID';
          q.payoutId = payoutId;
        }),
    },

    staff: {
      list: () =>
        call(() => {
          const u = requireRole('OWNER', 'ORGANISER');
          return users
            .filter((x) =>
              u.role === 'OWNER'
                ? x.role !== 'OWNER'
                : x.role === 'GATE_STAFF' && x.organiserId === u.organiserId,
            )
            .map(personDto);
        }),
      create: (input) =>
        call(() => {
          const u = requireRole('OWNER', 'ORGANISER');
          const i = parse(createStaffSchema, input);
          if (
            users.some(
              (x) => x.phone === i.phone || (i.email && x.email?.toLowerCase() === i.email),
            )
          )
            return fail(409, 'CONFLICT', 'A user with this phone or email already exists', 'phone');
          const s: User = {
            id: uid(),
            name: i.name,
            phone: i.phone,
            email: i.email,
            password: i.password,
            role: 'GATE_STAFF',
            organiserId: u.organiserId,
            active: true,
          };
          users.push(s);
          return userDto(s);
        }),
      setPassword: (id, password) =>
        call(() => {
          requireRole('OWNER');
          const s = users.find((x) => x.id === id && x.role !== 'OWNER') ?? notFound('User');
          if (!s.active) return fail(409, 'CONFLICT', 'This account is disabled. Enable it first');
          s.password = parse(setPasswordSchema, { password }).password;
        }),
      resetCode: (id) =>
        call(() => {
          const u = requireRole('OWNER', 'ORGANISER');
          const s =
            users.find((x) => x.id === id && x.role === 'GATE_STAFF') ?? notFound('Staff member');
          if (u.role !== 'OWNER' && s.organiserId !== u.organiserId) return forbidden();
          if (!s.active) return fail(409, 'CONFLICT', 'This account is disabled. Enable it first');
          const code = String(randomInt(1_000_000)).padStart(6, '0');
          const until = Date.now() + RESET_CODE_MINUTES * 60_000;
          staffCodes.set(s.id, { code, until });
          return { code, phone: s.phone, expiresAt: new Date(until).toISOString() };
        }),
      setActive: (id, active) =>
        call(() => {
          const u = requireRole('OWNER', 'ORGANISER');
          const s =
            users.find((x) => x.id === id && x.role === 'GATE_STAFF') ?? notFound('Staff member');
          if (u.role !== 'OWNER' && s.organiserId !== u.organiserId) return forbidden();
          s.active = active;
          return userDto(s);
        }),
    },

    whatsapp: {
      // Demo: connecting shows a QR for a few seconds, then "connects" a fake number. Nothing is sent.
      status: () => call(() => waStatus(requireRole('OWNER', 'ORGANISER'))),
      connect: () =>
        call(() => {
          const u = requireRole('OWNER', 'ORGANISER');
          waLinks.set(waKey(u), { since: Date.now(), connected: false });
          return waStatus(u);
        }),
      disconnect: () =>
        call(() => {
          const u = requireRole('OWNER', 'ORGANISER');
          waLinks.delete(waKey(u));
          return waStatus(u);
        }),
      sendTest: (phone) =>
        call(() => {
          const u = requireRole('OWNER', 'ORGANISER');
          if (!waStatus(u).phone)
            return fail(409, 'CONFLICT', 'Connect your WhatsApp number first');
          if (!/^[6-9]\d{9}$/.test(phone))
            return fail(400, 'VALIDATION', 'Enter a valid 10-digit mobile number', 'phone');
        }),
      releaseHold: () => call(() => waStatus(requireRole('OWNER'))),
    },

    messages: {
      list: (page) =>
        call(() => {
          const ids = new Set(ownBookingIds(requireRole('OWNER', 'ORGANISER')).map((b) => b.id));
          const mine = messages
            .filter((m) => ids.has(m.bookingId))
            .sort((a, b) => +b.createdAt - +a.createdAt);
          const counts = { AWAITING: 0, QUEUED: 0, SENDING: 0, SENT: 0, FAILED: 0 };
          for (const m of mine) counts[m.status] += 1;
          const { rows, ...info } = paged(mine, page);
          return { messages: rows.map(msgDto), counts, ...info };
        }),
      resend: (id) =>
        call(() => {
          const ids = new Set(ownBookingIds(requireRole('OWNER', 'ORGANISER')).map((b) => b.id));
          const m =
            messages.find((x) => x.id === id && ids.has(x.bookingId)) ?? notFound('Message');
          if (m.status === 'FAILED' || m.status === 'SENT') {
            const gap = RESEND_GAP_MINUTES * 60_000;
            if (m.resends >= MAX_RESENDS)
              return fail(
                429,
                'RATE_LIMITED',
                `Already resent ${MAX_RESENDS} times. Share the booking link with the customer instead`,
              );
            if (m.lastResendAt && +now() - +m.lastResendAt < gap)
              return fail(
                429,
                'RATE_LIMITED',
                `Resent just now. Wait ${RESEND_GAP_MINUTES} minutes before trying again`,
              );
            Object.assign(m, {
              resends: m.resends + 1,
              lastResendAt: now(),
              status: 'QUEUED',
              attempts: 0,
              nextAttemptAt: now(),
              lastError: null,
            });
          }
          drainOutbox();
          return msgDto(m);
        }),
    },

    gate: {
      events: () =>
        call(() => {
          const scope = gateScope(currentUser());
          return events
            .filter((e) => e.status === 'PUBLISHED' && (!scope || e.organiserId === scope))
            .map((e) => ({
              id: e.id,
              title: e.title,
              venue: e.venue,
              startsAt: e.startsAt.toISOString(),
              inside: counts(e).inside,
            }));
        }),
      scan: (input) =>
        call(() => {
          const u = currentUser();
          const { code: raw, mode, eventId } = parse(scanSchema, input);
          const code = extractTicketCode(raw);
          const ticket = code ? tickets.find((t) => t.code === code) : undefined;
          const scope = gateScope(u);
          const ev = ticket ? events.find((e) => e.id === ticket.eventId) : undefined;
          const visible = ticket && ev && (!scope || ev.organiserId === scope);
          const respond = (reason: ScanRejection | null) => {
            scans.push({
              id: uid(),
              eventId: visible ? ev.id : null,
              ticketId: visible ? ticket.id : null,
              code: code ?? raw.slice(0, 64),
              mode,
              ok: reason === null,
              reason,
              userId: u.id,
              createdAt: now(),
            });
            return {
              ok: reason === null,
              mode,
              code: code ?? raw,
              reason,
              message: reason
                ? SCAN_REJECTION_MESSAGES[reason]
                : mode === 'ENTRY'
                  ? 'Entry allowed'
                  : 'Exit recorded',
              attendeeName: visible ? ticket.attendeeName : null,
              eventTitle: visible ? ev.title : null,
              ticketType: visible ? ticket.tierName : null,
              seatLabel: visible ? ticket.seatLabel : null,
              inside: visible
                ? tickets.filter((t) => t.eventId === ev.id && t.state === 'INSIDE').length
                : null,
            };
          };
          if (!visible) return respond('NOT_FOUND');
          if (eventId && ticket.eventId !== eventId) return respond('WRONG_EVENT');
          if (ev.status !== 'PUBLISHED') return respond('EVENT_NOT_ACTIVE');
          const decision = decideScan(ticket.state, mode);
          if (!decision.ok) return respond(decision.reason);
          ticket.state = decision.next;
          return respond(null);
        }),
      recent: (eventId) =>
        call((): ScanLogDto[] => {
          const u = currentUser();
          const scope = gateScope(u);
          const e = events.find((x) => x.id === eventId);
          if (!e || (scope && e.organiserId !== scope)) return notFound('Event');
          return scans
            .filter((s) => s.eventId === eventId)
            .slice(-25)
            .reverse()
            .map(scanDto);
        }),
    },

    public: {
      site: () =>
        call(() => ({
          name: 'Event Tickets',
          phone: null,
          email: null,
          address: null,
          emailEnabled: false,
        })),
      emailTickets: () => call(() => fail(503, 'UPSTREAM', 'Email is not available in the demo')),
      events: () =>
        call(() =>
          events
            .filter((e) => e.status === 'PUBLISHED')
            .map(publicEventDto)
            .filter((e) => e.open),
        ),
      event: (id) =>
        call(() => {
          const e = events.find((x) => x.id === id);
          return !e || e.status === 'DRAFT' ? notFound('Event') : publicEventDto(e);
        }),
      seats: (id) =>
        call(() => {
          const e = events.find((x) => x.id === id);
          if (!e || e.status === 'DRAFT') return notFound('Event');
          if (!e.seatLayout) return fail(400, 'VALIDATION', 'This event has no seat map');
          return {
            layout: e.seatLayout,
            tiers: tierDtos(e).map(publicTier),
            ...takenSeats(e),
          };
        }),
      book: (eventId, input) =>
        call(() => {
          const i = parse(createBookingSchema, input);
          const e = events.find((x) => x.id === eventId);
          if (!e || !orgOf(e).active || !isEventOpen(e.status, e.startsAt, e.endsAt, now()))
            return notFound('Event');
          const lines = reserve(e, i);
          const charge = chargesOn(e, lines);
          const amount = lines.reduce((n, l) => n + l.pricePaise, 0) + charge;
          const b: Bk = {
            id: uid(),
            eventId: e.id,
            customerName: i.customerName,
            customerPhone: i.customerPhone,
            source: 'ONLINE',
            quantity: lines.length,
            lines,
            attendeeNames: i.attendeeNames,
            amountPaise: amount,
            chargePaise: charge,
            status: amount === 0 ? 'PAID' : 'PENDING',
            holdExpiresAt: amount === 0 ? null : holdExpiresAt(now()),
            accessToken: token(),
            platformFeePaise: 0,
            organiserSharePaise: 0,
            needsRefund: false,
            paidAt: null,
            createdAt: now(),
            whatsappConsent: i.whatsappConsent,
          };
          bookings.push(b);
          if (amount === 0) {
            fulfil(e, b);
            return { booking: customerBookingDto(b), payment: null, accessToken: b.accessToken };
          }
          const orderId = `order_mock_${token().slice(0, 12)}`;
          payments.push({
            orderId,
            bookingId: b.id,
            amountPaise: amount,
            captured: false,
            status: 'CREATED',
            failureReason: null,
            failedAttempts: 0,
            refundStatus: 'NONE',
            refundedAt: null,
          });
          return {
            booking: customerBookingDto(b),
            payment: { provider: 'mock' as const, orderId, amountPaise: amount, keyId: null },
            accessToken: b.accessToken,
          };
        }),
      booking: (id, t) => call(() => publicBooking(id, t)),
      confirm: (id, t, input) =>
        call(() => {
          const i = parse(confirmPaymentSchema, input);
          publicBooking(id, t);
          const pay = payments.find((p) => p.orderId === i.providerOrderId);
          if (!pay || pay.bookingId !== id)
            return fail(400, 'VALIDATION', 'Order does not belong to this booking');
          if (!i.signature.startsWith('sig_mock_'))
            return fail(400, 'PAYMENT_FAILED', 'Payment could not be verified');
          settle(pay.orderId);
          return publicBooking(id, t);
        }),
      refresh: (id, t) => call(() => publicBooking(id, t)),
      cancel: (id, t) =>
        call(() => {
          const view = publicBooking(id, t);
          const b = byId(bookings, id, 'Booking');
          const pay = payments.find((p) => p.bookingId === id);
          if (b.status === 'PENDING' && !pay?.captured) {
            b.status = 'CANCELLED';
            b.holdExpiresAt = null;
            return publicBooking(id, t);
          }
          return view;
        }),
      ticket: (raw) =>
        call(() => {
          const code = extractTicketCode(raw);
          const t = code ? tickets.find((x) => x.code === code) : undefined;
          if (!t) return notFound('Ticket');
          const e = byId(events, t.eventId, 'Event');
          return {
            ticket: ticketDto(t),
            posterUrl: details(e).posterUrl,
            eventId: e.id,
            eventTitle: e.title,
            category: e.category,
            venue: e.venue,
            startsAt: e.startsAt.toISOString(),
          };
        }),
      mockPay: (orderId, outcome = 'captured') =>
        call(() => {
          const pay = payments.find((p) => p.orderId === orderId);
          if (pay && outcome === 'failed' && !pay.captured) {
            pay.status = 'FAILED';
            pay.failedAttempts += 1;
            pay.failureReason = 'Payment declined by the bank (test)';
          }
          return {
            providerOrderId: orderId,
            providerPaymentId: `pay_mock_${token().slice(0, 10)}`,
            signature: `sig_mock_${token().slice(0, 10)}`,
          };
        }),
    },
  };

  const demo: DemoControls = {
    personas: [
      { label: 'Owner', login: '7498605559', role: 'OWNER' },
      { label: 'Organiser', login: '9000000001', role: 'ORGANISER' },
      { label: 'Gate staff', login: '9000000002', role: 'GATE_STAFF' },
    ],
    advanceMinutes: (m) => {
      offset += m * 60_000;
      drainOutbox();
      changed();
    },
    setWhatsAppFailing: (f) => {
      failingWhatsApp = f;
      changed();
    },
    isWhatsAppFailing: () => failingWhatsApp,
    ticketCodes: (eventId) =>
      tickets
        .filter((t) => !eventId || t.eventId === eventId)
        .map((t) => ({
          code: t.code,
          attendeeName: t.attendeeName,
          state: t.state,
          eventId: t.eventId,
        })),
    publicEventId: () => live.id,
    subscribe: (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  };
  return { api, demo };
}
