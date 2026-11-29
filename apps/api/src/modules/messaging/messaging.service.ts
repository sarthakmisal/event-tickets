import type { MessageDto } from '@et/shared';
import type { Db } from '../../db/schema';
import {
  WhatsAppRecipientError,
  WhatsAppUnavailableError,
} from '../../integrations/whatsapp/provider';
import type { WhatsAppProvider } from '../../integrations/whatsapp/provider';
import type { Clock } from '../../shared/clock';
import { notFound } from '../../shared/errors';
import type { Logger } from '../../shared/logger';
import type { Actor } from '../auth/actor';
import { organiserScope } from '../auth/actor';
import { ticketQrPng } from '../tickets/tickets.service';
import { messagesRepository } from './messages.repository';
import type { MessageRow } from './messages.repository';

export const MAX_ATTEMPTS = 5;
const BATCH_SIZE = 20;
const UNAVAILABLE_RETRY_MS = 60_000;
const backoffMs = (attempt: number) => 2 ** attempt * 60_000;

/** Text-only messages are one part; with tickets, one QR image per ticket (the first carries the text). */
const partCount = (m: MessageRow) => Math.max(1, m.ticket_codes.length);

const toDto = (m: MessageRow): MessageDto => ({
  id: m.id,
  parts: partCount(m),
  partsSent: m.parts_sent,
  bookingId: m.booking_id,
  toPhone: m.to_phone,
  body: m.body,
  status: m.status,
  attempts: m.attempts,
  lastError: m.last_error,
  createdAt: m.created_at.toISOString(),
  sentAt: m.sent_at?.toISOString() ?? null,
});

/** Outbox worker + read model. Messages are written by the booking flow, delivered here. */
export function createMessagingService(
  db: Db,
  provider: WhatsAppProvider,
  clock: Clock,
  log: Logger,
  webUrl: string,
) {
  const repo = messagesRepository(db);
  const base = webUrl.replace(/\/$/, '');

  /** Captions for each ticket image: who it is for, type and seat. */
  async function ticketCaptions(codes: string[]): Promise<Map<string, string>> {
    const rows = codes.length
      ? await db
          .selectFrom('tickets')
          .select(['code', 'attendee_name', 'tier_name', 'seat_label'])
          .where('code', 'in', codes)
          .execute()
      : [];
    return new Map(
      rows.map((t) => [
        t.code,
        [t.attendee_name, t.tier_name, t.seat_label].filter(Boolean).join(' · '),
      ]),
    );
  }

  /** Delivers the parts not yet sent, recording progress after each so a retry never repeats one. */
  async function deliver(message: MessageRow, senderKey: string | undefined): Promise<void> {
    const codes = message.ticket_codes;
    if (!codes.length) {
      await provider.send({ toPhone: message.to_phone, body: message.body, senderKey });
      return;
    }
    const captions = await ticketCaptions(codes);
    for (let i = message.parts_sent; i < codes.length; i += 1) {
      const code = codes[i]!;
      const label = `🎟 Ticket ${i + 1} of ${codes.length}: ${captions.get(code) ?? code}`;
      await provider.send({
        toPhone: message.to_phone,
        body: i === 0 ? `${message.body}\n\n${label}` : label,
        senderKey,
        image: {
          png: () => ticketQrPng(base, code),
          url: `${base}/api/public/tickets/${code}/qr.png`,
        },
      });
      await repo.markPartSent(message.id, i + 1);
    }
  }

  return {
    /** Sends every due message once; failures are retried with exponential backoff. */
    async processDue(): Promise<number> {
      const claimed = await repo.claimDue(clock(), BATCH_SIZE);
      for (const message of claimed) {
        try {
          const senderKey = await repo.organiserIdOf(message.booking_id);
          await deliver(message, senderKey);
          await repo.markSent(message.id, clock());
        } catch (err) {
          if (err instanceof WhatsAppUnavailableError) {
            // Not the message's fault (number not linked, daily cap): keep it queued, spend no attempt.
            await repo.markAttemptFailed(message.id, {
              attempts: message.attempts,
              status: 'QUEUED',
              nextAttemptAt: new Date(clock().getTime() + UNAVAILABLE_RETRY_MS),
              error: err.message,
            });
            continue;
          }
          const attempts = message.attempts + 1;
          // A number that is not on WhatsApp will never work: fail now instead of retrying for hours.
          const exhausted = attempts >= MAX_ATTEMPTS || err instanceof WhatsAppRecipientError;
          log.warn({ err, messageId: message.id, attempts }, 'whatsapp send failed');
          await repo.markAttemptFailed(message.id, {
            attempts,
            status: exhausted ? 'FAILED' : 'QUEUED',
            nextAttemptAt: new Date(clock().getTime() + backoffMs(attempts)),
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
      return claimed.length;
    },

    async list(actor: Actor): Promise<MessageDto[]> {
      return (await repo.list(organiserScope(actor), 100)).map(toDto);
    },

    async resend(actor: Actor, id: string): Promise<MessageDto> {
      const message = await repo.findScoped(id, organiserScope(actor));
      if (!message) throw notFound('Message');
      await repo.requeue(id, clock());
      const updated = await repo.findScoped(id, organiserScope(actor));
      return toDto(updated ?? message);
    },
  };
}

export type MessagingService = ReturnType<typeof createMessagingService>;
