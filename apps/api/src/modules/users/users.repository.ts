import { sql } from 'kysely';
import type { Insertable, Selectable, Updateable } from 'kysely';
import type { Role } from '@et/shared';
import type { Executor, UsersTable } from '../../db/schema';
import { scanCounts } from '../gate/scan-logs.repository';

export type UserRow = Selectable<UsersTable>;
export type UserWithOrg = UserRow & {
  organiser_name: string | null;
  organiser_active: boolean | null;
  organiser_commission_bps: number | null;
};

export type PersonRow = UserWithOrg & {
  entries: number;
  exits: number;
  rejected: number;
  last_scan_at: Date | null;
};

const withOrg = (db: Executor) =>
  db
    .selectFrom('users as u')
    .leftJoin('organisers as o', 'o.id', 'u.organiser_id')
    .selectAll('u')
    .select([
      'o.name as organiser_name',
      'o.active as organiser_active',
      'o.commission_bps as organiser_commission_bps',
    ]);

export const usersRepository = (db: Executor) => ({
  findById(id: string): Promise<UserWithOrg | undefined> {
    return withOrg(db).where('u.id', '=', id).executeTakeFirst();
  },

  findByEmailOrPhone(key: { email: string } | { phone: string }): Promise<UserWithOrg | undefined> {
    const query = withOrg(db);
    return (
      'email' in key
        ? query.where((eb) => eb(eb.fn('lower', ['u.email']), '=', key.email))
        : query.where('u.phone', '=', key.phone)
    ).executeTakeFirst();
  },

  existsByPhoneOrEmail(phone: string, email: string | null): Promise<boolean> {
    return db
      .selectFrom('users')
      .select('id')
      .where((eb) =>
        email
          ? eb.or([
              eb('phone', '=', phone),
              eb(eb.fn('lower', ['email']), '=', email.toLowerCase()),
            ])
          : eb('phone', '=', phone),
      )
      .executeTakeFirst()
      .then(Boolean);
  },

  insert(values: Insertable<UsersTable>): Promise<UserRow> {
    return db.insertInto('users').values(values).returningAll().executeTakeFirstOrThrow();
  },

  update(id: string, values: Updateable<UsersTable>): Promise<void> {
    return db
      .updateTable('users')
      .set(values)
      .where('id', '=', id)
      .execute()
      .then(() => undefined);
  },

  /** People with what they did at the gates, newest first. */
  listPeople(filter: { organiserId: string | null; roles: Role[] }): Promise<PersonRow[]> {
    let query = withOrg(db)
      .leftJoinLateral(
        (eb) =>
          eb
            .selectFrom('scan_logs as s')
            .select([...scanCounts])
            .whereRef('s.scanned_by', '=', 'u.id')
            .as('g'),
        (join) => join.onTrue(),
      )
      .select((eb) => [
        eb.fn.coalesce('g.entries', sql<number>`0`).as('entries'),
        eb.fn.coalesce('g.exits', sql<number>`0`).as('exits'),
        eb.fn.coalesce('g.rejected', sql<number>`0`).as('rejected'),
        'g.last_scan_at',
      ])
      .where('u.role', 'in', filter.roles)
      .orderBy('u.created_at', 'desc')
      .orderBy('u.id');
    if (filter.organiserId) query = query.where('u.organiser_id', '=', filter.organiserId);
    return query.execute();
  },
});

export type UsersRepository = ReturnType<typeof usersRepository>;
