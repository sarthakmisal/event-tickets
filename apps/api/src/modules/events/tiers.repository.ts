import { sql } from 'kysely';
import type { Insertable, Selectable } from 'kysely';
import type { BookingLinesTable, Executor, TicketTiersTable } from '../../db/schema';

export type TierRow = Selectable<TicketTiersTable>;
export type LineRow = Selectable<BookingLinesTable>;

/** Tickets of one type that are paid, or held by a booking whose payment window is still open. */
export interface TierUsage {
  sold: number;
  held: number;
}

/** A line counts while its booking is PAID, or PENDING with a live hold. */
const liveLine = (now: Date) =>
  sql<boolean>`(b.status = 'PAID' or (b.status = 'PENDING' and b.hold_expires_at > ${now}))`;

export const tiersRepository = (db: Executor) => ({
  /** Active ticket types of these events, in display order. */
  async listForEvents(eventIds: string[]): Promise<Map<string, TierRow[]>> {
    const map = new Map<string, TierRow[]>();
    if (!eventIds.length) return map;
    const rows = await db
      .selectFrom('ticket_tiers')
      .selectAll()
      .where('event_id', 'in', eventIds)
      .where('archived', '=', false)
      .orderBy('sort_order')
      .orderBy('created_at')
      .execute();
    for (const row of rows) map.set(row.event_id, [...(map.get(row.event_id) ?? []), row]);
    return map;
  },

  findForEvent(eventId: string, includeArchived = false): Promise<TierRow[]> {
    let query = db
      .selectFrom('ticket_tiers')
      .selectAll()
      .where('event_id', '=', eventId)
      .orderBy('sort_order')
      .orderBy('created_at');
    if (!includeArchived) query = query.where('archived', '=', false);
    return query.execute();
  },

  /** tier id -> usage, for every tier of these events. */
  async usage(eventIds: string[], now: Date): Promise<Map<string, TierUsage>> {
    const map = new Map<string, TierUsage>();
    if (!eventIds.length) return map;
    const rows = await db
      .selectFrom('booking_lines as l')
      .innerJoin('bookings as b', 'b.id', 'l.booking_id')
      .select([
        'l.tier_id',
        sql<number>`count(*) filter (where b.status = 'PAID')::int`.as('sold'),
        sql<number>`count(*) filter (where b.status = 'PENDING' and b.hold_expires_at > ${now})::int`.as(
          'held',
        ),
      ])
      .where('l.event_id', 'in', eventIds)
      .groupBy('l.tier_id')
      .execute();
    for (const r of rows) map.set(r.tier_id, { sold: r.sold, held: r.held });
    return map;
  },

  /** Seats that cannot be sold right now (optionally ignoring one booking's own seats). */
  async takenSeats(
    eventId: string,
    now: Date,
    exceptBookingId?: string,
  ): Promise<{ sold: string[]; held: string[] }> {
    let query = db
      .selectFrom('booking_lines as l')
      .innerJoin('bookings as b', 'b.id', 'l.booking_id')
      .select(['l.seat_key', 'b.status'])
      .where('l.event_id', '=', eventId)
      .where('l.seat_key', 'is not', null)
      .where(liveLine(now));
    if (exceptBookingId) query = query.where('l.booking_id', '!=', exceptBookingId);
    const rows = await query.execute();
    return {
      sold: rows.filter((r) => r.status === 'PAID').map((r) => r.seat_key!),
      held: rows.filter((r) => r.status !== 'PAID').map((r) => r.seat_key!),
    };
  },

  /** Tier ids that any booking line has ever used (those can only be archived, not deleted). */
  async usedTierIds(eventId: string): Promise<Set<string>> {
    const rows = await db
      .selectFrom('booking_lines')
      .select('tier_id')
      .distinct()
      .where('event_id', '=', eventId)
      .execute();
    return new Set(rows.map((r) => r.tier_id));
  },

  async upsert(values: Insertable<TicketTiersTable> & { id: string }): Promise<void> {
    await db
      .insertInto('ticket_tiers')
      .values(values)
      .onConflict((oc) =>
        oc.column('id').doUpdateSet({
          name: values.name,
          price_paise: values.price_paise,
          color: values.color,
          capacity: values.capacity ?? null,
          sort_order: values.sort_order,
          archived: false,
        }),
      )
      .execute();
  },

  async idsOwnedElsewhere(ids: string[], eventId: string): Promise<boolean> {
    if (!ids.length) return false;
    const row = await db
      .selectFrom('ticket_tiers')
      .select('id')
      .where('id', 'in', ids)
      .where('event_id', '!=', eventId)
      .executeTakeFirst();
    return row !== undefined;
  },

  async removeOthers(eventId: string, keep: string[], used: Set<string>): Promise<void> {
    const stale = (await this.findForEvent(eventId, true)).filter((t) => !keep.includes(t.id));
    for (const tier of stale) {
      if (used.has(tier.id)) {
        await db
          .updateTable('ticket_tiers')
          .set({ archived: true })
          .where('id', '=', tier.id)
          .execute();
      } else {
        await db.deleteFrom('ticket_tiers').where('id', '=', tier.id).execute();
      }
    }
  },
});

export const linesRepository = (db: Executor) => ({
  async insertMany(rows: Insertable<BookingLinesTable>[]): Promise<void> {
    if (rows.length) await db.insertInto('booking_lines').values(rows).execute();
  },

  async listByBookingIds(bookingIds: string[]): Promise<Map<string, LineRow[]>> {
    const map = new Map<string, LineRow[]>();
    if (!bookingIds.length) return map;
    const rows = await db
      .selectFrom('booking_lines')
      .selectAll()
      .where('booking_id', 'in', bookingIds)
      .orderBy('position')
      .execute();
    for (const row of rows) map.set(row.booking_id, [...(map.get(row.booking_id) ?? []), row]);
    return map;
  },
});
