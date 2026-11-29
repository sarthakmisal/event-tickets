import { formatINR, MESSAGE_TEMPLATES, renderTemplate, splitCommission } from '@et/shared';
import type { Executor } from '../../db/schema';
import type { Clock } from '../../shared/clock';
import type { EventRow } from '../events/events.repository';
import { messagesRepository } from '../messaging/messages.repository';
import { ticketsRepository } from '../tickets/tickets.repository';
import { bookingsRepository } from './bookings.repository';
import { linesRepository } from '../events/tiers.repository';
import type { LineRow } from '../events/tiers.repository';

/** "Gold × 2 (F-9, F-10)" / "General × 3" for the confirmation message. */
export function describeItems(lines: LineRow[]): string {
  const groups = new Map<string, LineRow[]>();
  for (const l of lines) groups.set(l.tier_name, [...(groups.get(l.tier_name) ?? []), l]);
  return [...groups.entries()]
    .map(([tier, ls]) => {
      const seats = ls.map((l) => l.seat_label).filter(Boolean);
      return `${tier} × ${ls.length}${seats.length ? ` (${seats.join(', ')})` : ''}`;
    })
    .join(', ');
}
import type { BookingRow } from './bookings.repository';

const when = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Kolkata',
});

/**
 * The single place where a booking becomes PAID: splits the commission, issues tickets and
 * queues the WhatsApp message. Used by free bookings and by the payments service once money is captured.
 */
export function createFulfilmentService(clock: Clock, webUrl: string) {
  const attendeeName = (booking: BookingRow, index: number): string =>
    booking.attendee_names[index]?.trim() ||
    (index === 0 ? booking.customer_name : `${booking.customer_name} +${index}`);

  /** Must run inside the transaction that holds the event and booking row locks. */
  async function fulfil(trx: Executor, event: EventRow, booking: BookingRow): Promise<void> {
    const now = clock();
    const { platformFeePaise, organiserSharePaise } = splitCommission(
      booking.amount_paise,
      event.commission_bps,
    );
    await bookingsRepository(trx).update(booking.id, {
      status: 'PAID',
      paid_at: now,
      hold_expires_at: null,
      platform_fee_paise: platformFeePaise,
      organiser_share_paise: organiserSharePaise,
    });
    const lines = (await linesRepository(trx).listByBookingIds([booking.id])).get(booking.id) ?? [];
    const tickets = await ticketsRepository(trx).issue(
      booking.id,
      event.id,
      lines.map((line, i) => ({
        attendeeName: attendeeName(booking, i),
        tierName: line.tier_name,
        seatLabel: line.seat_label,
        position: i,
      })),
    );
    await messagesRepository(trx).enqueue({
      booking_id: booking.id,
      template: 'BOOKING_CONFIRMED',
      to_phone: `91${booking.customer_phone}`,
      body: renderTemplate(MESSAGE_TEMPLATES.BOOKING_CONFIRMED, {
        name: booking.customer_name,
        event: event.title,
        items: describeItems(lines),
        amount: booking.amount_paise === 0 ? 'Free' : formatINR(booking.amount_paise),
        when: when.format(event.starts_at),
        venue: event.venue,
        link: `${webUrl.replace(/\/$/, '')}/b/${booking.id}?t=${booking.access_token}`,
      }),
      ticket_codes: JSON.stringify(tickets.map((t) => t.code)),
    });
  }

  return { fulfil };
}

export type FulfilmentService = ReturnType<typeof createFulfilmentService>;
