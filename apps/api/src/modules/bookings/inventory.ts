import { requestedCount, sellableSeats, seatLabel } from '@et/shared';
import type { CreateBookingInput } from '@et/shared';
import type { Insertable } from 'kysely';
import type { BookingLinesTable, Executor } from '../../db/schema';
import { AppError, badRequest } from '../../shared/errors';
import type { EventRow } from '../events/events.repository';
import { linesRepository, tiersRepository } from '../events/tiers.repository';

export type LineDraft = Omit<Insertable<BookingLinesTable>, 'booking_id'>;

const soldOut = (message: string, field = 'quantity') =>
  new AppError(409, 'SOLD_OUT', message, field);

/**
 * Turns a booking request into one line per ticket (type, seat, price), checking availability.
 * Must run inside the transaction holding the event row lock, which serialises all bookings of
 * the event: two customers can never get the same seat or the last ticket of a type.
 */
export async function reserveLines(
  trx: Executor,
  event: EventRow,
  input: CreateBookingInput,
  now: Date,
): Promise<LineDraft[]> {
  const repo = tiersRepository(trx);
  const tiers = await repo.findForEvent(event.id);
  const byId = new Map(tiers.map((t) => [t.id, t]));
  const lines: LineDraft[] = [];

  if (event.seating_mode === 'SEATED') {
    if (!input.seats) throw badRequest('Pick your seats on the map', 'seats');
    const layout = event.seat_layout;
    if (!layout) throw badRequest('This event has no seat map');
    const sellable = sellableSeats(layout);
    const multiple = layout.sections.length > 1;
    const taken = await repo.takenSeats(event.id, now);
    const busy = new Set([...taken.sold, ...taken.held]);
    for (const [position, key] of input.seats.entries()) {
      const seat = sellable.get(key);
      const tier = seat ? byId.get(seat.tierId) : undefined;
      if (!seat || !tier) throw badRequest('One of the seats is not available', 'seats');
      const label = multiple ? `${seat.sectionName} · ${seatLabel(seat)}` : seatLabel(seat);
      if (busy.has(key)) {
        throw new AppError(
          409,
          'SEAT_TAKEN',
          `Seat ${label} was just taken. Please pick another`,
          'seats',
        );
      }
      lines.push({
        event_id: event.id,
        tier_id: tier.id,
        tier_name: tier.name,
        seat_key: key,
        seat_label: label,
        price_paise: tier.price_paise,
        position,
      });
    }
    return lines;
  }

  // GENERAL seating: counts per ticket type.
  let items = input.items;
  if (!items) {
    if (input.seats) throw badRequest('This event has no seat map', 'seats');
    if (tiers.length !== 1) throw badRequest('Choose a ticket type', 'items');
    items = [{ tierId: tiers[0]!.id, quantity: input.quantity ?? requestedCount(input) }];
  }
  const usage = await repo.usage([event.id], now);
  let position = 0;
  for (const item of items) {
    const tier = byId.get(item.tierId);
    if (!tier) throw badRequest('That ticket type is no longer available', 'items');
    const u = usage.get(tier.id) ?? { sold: 0, held: 0 };
    const remaining = Math.max(0, (tier.capacity ?? 0) - u.sold - u.held);
    if (item.quantity > remaining) {
      const what = tiers.length > 1 ? `${tier.name}: ` : '';
      throw soldOut(
        remaining === 0 ? `${what}Sold out` : `${what}Only ${remaining} ticket(s) left`,
      );
    }
    for (let i = 0; i < item.quantity; i += 1) {
      lines.push({
        event_id: event.id,
        tier_id: tier.id,
        tier_name: tier.name,
        seat_key: null,
        seat_label: null,
        price_paise: tier.price_paise,
        position: position++,
      });
    }
  }
  return lines;
}

/**
 * For money that arrives after the hold lapsed: can this booking still be honoured exactly as chosen?
 * Its seats must still be for sale and free, and each ticket type must still have room.
 */
export async function canStillHonour(
  trx: Executor,
  event: EventRow,
  bookingId: string,
  now: Date,
): Promise<boolean> {
  const lines = (await linesRepository(trx).listByBookingIds([bookingId])).get(bookingId) ?? [];
  if (!lines.length) return false;
  const repo = tiersRepository(trx);
  if (lines.some((l) => l.seat_key)) {
    if (!event.seat_layout) return false;
    const sellable = sellableSeats(event.seat_layout);
    const taken = await repo.takenSeats(event.id, now, bookingId);
    const busy = new Set([...taken.sold, ...taken.held]);
    return lines.every((l) => l.seat_key && sellable.has(l.seat_key) && !busy.has(l.seat_key));
  }
  const tiers = new Map((await repo.findForEvent(event.id, true)).map((t) => [t.id, t]));
  const usage = await repo.usage([event.id], now);
  const wanted = new Map<string, number>();
  for (const l of lines) wanted.set(l.tier_id, (wanted.get(l.tier_id) ?? 0) + 1);
  for (const [tierId, count] of wanted) {
    const tier = tiers.get(tierId);
    if (!tier || tier.archived) return false;
    const u = usage.get(tierId) ?? { sold: 0, held: 0 };
    // This booking is expired/cancelled, so it is not part of `usage`.
    if ((tier.capacity ?? 0) - u.sold - u.held < count) return false;
  }
  return true;
}
