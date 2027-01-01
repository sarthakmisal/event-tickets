import type { PublicEventDto } from '@et/shared';

const zone = 'Asia/Kolkata';
const fmt = (o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-IN', { ...o, timeZone: zone });
const weekday = fmt({ weekday: 'short' });
const dayMonth = fmt({ day: 'numeric', month: 'short' });
const longDate = fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const clock = fmt({ hour: 'numeric', minute: '2-digit', hour12: true });
const ymd = fmt({ year: 'numeric', month: '2-digit', day: '2-digit' });

export const showDay = (iso: string) =>
  `${weekday.format(new Date(iso))}, ${dayMonth.format(new Date(iso))}`;
export const showLongDate = (iso: string) => longDate.format(new Date(iso));
export const showTime = (iso: string) => clock.format(new Date(iso)).toLowerCase();

export const durationText = (minutes: number | null) => {
  if (!minutes) return null;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h} hr` : '', m ? `${m} min` : ''].filter(Boolean).join(' ');
};

/** IST calendar day as YYYY-MM-DD, for date filters. */
const dayKey = (d: Date) => ymd.format(d).split('/').reverse().join('-');

export type WhenFilter = 'any' | 'today' | 'tomorrow' | 'weekend' | 'week' | 'month';

export const WHEN_LABELS: Record<WhenFilter, string> = {
  any: 'Any date',
  today: 'Today',
  tomorrow: 'Tomorrow',
  weekend: 'This weekend',
  week: 'Next 7 days',
  month: 'Next 30 days',
};

export function matchesWhen(e: PublicEventDto, when: WhenFilter, now = new Date()): boolean {
  if (when === 'any') return true;
  const start = new Date(e.startsAt);
  const day = dayKey(start);
  const plus = (days: number) => dayKey(new Date(now.getTime() + days * 86_400_000));
  if (when === 'today') return day === plus(0);
  if (when === 'tomorrow') return day === plus(1);
  if (when === 'week') return start.getTime() - now.getTime() < 7 * 86_400_000;
  if (when === 'month') return start.getTime() - now.getTime() < 30 * 86_400_000;
  // weekend: the coming Saturday and Sunday (today included if it is one)
  const istDay = new Date(now.getTime() + 5.5 * 3_600_000).getUTCDay();
  const toSat = (6 - istDay + 7) % 7;
  const sat = istDay === 0 ? plus(-1) : plus(toSat);
  const sun = istDay === 0 ? plus(0) : plus(toSat + 1);
  return day === sat || day === sun;
}

export const isSoldOut = (e: PublicEventDto) => e.remaining === 0;
export const fewLeft = (e: PublicEventDto) => e.remaining > 0 && e.remaining <= 20;

/** Long titles are set a size smaller, so they still fit on one screen. */
export const isLong = (title: string) => title.length > 24;
