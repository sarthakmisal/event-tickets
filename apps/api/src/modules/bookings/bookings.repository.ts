import { sql } from 'kysely';
import type { Insertable, Selectable, Updateable } from 'kysely';
import type { BookingsTable, Executor } from '../../db/schema';
import { likeText } from '../../shared/paging';

export type BookingRow = Selectable<BookingsTable>;
export type BookingWithEvent = BookingRow & { event_title: string; organiser_id: string };

const withEvent = (db: Executor) =>
  db
    .selectFrom('bookings as b')
    .innerJoin('events as e', 'e.id', 'b.event_id')
    .selectAll('b')
    .select(['e.title as event_title', 'e.organiser_id as organiser_id']);

export interface BookingFilter {
  organiserId: string | null;
  eventId?: string;
  /** Part of a name, a phone number or a ticket code. */
  search?: string;
}

/** Conditions shared by a page of bookings and its total. */
function matching(filter: BookingFilter) {
  const { organiserId, eventId, search } = filter;
  const parts = [sql<boolean>`true`];
  if (organiserId) parts.push(sql<boolean>`e.organiser_id = ${organiserId}`);
  if (eventId) parts.push(sql<boolean>`b.event_id = ${eventId}`);
  if (search) {
    const text = likeText(search);
    const digits = search.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
    const phone =
      digits.length >= 3 ? sql<boolean>`or b.customer_phone like ${likeText(digits)}` : sql``;
    parts.push(sql<boolean>`(b.customer_name ilike ${text} ${phone} or exists (
      select 1 from tickets t where t.booking_id = b.id and t.code = ${search.toUpperCase()}))`);
  }
  return sql<boolean>`${sql.join(parts, sql` and `)}`;
}

export const bookingsRepository = (db: Executor) => ({
  insert(values: Insertable<BookingsTable>): Promise<BookingRow> {
    return db.insertInto('bookings').values(values).returningAll().executeTakeFirstOrThrow();
  },

  update(id: string, values: Updateable<BookingsTable>): Promise<void> {
    return db
      .updateTable('bookings')
      .set(values)
      .where('id', '=', id)
      .execute()
      .then(() => undefined);
  },

  findById(id: string): Promise<BookingWithEvent | undefined> {
    return withEvent(db).where('b.id', '=', id).executeTakeFirst();
  },

  /** Row-locks the booking for the rest of the transaction. */
  lockById(id: string): Promise<BookingRow | undefined> {
    return db
      .selectFrom('bookings')
      .selectAll()
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
  },

  list(filter: BookingFilter, limit?: number, offset = 0): Promise<BookingWithEvent[]> {
    let query = withEvent(db)
      .where(matching(filter))
      .orderBy('b.created_at', 'desc')
      .orderBy('b.id');
    if (limit !== undefined) query = query.limit(limit).offset(offset);
    return query.execute();
  },

  async count(filter: BookingFilter): Promise<number> {
    const row = await db
      .selectFrom('bookings as b')
      .innerJoin('events as e', 'e.id', 'b.event_id')
      .select(sql<number>`count(*)::int`.as('n'))
      .where(matching(filter))
      .executeTakeFirstOrThrow();
    return row.n;
  },

  /** Counts one ticket email against the booking's limit. False when it is used up. */
  async takeTicketEmail(id: string, limit: number): Promise<boolean> {
    const result = await db
      .updateTable('bookings')
      .set({ ticket_emails: sql<number>`ticket_emails + 1` })
      .where('id', '=', id)
      .where('ticket_emails', '<', limit)
      .executeTakeFirst();
    return Number(result.numUpdatedRows) === 1;
  },

  async returnTicketEmail(id: string): Promise<void> {
    await db
      .updateTable('bookings')
      .set({ ticket_emails: sql<number>`greatest(ticket_emails - 1, 0)` })
      .where('id', '=', id)
      .execute();
  },

  /** Seats taken by paid bookings and by pending bookings whose hold is still running. */
  async occupancy(eventId: string, now: Date): Promise<{ sold: number; held: number }> {
    const row = await db
      .selectFrom('bookings')
      .select([
        sql<number>`coalesce(sum(quantity) filter (where status = 'PAID'), 0)::int`.as('sold'),
        sql<number>`coalesce(sum(quantity) filter (where status = 'PENDING' and hold_expires_at > ${now}), 0)::int`.as(
          'held',
        ),
      ])
      .where('event_id', '=', eventId)
      .executeTakeFirstOrThrow();
    return row;
  },

  async expireStaleHolds(now: Date): Promise<number> {
    const result = await db
      .updateTable('bookings')
      .set({ status: 'EXPIRED' })
      .where('status', '=', 'PENDING')
      .where('hold_expires_at', '<=', now)
      .executeTakeFirst();
    return Number(result.numUpdatedRows);
  },

  /**
   * Event cancelled: refund-flag paid bookings, drop pending ones. Cash never reached the platform, so
   * those bookings are simply cancelled and the buyer gets the cash back from the organiser.
   */
  async cancelForEvent(eventId: string): Promise<void> {
    await db
      .updateTable('bookings')
      .set({ needs_refund: true, status: 'CANCELLED' })
      .where('event_id', '=', eventId)
      .where('status', '=', 'PAID')
      .where('source', '=', 'CASH')
      .execute();
    await db
      .updateTable('bookings')
      .set({ needs_refund: true })
      .where('event_id', '=', eventId)
      .where('status', '=', 'PAID')
      .execute();
    await db
      .updateTable('bookings')
      .set({ status: 'CANCELLED', hold_expires_at: null })
      .where('event_id', '=', eventId)
      .where('status', '=', 'PENDING')
      .execute();
  },
});

export type BookingsRepository = ReturnType<typeof bookingsRepository>;
