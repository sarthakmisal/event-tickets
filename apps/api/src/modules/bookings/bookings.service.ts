import {
  chargeOn,
  holdExpiresAt,
  isEventOpen,
  isEventOver,
  MAX_TICKET_EMAILS,
  PAGE_SIZE,
  ticketRequestLink,
} from '@et/shared';
import type {
  BookingDto,
  BookingPage,
  CashSaleInput,
  ConfirmPaymentInput,
  CreateBookingInput,
  CreatedBookingDto,
  CustomerBookingDto,
  PaymentIntentDto,
  PublicBookingDto,
  TicketDeliveryDto,
} from '@et/shared';
import type { Db } from '../../db/schema';
import { GatewayUnavailableError } from '../../integrations/payments/gateway';
import type { PaymentGateway } from '../../integrations/payments/gateway';
import type { Clock } from '../../shared/clock';
import { randomToken, safeEqual } from '../../shared/crypto';
import { toCsv } from '../../shared/csv';
import { AppError, conflict, notFound } from '../../shared/errors';
import type { Logger } from '../../shared/logger';
import { offsetOf, pageInfo } from '../../shared/paging';
import type { Mailer } from '../../integrations/email/mailer';
import { ticketMail } from '../../integrations/email/templates';
import { historyRepository } from '../events/history.repository';
import { ticketQrPng } from '../tickets/tickets.service';
import type { Actor } from '../auth/actor';
import { organiserScope } from '../auth/actor';
import { toPublicEventDto, toTierDtos } from '../events/event.mapper';
import { linesRepository, tiersRepository } from '../events/tiers.repository';
import { reserveLines } from './inventory';
import type { LineDraft } from './inventory';
import type { EventRow } from '../events/events.repository';
import { eventsRepository } from '../events/events.repository';
import { messagesRepository } from '../messaging/messages.repository';
import { organisersRepository } from '../organisers/organisers.repository';
import { paymentsRepository } from '../payments/payments.repository';
import type { PaymentsService } from '../payments/payments.service';
import { ticketsRepository } from '../tickets/tickets.repository';
import { toBookingDto, toCustomerBookingDto } from './booking.mapper';
import { bookingsRepository } from './bookings.repository';
import type { BookingWithEvent } from './bookings.repository';
import type { FulfilmentService } from './fulfilment.service';

/** Platform charges the organiser adds, for all tickets of one booking. */
const chargesOn = (event: EventRow, lines: LineDraft[]): number =>
  lines.reduce(
    (sum, l) =>
      sum + chargeOn(l.price_paise, { mode: event.charge_mode, value: event.charge_value }),
    0,
  );

const ENTRY_TEXT = { ISSUED: 'Not entered', INSIDE: 'Inside', EXITED: 'Left', VOID: 'Cancelled' };
const indianTime = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Kolkata',
});

