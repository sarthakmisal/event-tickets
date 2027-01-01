import { sql } from 'kysely';
import type { Insertable, Selectable, Updateable } from 'kysely';
import type { EventStatus } from '@et/shared';
import type { EventsTable, Executor } from '../../db/schema';

export type EventRow = Selectable<EventsTable>;
export type EventWithCounts = EventRow & {
  organiser_name: string;
  sold: number;
  held: number;
  inside: number;
  organiser_active: boolean;
  paid_bookings: number;
  gross_paise: number;
  cash_paise: number;
  fee_paise: number;
  share_paise: number;
  charges_paise: number;
};

const withCounts = (db: Executor, now: Date) =>
  db
    .selectFrom('events as e')
    .innerJoin('organisers as o', 'o.id', 'e.organiser_id')
    // One pass over the event's paid bookings for every money figure.
    .leftJoinLateral(
      (eb) =>
        eb
          .selectFrom('bookings as p')
          .select([
            sql<number>`count(*)::int`.as('paid_bookings'),
            sql<number>`coalesce(sum(p.amount_paise), 0)::bigint`.as('gross_paise'),
            sql<number>`coalesce(sum(p.amount_paise) filter (where p.source = 'CASH'), 0)::bigint`.as(
              'cash_paise',
            ),
            sql<number>`coalesce(sum(p.platform_fee_paise), 0)::bigint`.as('fee_paise'),
            sql<number>`coalesce(sum(p.organiser_share_paise), 0)::bigint`.as('share_paise'),
            sql<number>`coalesce(sum(p.charge_paise), 0)::bigint`.as('charges_paise'),
          ])
          .whereRef('p.event_id', '=', 'e.id')
          .where('p.status', '=', 'PAID')
          .as('m'),
      (join) => join.onTrue(),
    )
    .selectAll('e')
    .select((eb) => [
      eb.fn.coalesce('m.paid_bookings', sql<number>`0`).as('paid_bookings'),
      eb.fn.coalesce('m.gross_paise', sql<number>`0`).as('gross_paise'),
      eb.fn.coalesce('m.cash_paise', sql<number>`0`).as('cash_paise'),
      eb.fn.coalesce('m.fee_paise', sql<number>`0`).as('fee_paise'),
      eb.fn.coalesce('m.share_paise', sql<number>`0`).as('share_paise'),
      eb.fn.coalesce('m.charges_paise', sql<number>`0`).as('charges_paise'),
    ])
    .select([
      'o.name as organiser_name',
      'o.active as organiser_active',
      sql<number>`coalesce((select sum(b.quantity) from bookings b where b.event_id = e.id and b.status = 'PAID'), 0)::int`.as(
        'sold',
      ),
      sql<number>`coalesce((select sum(b.quantity) from bookings b where b.event_id = e.id and b.status = 'PENDING' and b.hold_expires_at > ${now}), 0)::int`.as(
        'held',
      ),
      sql<number>`(select count(*) from tickets t where t.event_id = e.id and t.state = 'INSIDE')::int`.as(
        'inside',
      ),
    ]);

export interface EventFilter {
  organiserId: string | null;
  statuses?: EventStatus[];
  /** One page; everything when left out. */
  limit?: number;
  offset?: number;
}

export const eventsRepository = (db: Executor) => ({
  list(filter: EventFilter, now: Date): Promise<EventWithCounts[]> {
    let query = withCounts(db, now).orderBy('e.starts_at', 'desc');
    if (filter.organiserId) query = query.where('e.organiser_id', '=', filter.organiserId);
    if (filter.statuses) query = query.where('e.status', 'in', filter.statuses);
    if (filter.limit !== undefined) {
      query = query
        .orderBy('e.id')
        .limit(filter.limit)
        .offset(filter.offset ?? 0);
    }
    return query.execute();
  },

  async count(organiserId: string | null): Promise<number> {
    let query = db.selectFrom('events').select(sql<number>`count(*)::int`.as('n'));
    if (organiserId) query = query.where('organiser_id', '=', organiserId);
    return (await query.executeTakeFirstOrThrow()).n;
  },

  /** Names for a filter list: no counts, no seat maps. */
  options(organiserId: string | null): Promise<{ id: string; title: string; starts_at: Date }[]> {
    let query = db
      .selectFrom('events')
      .select(['id', 'title', 'starts_at'])
      .orderBy('starts_at', 'desc')
      .limit(500);
    if (organiserId) query = query.where('organiser_id', '=', organiserId);
    return query.execute();
  },

  findWithCounts(id: string, now: Date): Promise<EventWithCounts | undefined> {
    return withCounts(db, now).where('e.id', '=', id).executeTakeFirst();
  },

  findById(id: string): Promise<EventRow | undefined> {
    return db.selectFrom('events').selectAll().where('id', '=', id).executeTakeFirst();
  },

  /** Row-locks the event; serialises concurrent bookings so seats are never oversold. */
  lockById(id: string): Promise<EventRow | undefined> {
    return db.selectFrom('events').selectAll().where('id', '=', id).forUpdate().executeTakeFirst();
  },

  insert(values: Insertable<EventsTable>): Promise<EventRow> {
    return db.insertInto('events').values(values).returningAll().executeTakeFirstOrThrow();
  },

  update(id: string, values: Updateable<EventsTable>): Promise<void> {
    return db
      .updateTable('events')
      .set({ ...values, updated_at: new Date() })
      .where('id', '=', id)
      .execute()
      .then(() => undefined);
  },
});

export type EventsRepository = ReturnType<typeof eventsRepository>;
