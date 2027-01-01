import { sql } from 'kysely';
import type { Insertable } from 'kysely';
import type { Executor, ScanLogsTable } from '../../db/schema';

export interface ScanLogRow {
  id: string;
  code: string;
  mode: 'ENTRY' | 'EXIT';
  ok: boolean;
  reason: string | null;
  attendee_name: string | null;
  scanned_by_name: string;
  created_at: Date;
}

/** Entries, exits and refusals, over scan_logs aliased as `s`. */
export const scanCounts = [
  sql<number>`(count(*) filter (where s.ok and s.mode = 'ENTRY'))::int`.as('entries'),
  sql<number>`(count(*) filter (where s.ok and s.mode = 'EXIT'))::int`.as('exits'),
  sql<number>`(count(*) filter (where not s.ok))::int`.as('rejected'),
  sql<Date | null>`max(s.created_at)`.as('last_scan_at'),
] as const;

export const scanLogsRepository = (db: Executor) => ({
  async insert(values: Insertable<ScanLogsTable>): Promise<void> {
    await db.insertInto('scan_logs').values(values).execute();
  },

  /** Newest first; one person's scans when `staffId` is given. */
  forEvent(eventId: string, limit: number, offset = 0, staffId?: string): Promise<ScanLogRow[]> {
    let query = db
      .selectFrom('scan_logs as s')
      .innerJoin('users as u', 'u.id', 's.scanned_by')
      .leftJoin('tickets as t', 't.id', 's.ticket_id')
      .select([
        's.id',
        's.code',
        's.mode',
        's.ok',
        's.reason',
        's.created_at',
        't.attendee_name as attendee_name',
        'u.name as scanned_by_name',
      ])
      .where('s.event_id', '=', eventId)
      .orderBy('s.created_at', 'desc')
      .orderBy('s.id')
      .limit(limit)
      .offset(offset);
    if (staffId) query = query.where('s.scanned_by', '=', staffId);
    return query.execute();
  },

  async countForEvent(eventId: string, staffId?: string): Promise<number> {
    let query = db
      .selectFrom('scan_logs')
      .select(sql<number>`count(*)::int`.as('n'))
      .where('event_id', '=', eventId);
    if (staffId) query = query.where('scanned_by', '=', staffId);
    return (await query.executeTakeFirstOrThrow()).n;
  },

  /** What each person did at one event's gate. */
  staffForEvent(eventId: string) {
    return db
      .selectFrom('scan_logs as s')
      .innerJoin('users as u', 'u.id', 's.scanned_by')
      .select(['u.id', 'u.name', 'u.active', ...scanCounts])
      .where('s.event_id', '=', eventId)
      .groupBy(['u.id', 'u.name', 'u.active'])
      .orderBy('entries', 'desc')
      .execute();
  },

  async arrivedAt(eventId: string): Promise<number> {
    const row = await db
      .selectFrom('scan_logs')
      .select(sql<number>`count(distinct ticket_id)::int`.as('n'))
      .where('event_id', '=', eventId)
      .where('ok', '=', true)
      .where('mode', '=', 'ENTRY')
      .executeTakeFirstOrThrow();
    return row.n;
  },
});
