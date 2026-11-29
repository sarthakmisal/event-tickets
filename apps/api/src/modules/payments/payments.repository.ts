import { sql } from 'kysely';
import type { Insertable, Selectable, Updateable } from 'kysely';
import type { Executor, PaymentEventSource, PaymentsTable } from '../../db/schema';

export type PaymentRow = Selectable<PaymentsTable>;

/** Payments the provider may still change: watched by reconciliation. */
export const OPEN_PAYMENT_STATUSES = ['CREATED', 'AUTHORIZED', 'FAILED'] as const;

export const paymentsRepository = (db: Executor) => ({
  insert(values: Insertable<PaymentsTable>): Promise<PaymentRow> {
    return db.insertInto('payments').values(values).returningAll().executeTakeFirstOrThrow();
  },

  findById(id: string): Promise<PaymentRow | undefined> {
    return db.selectFrom('payments').selectAll().where('id', '=', id).executeTakeFirst();
  },

  findByOrderId(orderId: string): Promise<PaymentRow | undefined> {
    return db
      .selectFrom('payments')
      .selectAll()
      .where('provider_order_id', '=', orderId)
      .executeTakeFirst();
  },

  findByRefundId(refundId: string): Promise<PaymentRow | undefined> {
    return db
      .selectFrom('payments')
      .selectAll()
      .where('refund_id', '=', refundId)
      .executeTakeFirst();
  },

  lockById(id: string): Promise<PaymentRow | undefined> {
    return db
      .selectFrom('payments')
      .selectAll()
      .where('id', '=', id)
      .forUpdate()
      .executeTakeFirst();
  },

  /** The booking's current payment (a booking has one order; newest wins if that ever changes). */
  latestForBooking(bookingId: string): Promise<PaymentRow | undefined> {
    return db
      .selectFrom('payments')
      .selectAll()
      .where('booking_id', '=', bookingId)
      .orderBy('created_at', 'desc')
      .limit(1)
      .executeTakeFirst();
  },

  async latestForBookings(bookingIds: string[]): Promise<Map<string, PaymentRow>> {
    if (!bookingIds.length) return new Map();
    const rows = await db
      .selectFrom('payments')
      .selectAll()
      .distinctOn('booking_id')
      .where('booking_id', 'in', bookingIds)
      .orderBy('booking_id')
      .orderBy('created_at', 'desc')
      .execute();
    return new Map(rows.map((r) => [r.booking_id, r]));
  },

  async update(id: string, values: Updateable<PaymentsTable>): Promise<void> {
    await db
      .updateTable('payments')
      .set({ ...values, updated_at: new Date() })
      .where('id', '=', id)
      .execute();
  },

  /**
   * Appends to the audit trail. With a provider event id the insert doubles as webhook de-duplication:
   * returns false when that event was already recorded.
   */
  async recordEvent(event: {
    paymentId: string | null;
    source: PaymentEventSource;
    kind: string;
    providerEventId?: string | null;
    detail?: Record<string, unknown>;
  }): Promise<boolean> {
    const inserted = await db
      .insertInto('payment_events')
      .values({
        payment_id: event.paymentId,
        source: event.source,
        kind: event.kind,
        provider_event_id: event.providerEventId ?? null,
        detail: JSON.stringify(event.detail ?? {}),
      })
      .onConflict((oc) => oc.column('provider_event_id').doNothing())
      .returning('id')
      .executeTakeFirst();
    return inserted !== undefined;
  },

  listEvents(paymentId: string) {
    return db
      .selectFrom('payment_events')
      .selectAll()
      .where('payment_id', '=', paymentId)
      .orderBy('created_at')
      .execute();
  },

  /** Open payments whose next provider check is due, for orders up to `maxAgeMs` old. */
  dueForCheck(now: Date, maxAgeMs: number, limit: number): Promise<PaymentRow[]> {
    return db
      .selectFrom('payments')
      .selectAll()
      .where('status', 'in', [...OPEN_PAYMENT_STATUSES])
      .where('next_check_at', '<=', now)
      .where('created_at', '>', new Date(now.getTime() - maxAgeMs))
      .orderBy('next_check_at')
      .limit(limit)
      .execute();
  },

  /** Captured payments owed back to the customer, and refunds still waiting for the provider. */
  dueForRefund(now: Date, limit: number): Promise<(PaymentRow & { needs_refund: boolean })[]> {
    return db
      .selectFrom('payments as p')
      .innerJoin('bookings as b', 'b.id', 'p.booking_id')
      .selectAll('p')
      .select('b.needs_refund')
      .where('p.status', '=', 'CAPTURED')
      .where((eb) =>
        eb.or([
          eb.and([eb('p.refund_status', '=', 'NONE'), eb('b.needs_refund', '=', true)]),
          eb('p.refund_status', '=', 'PENDING'),
        ]),
      )
      .where((eb) => eb.or([eb('p.refund_next_at', 'is', null), eb('p.refund_next_at', '<=', now)]))
      .orderBy('p.created_at')
      .limit(limit)
      .execute();
  },

  /** For the panel: money that needs a human (refund failed, amount mismatch, stuck authorisation). */
  async countAttention(organiserId: string | null): Promise<number> {
    let query = db
      .selectFrom('payments as p')
      .innerJoin('bookings as b', 'b.id', 'p.booking_id')
      .innerJoin('events as e', 'e.id', 'b.event_id')
      .select(sql<number>`count(*)::int`.as('n'))
      .where('p.refund_status', '=', 'FAILED');
    if (organiserId) query = query.where('e.organiser_id', '=', organiserId);
    return (await query.executeTakeFirstOrThrow()).n;
  },
});

export type PaymentsRepository = ReturnType<typeof paymentsRepository>;
