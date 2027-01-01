import { MAX_RESENDS, PAGE_SIZE, RESEND_GAP_MINUTES } from '@et/shared';
import type { MessageDto, MessagePage } from '@et/shared';
import type { Db } from '../../db/schema';
import {
  WhatsAppRecipientError,
  WhatsAppUnavailableError,
} from '../../integrations/whatsapp/provider';
import type { WhatsAppProvider } from '../../integrations/whatsapp/provider';
import type { Clock } from '../../shared/clock';
import { AppError, notFound } from '../../shared/errors';
import { offsetOf, pageInfo } from '../../shared/paging';
import type { Logger } from '../../shared/logger';
import type { Actor } from '../auth/actor';
import { organiserScope } from '../auth/actor';
import { ticketQrPng } from '../tickets/tickets.service';
import { messagesRepository } from './messages.repository';
import type { ClaimedMessage, MessageRow } from './messages.repository';

export const MAX_ATTEMPTS = 5;
/** Per sending number and round; see claimDue. */
const BATCH_PER_SENDER = 5;
const UNAVAILABLE_RETRY_MS = 60_000;
const backoffMs = (attempt: number) => 2 ** attempt * 60_000;

const toDto = (m: MessageRow): MessageDto => ({
  id: m.id,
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

  /**
   * One message per booking: a single ticket carries its QR, several are one text whose link shows
   * them all. Fewer messages is the most effective way to keep a number in good standing.
   */
  async function deliver(message: ClaimedMessage): Promise<void> {
    if (message.parts_sent > 0) return; // begun by an older version; its first part had everything
    const [code, ...more] = message.ticket_codes;
    await provider.send({
      toPhone: message.to_phone,
      body: message.body,
      senderKey: message.sender_key ?? undefined,
      replyJid: message.reply_jid ?? undefined,
      ...(code &&
        !more.length && {
          image: {
            png: () => ticketQrPng(base, code),
            url: `${base}/api/public/tickets/${code}/qr.png`,
          },
        }),
    });
  }

  async function process(message: ClaimedMessage): Promise<void> {
    try {
      await deliver(message);
      await repo.markSent(message.id, clock());
    } catch (err) {
      if (err instanceof WhatsAppUnavailableError) {
        // Not the message's fault (number not linked, daily limit): keep it queued, spend no attempt.
        await repo.markAttemptFailed(message.id, {
          attempts: message.attempts,
          status: 'QUEUED',
          nextAttemptAt: new Date(clock().getTime() + UNAVAILABLE_RETRY_MS),
          error: err.message,
        });
        return;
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

  return {
    /** Sends every due message once; numbers work side by side, each at its own pace. */
    async processDue(): Promise<number> {
      let total = 0;
      for (;;) {
        const claimed = await repo.claimDue(clock(), BATCH_PER_SENDER);
        if (!claimed.length) return total;
        total += claimed.length;
        const bySender = new Map<string | null, ClaimedMessage[]>();
        for (const m of claimed)
          bySender.set(m.sender_key, [...(bySender.get(m.sender_key) ?? []), m]);
        await Promise.all(
          [...bySender.values()].map(async (batch) => {
            for (const message of batch) await process(message);
          }),
        );
      }
    },

    /** A buyer wrote to one of our numbers asking for their tickets. */
    async handleTicketRequest(via: string, jid: string, code: string): Promise<void> {
      const queued = await repo.queueForRequest(code, jid, via, clock());
      log.info({ queued }, 'ticket request on whatsapp');
    },

    async list(actor: Actor, page: number): Promise<MessagePage> {
      const scope = organiserScope(actor);
      const [rows, counts] = await Promise.all([
        repo.list(scope, PAGE_SIZE, offsetOf(page)),
        repo.countByStatus(scope),
      ]);
      const total = Object.values(counts).reduce((n, c) => n + c, 0);
      return { messages: rows.map(toDto), counts, ...pageInfo(total, page) };
    },

    async resend(actor: Actor, id: string): Promise<MessageDto> {
      const message = await repo.findScoped(id, organiserScope(actor));
      if (!message) throw notFound('Message');
      if (message.status === 'FAILED' || message.status === 'SENT') {
        if (message.resend_count >= MAX_RESENDS) {
          throw new AppError(
            429,
            'RATE_LIMITED',
            `Already resent ${MAX_RESENDS} times. Share the booking link with the customer instead`,
          );
        }
        if (!(await repo.requeue(id, clock()))) {
          throw new AppError(
            429,
            'RATE_LIMITED',
            `Resent just now. Wait ${RESEND_GAP_MINUTES} minutes before trying again`,
          );
        }
      }
      const updated = await repo.findScoped(id, organiserScope(actor));
      return toDto(updated ?? message);
    },
  };
}

export type MessagingService = ReturnType<typeof createMessagingService>;
