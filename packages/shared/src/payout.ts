import { BPS_DENOMINATOR } from './constants';
import type { PayoutSpeed } from './constants';

const DAY_MS = 86_400_000;
const indianDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' });

/** Calendar day in India, YYYY-MM-DD. */
export const dayInIndia = (at: Date): string => indianDay.format(at);
export const addDays = (day: string, days: number): string =>
  new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

/** Days after the request by which the money should reach the organiser. */
export const PAYOUT_DAYS: Record<PayoutSpeed, number> = { SAME_DAY: 0, NEXT_DAY: 1, STANDARD: 2 };

export interface PayoutRates {
  sameDayBps: number;
  nextDayBps: number;
}

export const payoutRate = (speed: PayoutSpeed, rates: PayoutRates): number =>
  speed === 'SAME_DAY' ? rates.sameDayBps : speed === 'NEXT_DAY' ? rates.nextDayBps : 0;

/**
 * The charge for a payout made `days` after the request. A payout that comes later than asked for costs
 * only what that slower speed costs; one that comes sooner never costs more than was agreed.
 */
export function payoutFee(
  amountPaise: number,
  speed: PayoutSpeed,
  rates: PayoutRates,
  days: number = PAYOUT_DAYS[speed],
): number {
  const byDay = days <= 0 ? rates.sameDayBps : days === 1 ? rates.nextDayBps : 0;
  const bps = Math.min(payoutRate(speed, rates), byDay);
  return Math.round((amountPaise * bps) / BPS_DENOMINATOR);
}
