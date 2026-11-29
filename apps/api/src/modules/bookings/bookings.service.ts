import { holdExpiresAt, isEventOpen } from '@et/shared';
import type {
  BookingDto,
  ConfirmPaymentInput,
  CreateBookingInput,
  CreatedBookingDto,
  PaymentIntentDto,
  PublicBookingDto,
} from '@et/shared';
import type { Db } from '../../db/schema';
import { GatewayUnavailableError } from '../../integrations/payments/gateway';
import type { PaymentGateway } from '../../integrations/payments/gateway';
import type { Clock } from '../../shared/clock';
import { randomToken, safeEqual } from '../../shared/crypto';
import { AppError, notFound } from '../../shared/errors';
import type { Actor } from '../auth/actor';
import { organiserScope } from '../auth/actor';
import { toPublicEventDto, toTierDtos } from '../events/event.mapper';
import { linesRepository, tiersRepository } from '../events/tiers.repository';
import { reserveLines } from './inventory';
import { eventsRepository } from '../events/events.repository';
import { paymentsRepository } from '../payments/payments.repository';
import type { PaymentsService } from '../payments/payments.service';
import { ticketsRepository } from '../tickets/tickets.repository';
import { toBookingDto } from './booking.mapper';
import { bookingsRepository } from './bookings.repository';
import type { BookingWithEvent } from './bookings.repository';
import type { FulfilmentService } from './fulfilment.service';

export function createBookingsService(
  db: Db,
  gateway: PaymentGateway,
  fulfilment: FulfilmentService,
  payments: PaymentsService,
  clock: Clock,
) {
  async function withTickets(booking: BookingWithEvent): Promise<BookingDto> {
    const tickets = await ticketsRepository(db).listByBookingIds([booking.id]);
    const payment = await paymentsRepository(db).latestForBooking(booking.id);
    const lines = (await linesRepository(db).listByBookingIds([booking.id])).get(booking.id);
    return toBookingDto(booking, tickets, payment, lines);
  }

  async function loadWithToken(id: string, token: string): Promise<BookingWithEvent> {
    const booking = await bookingsRepository(db).findById(id);
    if (!booking || !safeEqual(booking.access_token, token)) throw notFound('Booking');
    return booking;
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
    return { booking: await withTickets(booking), event: toPublicEventDto(event, tiers, now) };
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
        const lines = await reserveLines(trx, event, input, now);
        const amount = lines.reduce((sum, l) => sum + l.price_paise, 0);
        const row = await bookingsRepository(trx).insert({
          event_id: event.id,
          customer_name: input.customerName,
          customer_phone: input.customerPhone,
          quantity: lines.length,
          attendee_names: JSON.stringify(input.attendeeNames),
          amount_paise: amount,
          status: amount === 0 ? 'PAID' : 'PENDING',
          hold_expires_at: amount === 0 ? null : holdExpiresAt(now),
          access_token: accessToken,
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

    /** Bookings visible to the actor (owner: all; organiser: own events). */
    async list(actor: Actor, filter: { eventId?: string }): Promise<BookingDto[]> {
      const rows = await bookingsRepository(db).list({
        organiserId: organiserScope(actor),
        eventId: filter.eventId,
        limit: 200,
      });
      const ids = rows.map((b) => b.id);
      const tickets = await ticketsRepository(db).listByBookingIds(ids);
      const paymentsByBooking = await paymentsRepository(db).latestForBookings(ids);
      const lines = await linesRepository(db).listByBookingIds(ids);
      return rows.map((b) =>
        toBookingDto(b, tickets, paymentsByBooking.get(b.id), lines.get(b.id)),
      );
    },

    async expireStaleHolds(): Promise<number> {
      return bookingsRepository(db).expireStaleHolds(clock());
    },
  };
}

export type BookingsService = ReturnType<typeof createBookingsService>;
