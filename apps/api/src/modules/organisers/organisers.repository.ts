import { sql } from 'kysely';
import type { Insertable, Selectable, Updateable } from 'kysely';
import type { EventSalesDto } from '@et/shared';
import type { Executor, OrganisersTable } from '../../db/schema';

export type OrganiserRow = Selectable<OrganisersTable>;
export type OrganiserWithCount = OrganiserRow & { event_count: number };

export const organisersRepository = (db: Executor) => ({
  list(): Promise<OrganiserWithCount[]> {
    return db
      .selectFrom('organisers as o')
      .selectAll('o')
      .select(
        sql<number>`(select count(*)::int from events e where e.organiser_id = o.id)`.as(
          'event_count',
        ),
      )
      .orderBy('o.created_at', 'desc')
      .execute();
  },

  findById(id: string): Promise<OrganiserRow | undefined> {
    return db.selectFrom('organisers').selectAll().where('id', '=', id).executeTakeFirst();
  },

  async totals(id: string): Promise<EventSalesDto & { ticketsSold: number }> {
    return db
      .selectFrom('bookings as b')
      .innerJoin('events as e', 'e.id', 'b.event_id')
      .select([
        sql<number>`count(*)::int`.as('paidBookings'),
        sql<number>`coalesce(sum(b.quantity), 0)::int`.as('ticketsSold'),
        sql<number>`coalesce(sum(b.amount_paise), 0)::bigint`.as('grossPaise'),
        sql<number>`coalesce(sum(b.amount_paise) filter (where b.source = 'CASH'), 0)::bigint`.as(
          'cashPaise',
        ),
        sql<number>`coalesce(sum(b.platform_fee_paise), 0)::bigint`.as('platformFeePaise'),
        sql<number>`coalesce(sum(b.organiser_share_paise), 0)::bigint`.as('organiserSharePaise'),
        sql<number>`coalesce(sum(b.charge_paise), 0)::bigint`.as('chargesPaise'),
      ])
      .where('e.organiser_id', '=', id)
      .where('b.status', '=', 'PAID')
      .executeTakeFirstOrThrow();
  },

  insert(values: Insertable<OrganisersTable>): Promise<OrganiserRow> {
    return db.insertInto('organisers').values(values).returningAll().executeTakeFirstOrThrow();
  },

  update(id: string, values: Updateable<OrganisersTable>): Promise<OrganiserRow | undefined> {
    return db
      .updateTable('organisers')
      .set(values)
      .where('id', '=', id)
      .returningAll()
      .executeTakeFirst();
  },
});

export type OrganisersRepository = ReturnType<typeof organisersRepository>;
