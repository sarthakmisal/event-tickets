import { MAX_RESENDS, RESEND_GAP_MINUTES } from '@et/shared';
import type { MessageStatus } from '@et/shared';
import { sql } from 'kysely';
import type { Insertable, Selectable } from 'kysely';
import type { Executor, MessagesTable } from '../../db/schema';

export type MessageRow = Selectable<MessagesTable>;
/** `sender_key`: the number that should send it (null = the platform's). */
export type ClaimedMessage = MessageRow & { sender_key: string | null };

/** A claimed batch takes a minute or two with the pauses; anything longer is stuck. */
const STUCK_AFTER_MS = 10 * 60_000;

export const messagesRepository = (db: Executor) => ({
  /** Idempotent per (booking, template): a re-confirmed booking never sends twice. */
  async enqueue(values: Insertable<MessagesTable>): Promise<void> {
    await db
      .insertInto('messages')
      .values(values)
      .onConflict((oc) =>
        oc.columns(['booking_id', 'template']).where('booking_id', 'is not', null).doNothing(),
      )
      .execute();
  },

  /** The booking or event was cancelled: nothing that is still waiting may go out any more. */
  async dropPending(of: { eventId: string } | { bookingId: string }): Promise<void> {
    await db
      .deleteFrom('messages')
      .where('status', 'in', ['AWAITING', 'QUEUED'])
      .where('booking_id', 'in', (qb) =>
        'eventId' in of
          ? qb.selectFrom('bookings').select('id').where('event_id', '=', of.eventId)
          : qb.selectFrom('bookings').select('id').where('id', '=', of.bookingId),
      )
      .execute();
  },

  findForBooking(bookingId: string): Promise<MessageRow | undefined> {
    return db
      .selectFrom('messages')
      .selectAll()
      .where('booking_id', '=', bookingId)
      .where('template', '=', 'BOOKING_CONFIRMED')
      .executeTakeFirst();
  },

  /**
   * Claims due messages, at most `perSender` for each sending number, so one organiser with a long
   * queue never holds up the others. The outer status check is evaluated again on the locked row,
   * so two workers never claim the same message.
   */
  async claimDue(now: Date, perSender: number): Promise<ClaimedMessage[]> {
    const stuckBefore = new Date(now.getTime() - STUCK_AFTER_MS);
    const isDue = sql<boolean>`(
      (m.status = 'QUEUED' and m.next_attempt_at <= ${now})
      or (m.status = 'SENDING' and m.locked_at < ${stuckBefore})
    )`;
    const { rows } = await sql<ClaimedMessage>`
      with ranked as (
        select m.id, coalesce(m.reply_via, e.organiser_id::text) as sender_key,
          row_number() over (
            partition by coalesce(m.reply_via, e.organiser_id::text)
            order by m.next_attempt_at, m.created_at
          ) as place
        from messages m
        left join bookings b on b.id = m.booking_id
        left join events e on e.id = b.event_id
        where ${isDue}
      )
      update messages m set status = 'SENDING', locked_at = ${now}
      from ranked r
      where m.id = r.id and r.place <= ${perSender} and ${isDue}
      returning m.*, r.sender_key
    `.execute(db);
    return rows;
  },

  /**
   * A buyer asked for the tickets from their own WhatsApp. Works once per message (a repeat of the
   * same request does nothing), and the answer goes to the chat that asked.
   */
  async queueForRequest(code: string, jid: string, via: string, now: Date): Promise<boolean> {
    const result = await db
      .updateTable('messages')
      .set({
        status: 'QUEUED',
        attempts: 0,
        parts_sent: 0,
        next_attempt_at: now,
        last_error: null,
        reply_jid: jid,
        reply_via: via,
      })
      .where('request_code', '=', code)
      .where('booking_id', 'in', (qb) =>
        qb
          .selectFrom('bookings as b')
          .innerJoin('events as e', 'e.id', 'b.event_id')
          .select('b.id')
          .where('b.status', '=', 'PAID')
          .where('e.status', '!=', 'CANCELLED'),
      )
      .where('status', 'in', ['AWAITING', 'FAILED'])
      .executeTakeFirst();
    return Number(result.numUpdatedRows) === 1;
  },

  async markSent(id: string, now: Date): Promise<void> {
    await db
      .updateTable('messages')
      .set({ status: 'SENT', sent_at: now, locked_at: null, last_error: null })
      .where('id', '=', id)
      .execute();
  },

  async markAttemptFailed(
    id: string,
    patch: { attempts: number; status: 'QUEUED' | 'FAILED'; nextAttemptAt: Date; error: string },
  ): Promise<void> {
    await db
      .updateTable('messages')
      .set({
        status: patch.status,
        attempts: patch.attempts,
        next_attempt_at: patch.nextAttemptAt,
        last_error: patch.error.slice(0, 500),
        locked_at: null,
      })
      .where('id', '=', id)
      .execute();
  },

  /** Puts a message back in the queue (manual resend), within the resend limits. */
  async requeue(id: string, now: Date): Promise<boolean> {
    const before = new Date(now.getTime() - RESEND_GAP_MINUTES * 60_000);
    const result = await db
      .updateTable('messages')
      .set({
        status: 'QUEUED',
        attempts: 0,
        parts_sent: 0,
        next_attempt_at: now,
        last_error: null,
        resend_count: sql<number>`resend_count + 1`,
        last_resend_at: now,
      })
      .where('id', '=', id)
      .where('status', 'in', ['FAILED', 'SENT'])
      .where('resend_count', '<', MAX_RESENDS)
      .where((eb) => eb.or([eb('last_resend_at', 'is', null), eb('last_resend_at', '<=', before)]))
      .executeTakeFirst();
    return Number(result.numUpdatedRows) === 1;
  },

  findScoped(id: string, organiserId: string | null): Promise<MessageRow | undefined> {
    let query = db
      .selectFrom('messages as m')
      .leftJoin('bookings as b', 'b.id', 'm.booking_id')
      .leftJoin('events as e', 'e.id', 'b.event_id')
      .selectAll('m')
      .where('m.id', '=', id);
    if (organiserId) query = query.where('e.organiser_id', '=', organiserId);
    return query.executeTakeFirst();
  },

  list(organiserId: string | null, limit: number, offset: number): Promise<MessageRow[]> {
    let query = db
      .selectFrom('messages as m')
      .leftJoin('bookings as b', 'b.id', 'm.booking_id')
      .leftJoin('events as e', 'e.id', 'b.event_id')
      .selectAll('m')
      .orderBy('m.created_at', 'desc')
      .orderBy('m.id')
      .limit(limit)
      .offset(offset);
    if (organiserId) query = query.where('e.organiser_id', '=', organiserId);
    return query.execute();
  },

  async countByStatus(organiserId: string | null): Promise<Record<MessageStatus, number>> {
    let query = db
      .selectFrom('messages as m')
      .leftJoin('bookings as b', 'b.id', 'm.booking_id')
      .leftJoin('events as e', 'e.id', 'b.event_id')
      .select(['m.status', sql<number>`count(*)::int`.as('n')])
      .groupBy('m.status');
    if (organiserId) query = query.where('e.organiser_id', '=', organiserId);
    const counts = { AWAITING: 0, QUEUED: 0, SENDING: 0, SENT: 0, FAILED: 0 };
    for (const row of await query.execute()) counts[row.status] = row.n;
    return counts;
  },

  async countUndelivered(organiserId: string | null): Promise<number> {
    let query = db
      .selectFrom('messages as m')
      .leftJoin('bookings as b', 'b.id', 'm.booking_id')
      .leftJoin('events as e', 'e.id', 'b.event_id')
      .select(sql<number>`count(*)::int`.as('n'))
      .where('m.status', 'not in', ['SENT', 'AWAITING']);
    if (organiserId) query = query.where('e.organiser_id', '=', organiserId);
    return (await query.executeTakeFirstOrThrow()).n;
  },
});

export type MessagesRepository = ReturnType<typeof messagesRepository>;
