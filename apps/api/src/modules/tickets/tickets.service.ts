import QRCode from 'qrcode';
import { extractTicketCode, ticketUrl } from '@et/shared';
import type { EventCategory, TicketViewDto } from '@et/shared';
import type { Db } from '../../db/schema';
import { notFound } from '../../shared/errors';
import { toTicketDto } from '../bookings/booking.mapper';
import { mediaUrl } from '../events/event.mapper';
import { ticketsRepository } from './tickets.repository';

/** The QR a gate scans: the ticket link (the scanner accepts the link or the bare code). */
export const ticketQrPng = (webUrl: string, code: string): Promise<Buffer> =>
  QRCode.toBuffer(ticketUrl(webUrl, code), {
    type: 'png',
    width: 720,
    margin: 3,
    errorCorrectionLevel: 'M',
  });

export function createTicketsService(db: Db, webUrl: string) {
  async function load(rawCode: string) {
    const code = extractTicketCode(rawCode);
    const ticket = code ? await ticketsRepository(db).findByCode(code) : undefined;
    if (!ticket) throw notFound('Ticket');
    return ticket;
  }

  return {
    /** The ticket code itself is the bearer secret (50 bits of entropy), as in the QR link. */
    async view(rawCode: string): Promise<TicketViewDto> {
      const ticket = await load(rawCode);
      return {
        ticket: toTicketDto(ticket),
        eventId: ticket.event_id,
        eventTitle: ticket.event_title,
        category: ticket.event_category as EventCategory,
        venue: ticket.event_venue,
        startsAt: ticket.event_starts_at.toISOString(),
        posterUrl: mediaUrl(ticket.event_poster_id),
      };
    },

    /** PNG of the ticket's QR (download button, and the official WhatsApp API fetches it by URL). */
    async qrPng(rawCode: string): Promise<Buffer> {
      const ticket = await load(rawCode);
      return ticketQrPng(webUrl, ticket.code);
    },
  };
}

export type TicketsService = ReturnType<typeof createTicketsService>;
