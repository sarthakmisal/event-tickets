import { sql } from 'kysely';
import type { Insertable, Updateable } from 'kysely';
import { addDays, isEventOver, PAYOUT_DAYS, payoutFee } from '@et/shared';
import type { EventBalanceDto, PayoutDto, PayoutRates, PayoutRequestDto } from '@et/shared';
import type { Executor, PayoutRequestsTable, PayoutsTable } from '../../db/schema';

/**
 * The balance of each event, worked out from its bookings and payouts every time:
 *
 *   due = organiser's share of money collected online
 *       - commission on cash the organiser collected
 *       - paid to the organiser + received from the organiser
 *
 * Bookings waiting for a refund are left out: that money goes back to the buyer.
 */
const balances = (organiserId: string | null, eventId?: string) => sql`
  select e.id as event_id, e.title, e.starts_at, e.ends_at, e.organiser_id, o.name as organiser_name,
    coalesce(s.online_share, 0) as online_share,
    coalesce(s.cash_fee, 0) as cash_fee,
    coalesce(p.settled, 0) as settled,
    coalesce(s.online_share, 0) - coalesce(s.cash_fee, 0) - coalesce(p.settled, 0) as due
  from events e
  join organisers o on o.id = e.organiser_id
  left join lateral (
    select
      sum(b.organiser_share_paise) filter (where b.source = 'ONLINE') as online_share,
      sum(b.platform_fee_paise) filter (where b.source = 'CASH') as cash_fee,
      count(*) as n
    from bookings b where b.event_id = e.id and b.status = 'PAID' and b.amount_paise > 0
      and not b.needs_refund
  ) s on true
  left join lateral (
    select sum(case when x.direction = 'TO_ORGANISER' then x.amount_paise else -x.amount_paise end) as settled,
      count(*) as n
    from payouts x where x.event_id = e.id and x.voided_at is null
  ) p on true
  where (s.n > 0 or p.n > 0)
    ${organiserId ? sql`and e.organiser_id = ${organiserId}` : sql``}
    ${eventId ? sql`and e.id = ${eventId}` : sql``}
`;

interface BalanceRow {
  event_id: string;
  title: string;
  starts_at: Date;
  ends_at: Date | null;
  organiser_id: string;
  organiser_name: string;
  online_share: string;
  cash_fee: string;
  settled: string;
  due: string;
}

/** Sums of bigints arrive as text; amounts here stay far below 2^53. */
const toBalance = (
  r: BalanceRow,
  now: Date,
  request: PayoutRequestDto | null,
): EventBalanceDto => ({
  eventId: r.event_id,
  eventTitle: r.title,
  organiserId: r.organiser_id,
  organiserName: r.organiser_name,
  startsAt: r.starts_at.toISOString(),
  onlineSharePaise: Number(r.online_share),
  cashCommissionPaise: Number(r.cash_fee),
  settledPaise: Number(r.settled),
  duePaise: Number(r.due),
  over: isEventOver(r.starts_at, r.ends_at, now),
  request,
});

const requests = (db: Executor) =>
  db
    .selectFrom('payout_requests as r')
    .innerJoin('events as e', 'e.id', 'r.event_id')
    .innerJoin('organisers as o', 'o.id', 'r.organiser_id')
    .innerJoin('users as u', 'u.id', 'r.requested_by')
    .selectAll('r')
    .select([
      'e.title as event_title',
      'o.name as organiser_name',
      'u.name as requested_by_name',
      sql<string>`to_char(r.requested_on, 'YYYY-MM-DD')`.as('requested_day'),
    ]);
export type RequestRow = Awaited<
  ReturnType<ReturnType<typeof requests>['executeTakeFirstOrThrow']>
>;

export const ratesOf = (r: { same_day_bps: number; next_day_bps: number }): PayoutRates => ({
  sameDayBps: r.same_day_bps,
  nextDayBps: r.next_day_bps,
});

const toRequest = (r: RequestRow): PayoutRequestDto => ({
  id: r.id,
  eventId: r.event_id,
  eventTitle: r.event_title,
  organiserName: r.organiser_name,
  speed: r.speed,
  amountPaise: r.amount_paise,
  feePaise: payoutFee(r.amount_paise, r.speed, ratesOf(r)),
  rates: ratesOf(r),
  payTo: r.pay_to,
  status: r.status,
  requestedOn: r.requested_day,
  dueOn: addDays(r.requested_day, PAYOUT_DAYS[r.speed]),
  requestedBy: r.requested_by_name,
  declineReason: r.decline_reason,
  createdAt: r.created_at.toISOString(),
});

