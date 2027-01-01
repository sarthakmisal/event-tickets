import {
  formatINR,
  generateTicketCode,
  MESSAGE_TEMPLATES,
  renderTemplate,
  splitCommission,
} from '@et/shared';
import type { Executor } from '../../db/schema';
import type { Clock } from '../../shared/clock';
import { randomIntBelow } from '../../shared/crypto';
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
    // Commission is on the ticket price only. The organiser's own charges on top stay with them.
    const { platformFeePaise, organiserSharePaise } = splitCommission(
      booking.amount_paise - booking.charge_paise,
      event.commission_bps,
    );
    await bookingsRepository(trx).update(booking.id, {
      status: 'PAID',
      paid_at: now,
      hold_expires_at: null,
      platform_fee_paise: platformFeePaise,
      organiser_share_paise: organiserSharePaise + booking.charge_paise,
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
    // A printed cash ticket sold without a number has nowhere to be sent.
    if (!booking.customer_phone) return;
    await messagesRepository(trx).enqueue({
      booking_id: booking.id,
      template: 'BOOKING_CONFIRMED',
      // Sent unasked only to a buyer who agreed and paid. Free bookings can carry anybody's number,
      // so those wait until the buyer asks from their own WhatsApp (see messaging.service).
      // At the counter the organiser has the buyer in front of them, so a tick is enough.
      status:
        booking.whatsapp_consent && (booking.amount_paise > 0 || booking.source === 'CASH')
          ? 'QUEUED'
          : 'AWAITING',
      request_code: generateTicketCode(randomIntBelow),
      to_phone: `91${booking.customer_phone}`,
      body: renderTemplate(MESSAGE_TEMPLATES.BOOKING_CONFIRMED, {
        name: booking.customer_name,
        event: event.title,
        items: describeItems(lines),
        amount: booking.amount_paise === 0 ? 'Free' : formatINR(booking.amount_paise),
        link: `${webUrl.replace(/\/$/, '')}/b/${booking.id}?t=${booking.access_token}`,
      }),
      ticket_codes: JSON.stringify(tickets.map((t) => t.code)),
    });
  }

  return { fulfil };
}

export type FulfilmentService = ReturnType<typeof createFulfilmentService>;
