import { dayInIndia, daysBetween, formatINR, isEventOver, PAGE_SIZE, payoutFee } from '@et/shared';
import type {
  BalancePage,
  CreatePayoutInput,
  PayoutPage,
  PayoutRates,
  PayoutRequestPage,
  PayoutSettingsInput,
  PayRequestInput,
  RequestPayoutInput,
} from '@et/shared';
import type { Clock } from '../../shared/clock';
import type { Db } from '../../db/schema';
import { conflict, notFound } from '../../shared/errors';
import { offsetOf, pageInfo } from '../../shared/paging';
import type { Actor } from '../auth/actor';
import { organiserScope } from '../auth/actor';
import { eventsRepository } from '../events/events.repository';
import { payoutsRepository, ratesOf } from './payouts.repository';

/** Settlements between the platform and organisers. The owner records them; an organiser sees their own. */
export function createPayoutsService(db: Db, clock: Clock) {
  return {
    async balances(actor: Actor, page: number): Promise<BalancePage> {
      const { total, ...rest } = await payoutsRepository(db).balancePage(
        organiserScope(actor),
        PAGE_SIZE,
        offsetOf(page),
        clock(),
      );
      return { ...rest, ...pageInfo(total, page) };
    },

    async list(actor: Actor, page: number): Promise<PayoutPage> {
      const { payouts, total } = await payoutsRepository(db).page(
        organiserScope(actor),
        PAGE_SIZE,
        offsetOf(page),
      );
      return { payouts, ...pageInfo(total, page) };
    },

    async create(actor: Actor, input: CreatePayoutInput): Promise<void> {
      await db.transaction().execute(async (trx) => {
        // Locked so two entries made at the same moment cannot both pay the same balance.
        const event = await eventsRepository(trx).lockById(input.eventId);
        if (!event) throw notFound('Event');
        if (await payoutsRepository(trx).hasOpenRequest(event.id)) {
          throw conflict('The organiser has requested this payout. Pay or decline the request');
        }
        const due = await payoutsRepository(trx).dueForEvent(event.id);
        const open = Math.max(0, input.direction === 'TO_ORGANISER' ? due : -due);
        if (input.amountPaise > open) {
          const who = input.direction === 'TO_ORGANISER' ? 'You owe' : 'The organiser owes';
          throw conflict(`${who} only ${formatINR(open)} for this event`, 'amountPaise');
        }
        await payoutsRepository(trx).insert({
          organiser_id: event.organiser_id,
          event_id: event.id,
          direction: input.direction,
          amount_paise: input.amountPaise,
          method: input.method,
          reference: input.reference,
          paid_on: input.paidOn,
          note: input.note,
          created_by: actor.id,
        });
      });
    },

    async void(actor: Actor, id: string): Promise<void> {
      await db.transaction().execute(async (trx) => {
        const repo = payoutsRepository(trx);
        if (!(await repo.void(id, actor.id))) throw notFound('Payout');
        await repo.reopenForVoided(id, actor.id);
      });
    },

    rates: (): Promise<PayoutRates> => payoutsRepository(db).rates(),

    async setRates(rates: PayoutSettingsInput): Promise<PayoutRates> {
      await payoutsRepository(db).setRates(rates);
      return this.rates();
    },

    async requests(actor: Actor, page: number): Promise<PayoutRequestPage> {
      const { requests, total } = await payoutsRepository(db).requestPage(
        organiserScope(actor),
        PAGE_SIZE,
        offsetOf(page),
      );
      return { requests, ...pageInfo(total, page) };
    },

    /**
     * The organiser asks for everything still due for one event. Only once the event is over: until then
     * it can still be cancelled, and the money must be there to refund the buyers.
     */
    async request(actor: Actor, input: RequestPayoutInput): Promise<void> {
      const now = clock();
      await db.transaction().execute(async (trx) => {
        const repo = payoutsRepository(trx);
        const event = await eventsRepository(trx).lockById(input.eventId);
        if (!event || event.organiser_id !== actor.organiserId) throw notFound('Event');
        if (!isEventOver(event.starts_at, event.ends_at, now)) {
          throw conflict('You can request the payout once the event is over');
        }
        if (await repo.hasOpenRequest(event.id)) {
          throw conflict('You already requested this payout');
        }
        const due = await repo.dueForEvent(event.id);
        if (due <= 0) throw conflict('Nothing is left to pay out for this event');
        const rates = await repo.rates();
        await repo.insertRequest({
          organiser_id: event.organiser_id,
          event_id: event.id,
          speed: input.speed,
          amount_paise: due,
          same_day_bps: rates.sameDayBps,
          next_day_bps: rates.nextDayBps,
          pay_to: input.payTo,
          requested_on: dayInIndia(now),
          requested_by: actor.id,
        });
      });
    },

    async withdrawRequest(actor: Actor, id: string): Promise<void> {
      const request = await payoutsRepository(db).findRequest(id);
      if (!request || request.organiser_id !== actor.organiserId) throw notFound('Request');
      const closed = await payoutsRepository(db).closeRequest(id, {
        status: 'WITHDRAWN',
        decided_by: actor.id,
      });
      if (!closed) throw conflict('This request was already answered');
    },

    async declineRequest(actor: Actor, id: string, reason: string): Promise<void> {
      const repo = payoutsRepository(db);
      if (!(await repo.findRequest(id))) throw notFound('Request');
      const closed = await repo.closeRequest(id, {
        status: 'DECLINED',
        decline_reason: reason,
        decided_by: actor.id,
      });
      if (!closed) throw conflict('This request was already answered');
    },

    /** Records that a request was paid. The charge follows the day the money really went out. */
    async payRequest(actor: Actor, id: string, input: PayRequestInput): Promise<void> {
      await db.transaction().execute(async (trx) => {
        const repo = payoutsRepository(trx);
        const request = await repo.findRequest(id);
        if (!request) throw notFound('Request');
        await eventsRepository(trx).lockById(request.event_id);
        const days = daysBetween(request.requested_day, input.paidOn);
        if (days < 0) throw conflict('That is before the request was made', 'paidOn');
        if (input.paidOn > dayInIndia(clock())) throw conflict('Pick today or earlier', 'paidOn');
        // Less than asked for if a booking was refunded in between.
        const amount = Math.min(request.amount_paise, await repo.dueForEvent(request.event_id));
        if (amount <= 0) throw conflict('Nothing is left to pay out for this event');
        const payoutId = await repo.insert({
          organiser_id: request.organiser_id,
          event_id: request.event_id,
          direction: 'TO_ORGANISER',
          amount_paise: amount,
          fee_paise: payoutFee(amount, request.speed, ratesOf(request), days),
          method: input.method,
          reference: input.reference,
          paid_on: input.paidOn,
          note: input.note,
          created_by: actor.id,
        });
        const closed = await repo.closeRequest(id, {
          status: 'PAID',
          decided_by: actor.id,
          payout_id: payoutId,
        });
        if (!closed) throw conflict('This request was already answered');
      });
    },
  };
}

export type PayoutsService = ReturnType<typeof createPayoutsService>;
