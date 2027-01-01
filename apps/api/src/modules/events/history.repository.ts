import { sql } from 'kysely';
import type { EventChangeDto } from '@et/shared';
import type { EventChange, Executor } from '../../db/schema';
import type { Actor } from '../auth/actor';

export type HistoryAction =
  | 'CREATED'
  | 'EDITED'
  | 'TICKETS_CHANGED'
  | 'PUBLISHED'
  | 'UNPUBLISHED'
  | 'CANCEL_REQUESTED'
  | 'CANCEL_REQUEST_CLOSED'
  | 'CANCELLED'
  | 'CASH_SALE_CANCELLED';

/** Append-only record of what was done to an event. Written in the same transaction as the change. */
export const historyRepository = (db: Executor) => ({
  async add(
    eventId: string,
    actor: Actor,
    action: HistoryAction,
    changes: EventChange[] = [],
  ): Promise<void> {
    await db
      .insertInto('event_changes')
      .values({ event_id: eventId, actor_id: actor.id, action, changes: JSON.stringify(changes) })
      .execute();
  },

  async list(eventId: string, limit: number): Promise<EventChangeDto[]> {
    const rows = await db
      .selectFrom('event_changes as c')
      .innerJoin('users as u', 'u.id', 'c.actor_id')
      .select(['c.id', 'c.action', 'c.changes', 'c.created_at', 'u.name as actor_name'])
      .where('c.event_id', '=', eventId)
      .orderBy('c.created_at', 'desc')
      .orderBy(sql`c.id`)
      .limit(limit)
      .execute();
    return rows.map((r) => ({
      id: r.id,
      actorName: r.actor_name,
      action: r.action,
      changes: r.changes,
      createdAt: r.created_at.toISOString(),
    }));
  },
});