export function createBookingsService(
  db: Db,
  gateway: PaymentGateway,
  fulfilment: FulfilmentService,
  payments: PaymentsService,
  clock: Clock,
  /** The linked number that answers for an organiser right now, if there is one. */
  whatsappNumberFor: (organiserId: string) => Promise<string | null>,
  mailer: Mailer | null,
  webUrl: string,
  log: Logger,
) {
  async function withTickets(booking: BookingWithEvent): Promise<CustomerBookingDto> {
    const tickets = await ticketsRepository(db).listByBookingIds([booking.id]);
    const payment = await paymentsRepository(db).latestForBooking(booking.id);
    const lines = (await linesRepository(db).listByBookingIds([booking.id])).get(booking.id);
    return toCustomerBookingDto(booking, tickets, payment, lines);
  }

  /** Where the tickets are on WhatsApp, and the link that asks for them when they were not sent. */
  async function ticketDelivery(booking: BookingWithEvent): Promise<TicketDeliveryDto> {
    const message =
      booking.status === 'PAID'
        ? await messagesRepository(db).findForBooking(booking.id)
        : undefined;
    if (!message) return { state: 'NONE', link: null };
    if (message.status === 'SENT') return { state: 'SENT', link: null };
    if (message.status === 'QUEUED' || message.status === 'SENDING') {
      return { state: 'SENDING', link: null };
    }
    const number = message.request_code ? await whatsappNumberFor(booking.organiser_id) : null;
    return number && message.request_code
      ? { state: 'TAP', link: ticketRequestLink(number, message.request_code) }
      : { state: 'NONE', link: null };
  }

  async function loadWithToken(id: string, token: string): Promise<BookingWithEvent> {
    const booking = await bookingsRepository(db).findById(id);
    if (!booking || !safeEqual(booking.access_token, token)) throw notFound('Booking');
    return booking;
  }

  async function loadManaged(actor: Actor, id: string): Promise<BookingWithEvent> {
    const booking = await bookingsRepository(db).findById(id);
    const scope = organiserScope(actor);
    if (!booking || (scope && booking.organiser_id !== scope)) throw notFound('Booking');
    return booking;
  }

  async function panelDtos(rows: BookingWithEvent[]): Promise<BookingDto[]> {
    const ids = rows.map((b) => b.id);
    const [tickets, paid, lines] = await Promise.all([
      ticketsRepository(db).listByBookingIds(ids),
      paymentsRepository(db).latestForBookings(ids),
      linesRepository(db).listByBookingIds(ids),
    ]);
    return rows.map((b) => toBookingDto(b, tickets, paid.get(b.id), lines.get(b.id)));
  }

  async function publicView(booking: BookingWithEvent): Promise<PublicBookingDto> {
    const event = await eventsRepository(db).findWithCounts(booking.event_id, clock());
    if (!event) throw notFound('Event');
    const now = clock();
    const repo = tiersRepository(db);
    const tiers = toTierDtos(
      event,
      await repo.findForEvent(event.id),
      await repo.usage([event.id], now),
    );
    return {
      booking: await withTickets(booking),
      event: toPublicEventDto(event, tiers, now),
      whatsapp: await ticketDelivery(booking),
      emailsLeft:
        mailer && booking.status === 'PAID' && event.status === 'PUBLISHED'
          ? Math.max(0, MAX_TICKET_EMAILS - booking.ticket_emails)
          : 0,
    };
  }

  return {
    /** Reserves seats (row-locked, so concurrent buyers can't oversell) and opens a payment order. */
    async create(eventId: string, input: CreateBookingInput): Promise<CreatedBookingDto> {
      const now = clock();
      const accessToken = randomToken();

      const { booking, amountPaise } = await db.transaction().execute(async (trx) => {
        const event = await eventsRepository(trx).lockById(eventId);
        if (!event || !isEventOpen(event.status, event.starts_at, event.ends_at, now)) {
          throw notFound('Event');
        }
        // A disabled organiser cannot sell, even through a link someone still has open.
        const organiser = await organisersRepository(trx).findById(event.organiser_id);
        if (!organiser?.active) throw notFound('Event');
        const lines = await reserveLines(trx, event, input, now);
        const charge = chargesOn(event, lines);
        const amount = lines.reduce((sum, l) => sum + l.price_paise, 0) + charge;
        const row = await bookingsRepository(trx).insert({
          event_id: event.id,
          customer_name: input.customerName,
          customer_phone: input.customerPhone,
          quantity: lines.length,
          attendee_names: JSON.stringify(input.attendeeNames),
          amount_paise: amount,
          charge_paise: charge,
          status: amount === 0 ? 'PAID' : 'PENDING',
          hold_expires_at: amount === 0 ? null : holdExpiresAt(now),
          access_token: accessToken,
          whatsapp_consent: input.whatsappConsent,
        });
        await linesRepository(trx).insertMany(lines.map((l) => ({ ...l, booking_id: row.id })));
        if (amount === 0) await fulfilment.fulfil(trx, event, row);
        return { booking: row, amountPaise: amount };
      });

      const full = await bookingsRepository(db).findById(booking.id);
      if (!full) throw notFound('Booking');
      if (amountPaise === 0) {
        return { booking: await withTickets(full), payment: null, accessToken };
      }

      // The gateway call happens outside the transaction so the event lock is never held on the network.
      let payment: PaymentIntentDto;
      try {
        const { orderId } = await gateway.createOrder({
          amountPaise,
          receipt: booking.id,
          notes: { booking_id: booking.id, event_id: eventId },
        });
        await paymentsRepository(db).insert({
          booking_id: booking.id,
          provider: gateway.name,
          provider_order_id: orderId,
          amount_paise: amountPaise,
        });
        payment = { provider: gateway.name, orderId, amountPaise, keyId: gateway.publicKeyId };
      } catch (err) {
        // No order reached the customer, so no money can arrive for this booking: free the seats.
        await bookingsRepository(db).update(booking.id, {
          status: 'CANCELLED',
          hold_expires_at: null,
        });
        if (err instanceof GatewayUnavailableError) {
          throw new AppError(503, 'UPSTREAM', 'Payment provider is unavailable, please try again');
        }
        throw err;
      }
      return { booking: await withTickets(full), payment, accessToken };
    },

    /**
     * Browser-side confirmation after checkout. Tickets are issued only once the provider confirms the
     * capture; the webhook and reconciliation reach the same state independently.
     */
    async confirm(
      bookingId: string,
      token: string,
      input: ConfirmPaymentInput,
    ): Promise<PublicBookingDto> {
      const booking = await loadWithToken(bookingId, token);
      await payments.confirmCheckout(booking.id, input);
      return this.getPublic(bookingId, token);
    },

    /** The booking page polls this while a payment is open: it re-checks with the provider (throttled). */
    async refresh(bookingId: string, token: string): Promise<PublicBookingDto> {
      const booking = await loadWithToken(bookingId, token);
      if (booking.status === 'PENDING' || booking.status === 'EXPIRED') {
        await payments.refresh(booking.id);
      }
      return this.getPublic(bookingId, token);
    },

    /**
     * The customer went back without paying: release the seats. First asks the provider whether money
     * did arrive (another tab, a slow UPI app); if it did, the booking is settled instead. If the provider
     * cannot be reached the hold is kept and simply runs out.
     */
    async cancel(bookingId: string, token: string): Promise<PublicBookingDto> {
      const booking = await loadWithToken(bookingId, token);
      if (booking.status !== 'PENDING') return publicView(booking);
      const payment = await paymentsRepository(db).latestForBooking(booking.id);
      if (payment && !(await payments.reconcileOne(payment))) return publicView(booking);
      await db.transaction().execute(async (trx) => {
        await eventsRepository(trx).lockById(booking.event_id);
        const locked = await bookingsRepository(trx).lockById(booking.id);
        const current = payment ? await paymentsRepository(trx).lockById(payment.id) : undefined;
        const moneyMoving = current?.status === 'AUTHORIZED' || current?.status === 'CAPTURED';
        if (locked?.status === 'PENDING' && !moneyMoving) {
          await bookingsRepository(trx).update(booking.id, {
            status: 'CANCELLED',
            hold_expires_at: null,
          });
        }
      });
      return this.getPublic(bookingId, token);
    },

    async getPublic(bookingId: string, token: string): Promise<PublicBookingDto> {
      return publicView(await loadWithToken(bookingId, token));
    },

    /** One page of bookings visible to the actor (owner: all; organiser: own events). */
    async list(
      actor: Actor,
      filter: { eventId?: string; search?: string; page: number },
    ): Promise<BookingPage> {
      const where = {
        organiserId: organiserScope(actor),
        eventId: filter.eventId,
        search: filter.search,
      };
      const repo = bookingsRepository(db);
      const [rows, total] = await Promise.all([
        repo.list(where, PAGE_SIZE, offsetOf(filter.page)),
        repo.count(where),
      ]);
      return { bookings: await panelDtos(rows), ...pageInfo(total, filter.page) };
    },

    async get(actor: Actor, id: string): Promise<BookingDto> {
      return (await panelDtos([await loadManaged(actor, id)]))[0]!;
    },

    /**
     * Tickets sold in person. The organiser keeps the cash, so there is no payment to wait for: the
     * booking is paid at once and goes through the same fulfilment (tickets, commission, WhatsApp).
     */
    async sellForCash(actor: Actor, eventId: string, input: CashSaleInput): Promise<BookingDto> {
      const now = clock();
      const id = await db.transaction().execute(async (trx) => {
        const event = await eventsRepository(trx).lockById(eventId);
        if (!event || event.organiser_id !== actor.organiserId) throw notFound('Event');
        if (!isEventOpen(event.status, event.starts_at, event.ends_at, now)) {
          throw conflict('Tickets can be sold only while the event is live');
        }
        const lines = await reserveLines(trx, event, input, now);
        const charge = chargesOn(event, lines);
        const row = await bookingsRepository(trx).insert({
          event_id: event.id,
          customer_name: input.customerName,
          customer_phone: input.customerPhone,
          quantity: lines.length,
          amount_paise: lines.reduce((sum, l) => sum + l.price_paise, 0) + charge,
          charge_paise: charge,
          status: 'PAID',
          hold_expires_at: null,
          access_token: randomToken(),
          whatsapp_consent: input.whatsappConsent,
          source: 'CASH',
          sold_by: actor.id,
        });
        await linesRepository(trx).insertMany(lines.map((l) => ({ ...l, booking_id: row.id })));
        await fulfilment.fulfil(trx, event, row);
        return row.id;
      });
      return this.get(actor, id);
    },

    /** Undoes a cash sale made by mistake. Not possible once a ticket was used or the event is over. */
    async cancelCashSale(actor: Actor, id: string): Promise<BookingDto> {
      const managed = await loadManaged(actor, id);
      if (managed.source !== 'CASH') throw conflict('Only a cash sale can be cancelled here');
      await db.transaction().execute(async (trx) => {
        const event = await eventsRepository(trx).lockById(managed.event_id);
        const booking = await bookingsRepository(trx).lockById(id);
        if (!event || booking?.status !== 'PAID') throw conflict('This sale is already cancelled');
        if (isEventOver(event.starts_at, event.ends_at, clock())) {
          throw conflict('The event is over, so this sale can no longer be cancelled');
        }
        if (!(await ticketsRepository(trx).voidUnused(id, booking.quantity))) {
          throw conflict('A ticket from this sale was already used at the gate');
        }
        await bookingsRepository(trx).update(id, { status: 'CANCELLED' });
        await messagesRepository(trx).dropPending({ bookingId: id });
        await historyRepository(trx).add(event.id, actor, 'CASH_SALE_CANCELLED', [
          {
            field: booking.customer_name,
            from: `${booking.quantity} ticket(s), ₹${booking.amount_paise / 100}`,
            to: '',
          },
        ]);
      });
      return this.get(actor, id);
    },

    /** Every ticket of an event as rows for Excel, to check names by hand if the internet fails. */
    async guestList(actor: Actor, eventId: string): Promise<{ title: string; csv: string }> {
      const scope = organiserScope(actor);
      const event = await eventsRepository(db).findById(eventId);
      if (!event || (scope && event.organiser_id !== scope)) throw notFound('Event');
      const rows = await bookingsRepository(db).list({ organiserId: null, eventId });
      const paid = rows.filter((b) => b.status === 'PAID');
      const byId = new Map(paid.map((b) => [b.id, b]));
      const tickets = await ticketsRepository(db).listByBookingIds([...byId.keys()]);
      const lines = await linesRepository(db).listByBookingIds([...byId.keys()]);
      const csv = toCsv([
        [
          'Guest',
          'Ticket type',
          'Seat',
          'Ticket code',
          'Entry',
          'Booked by',
          'Phone',
          'Paid',
          'Price (Rs)',
          'Booked on',
        ],
        ...tickets.map((t) => {
          const b = byId.get(t.booking_id)!;
          const price = lines.get(b.id)?.find((l) => l.position === t.position)?.price_paise ?? 0;
          return [
            t.attendee_name,
            t.tier_name ?? '',
            t.seat_label ?? '',
            t.code,
            ENTRY_TEXT[t.state],
            b.customer_name,
            b.customer_phone ?? '',
            b.source === 'CASH' ? 'Cash' : price === 0 ? 'Free' : 'Online',
            String(price / 100),
            indianTime.format(b.created_at),
          ];
        }),
      ]);
      return { title: event.title, csv };
    },

    /** The buyer asks for a copy by email. The address is used for this one email and not stored. */
    async emailTickets(bookingId: string, token: string, to: string): Promise<PublicBookingDto> {
      const booking = await loadWithToken(bookingId, token);
      const event = await eventsRepository(db).findById(booking.event_id);
      if (!mailer) throw new AppError(503, 'UPSTREAM', 'Email is not available right now');
      if (booking.status !== 'PAID' || event?.status !== 'PUBLISHED') {
        throw conflict('There are no valid tickets on this booking');
      }
      const repo = bookingsRepository(db);
      if (!(await repo.takeTicketEmail(booking.id, MAX_TICKET_EMAILS))) {
        throw new AppError(
          429,
          'RATE_LIMITED',
          `Tickets were already emailed ${MAX_TICKET_EMAILS} times`,
        );
      }
      try {
        const base = webUrl.replace(/\/$/, '');
        const tickets = await ticketsRepository(db).listByBookingIds([booking.id]);
        await mailer.send(
          ticketMail({
            to,
            customerName: booking.customer_name,
            eventTitle: event.title,
            link: `${base}/b/${booking.id}?t=${booking.access_token}`,
            tickets: await Promise.all(
              tickets.map(async (t) => ({
                code: t.code,
                label: [t.attendee_name, t.tier_name, t.seat_label].filter(Boolean).join(', '),
                png: await ticketQrPng(base, t.code),
              })),
            ),
          }),
        );
      } catch (err) {
        await repo.returnTicketEmail(booking.id);
        log.error({ err, bookingId: booking.id }, 'ticket email failed');
        throw new AppError(503, 'UPSTREAM', 'The email could not be sent. Please try again later');
      }
      return this.getPublic(bookingId, token);
    },

    async expireStaleHolds(): Promise<number> {
      return bookingsRepository(db).expireStaleHolds(clock());
    },
  };
}

export type BookingsService = ReturnType<typeof createBookingsService>;