export const payoutsRepository = (db: Executor) => ({
  async balancePage(organiserId: string | null, limit: number, offset: number, now: Date) {
    const { rows } = await sql<BalanceRow>`
      select * from (${balances(organiserId)}) t
      order by (due <> 0) desc, starts_at desc, event_id
      limit ${limit} offset ${offset}
    `.execute(db);
    const totals = await sql<{ n: number; to_pay: string; to_receive: string }>`
      select count(*)::int as n,
        coalesce(sum(due) filter (where due > 0), 0) as to_pay,
        coalesce(-sum(due) filter (where due < 0), 0) as to_receive
      from (${balances(organiserId)}) t
    `.execute(db);
    const t = totals.rows[0]!;
    const open = rows.length
      ? await requests(db)
          .where('r.status', '=', 'PENDING')
          .where(
            'r.event_id',
            'in',
            rows.map((r) => r.event_id),
          )
          .execute()
      : [];
    const byEvent = new Map(open.map((r) => [r.event_id, toRequest(r)]));
    return {
      balances: rows.map((r) => toBalance(r, now, byEvent.get(r.event_id) ?? null)),
      total: t.n,
      toPayPaise: Number(t.to_pay),
      toReceivePaise: Number(t.to_receive),
    };
  },

  async dueForEvent(eventId: string): Promise<number> {
    const { rows } = await sql<BalanceRow>`${balances(null, eventId)}`.execute(db);
    return rows[0] ? Number(rows[0].due) : 0;
  },

  async insert(values: Insertable<PayoutsTable>): Promise<string> {
    const row = await db
      .insertInto('payouts')
      .values(values)
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  },

  /** Marks a wrong entry as void. The row itself always stays. */
  async void(id: string, by: string): Promise<boolean> {
    const result = await db
      .updateTable('payouts')
      .set({ voided_at: sql<Date>`now()`, voided_by: by })
      .where('id', '=', id)
      .where('voided_at', 'is', null)
      .executeTakeFirst();
    return Number(result.numUpdatedRows) === 1;
  },

  async page(organiserId: string | null, limit: number, offset: number) {
    let query = db
      .selectFrom('payouts as p')
      .innerJoin('events as e', 'e.id', 'p.event_id')
      .innerJoin('organisers as o', 'o.id', 'p.organiser_id')
      .innerJoin('users as u', 'u.id', 'p.created_by')
      .selectAll('p')
      .select([
        'e.title as event_title',
        'o.name as organiser_name',
        'u.name as created_by_name',
        // A calendar day has no time zone: read it as text so it can never shift.
        sql<string>`to_char(p.paid_on, 'YYYY-MM-DD')`.as('paid_day'),
        sql<number>`(count(*) over ())::int`.as('total'),
      ])
      .orderBy('p.created_at', 'desc')
      .orderBy('p.id')
      .limit(limit)
      .offset(offset);
    if (organiserId) query = query.where('p.organiser_id', '=', organiserId);
    const rows = await query.execute();
    const payouts: PayoutDto[] = rows.map((r) => ({
      id: r.id,
      eventId: r.event_id,
      eventTitle: r.event_title,
      organiserName: r.organiser_name,
      direction: r.direction,
      amountPaise: r.amount_paise,
      feePaise: r.fee_paise,
      method: r.method,
      reference: r.reference,
      paidOn: r.paid_day,
      note: r.note,
      createdByName: r.created_by_name,
      createdAt: r.created_at.toISOString(),
      voidedAt: r.voided_at?.toISOString() ?? null,
    }));
    return { payouts, total: rows[0]?.total ?? 0 };
  },

  async rates(): Promise<PayoutRates> {
    return ratesOf(await db.selectFrom('platform_settings').selectAll().executeTakeFirstOrThrow());
  },

  async setRates(rates: PayoutRates): Promise<void> {
    await db
      .updateTable('platform_settings')
      .set({ same_day_bps: rates.sameDayBps, next_day_bps: rates.nextDayBps })
      .execute();
  },

  async insertRequest(values: Insertable<PayoutRequestsTable>): Promise<void> {
    await db.insertInto('payout_requests').values(values).execute();
  },

  findRequest(id: string): Promise<RequestRow | undefined> {
    return requests(db).where('r.id', '=', id).executeTakeFirst();
  },

  async hasOpenRequest(eventId: string): Promise<boolean> {
    const row = await db
      .selectFrom('payout_requests')
      .select('id')
      .where('event_id', '=', eventId)
      .where('status', '=', 'PENDING')
      .executeTakeFirst();
    return row !== undefined;
  },

  /** Closes a waiting request. False when someone else already did. */
  async closeRequest(id: string, values: Updateable<PayoutRequestsTable>): Promise<boolean> {
    const result = await db
      .updateTable('payout_requests')
      .set({ ...values, decided_at: sql<Date>`now()` })
      .where('id', '=', id)
      .where('status', '=', 'PENDING')
      .executeTakeFirst();
    return Number(result.numUpdatedRows) === 1;
  },

  /** A payment entered by mistake: its request did not end in a payout after all. */
  async reopenForVoided(payoutId: string, by: string): Promise<void> {
    await db
      .updateTable('payout_requests')
      .set({
        status: 'DECLINED',
        decline_reason: 'The payment entry was voided. Please request again',
        decided_by: by,
      })
      .where('payout_id', '=', payoutId)
      .execute();
  },

  /** Waiting ones first, the most urgent on top. */
  async requestPage(organiserId: string | null, limit: number, offset: number) {
    let query = requests(db)
      .select(sql<number>`(count(*) over ())::int`.as('total'))
      .orderBy(sql`(r.status = 'PENDING')`, 'desc')
      .orderBy(
        sql`case when r.status = 'PENDING' then r.requested_on + (case r.speed when 'SAME_DAY' then 0 when 'NEXT_DAY' then 1 else 2 end) end`,
      )
      .orderBy('r.created_at', 'desc')
      .orderBy('r.id')
      .limit(limit)
      .offset(offset);
    if (organiserId) query = query.where('r.organiser_id', '=', organiserId);
    const rows = await query.execute();
    return { requests: rows.map(toRequest), total: rows[0]?.total ?? 0 };
  },
});
