import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { auditoriumLayout, rupeesToPaise, sellableSeats, TIER_COLORS } from '@et/shared';
import type { EventCategory, SeatLayout } from '@et/shared';
import { loadEnv } from '../config/env';
import { createDb } from './client';
import { migrateToLatest } from './migrate';
import type { Db, Executor } from './schema';

const DAY = 86_400_000;

interface TierSpec {
  name: string;
  rupees: number;
  capacity?: number;
}

/** Inserts an event with its ticket types (and seat layout) the way the panel would. */
export async function insertEvent(
  db: Executor,
  e: {
    organiserId: string;
    commissionBps: number;
    title: string;
    description: string;
    venue: string;
    city: string;
    category: EventCategory;
    language: string;
    durationMinutes: number;
    ageLimit?: string;
    inDays: number;
    hour: number;
    featured?: boolean;
    status?: 'DRAFT' | 'PUBLISHED';
    tiers: TierSpec[];
    layout?: (tierIds: string[]) => SeatLayout;
  },
): Promise<{ id: string; tierIds: string[] }> {
  const start = new Date(Date.now() + e.inDays * DAY);
  // e.hour is an IST clock hour (18 means 6:30 pm, the usual show time); IST = UTC + 5:30.
  start.setUTCHours(0, e.hour * 60 + (e.hour === 18 ? 30 : 0) - 330, 0, 0);
  const tierIds = e.tiers.map(() => randomUUID());
  const layout = e.layout?.(tierIds) ?? null;
  const capacity = layout
    ? sellableSeats(layout).size
    : e.tiers.reduce((sum, t) => sum + (t.capacity ?? 0), 0);
  const event = await db
    .insertInto('events')
    .values({
      organiser_id: e.organiserId,
      commission_bps: e.commissionBps,
      title: e.title,
      description: e.description,
      venue: e.venue,
      city: e.city,
      category: e.category,
      language: e.language,
      duration_minutes: e.durationMinutes,
      age_limit: e.ageLimit ?? '5+',
      starts_at: start,
      ends_at: new Date(start.getTime() + e.durationMinutes * 60_000),
      price_paise: rupeesToPaise(Math.min(...e.tiers.map((t) => t.rupees))),
      capacity,
      status: e.status ?? 'PUBLISHED',
      featured: e.featured ?? false,
      seating_mode: layout ? 'SEATED' : 'GENERAL',
      seat_layout: layout ? JSON.stringify(layout) : null,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('ticket_tiers')
    .values(
      e.tiers.map((t, i) => ({
        id: tierIds[i]!,
        event_id: event.id,
        name: t.name,
        price_paise: rupeesToPaise(t.rupees),
        color: TIER_COLORS[i % TIER_COLORS.length]!,
        capacity: layout ? null : (t.capacity ?? 0),
        sort_order: i,
      })),
    )
    .execute();
  return { id: event.id, tierIds };
}

/** Three realistic public events for the first organiser, so the public site has something to show. */
export async function seedShowcase(db: Db): Promise<number> {
  const organiser = await db
    .selectFrom('organisers')
    .select(['id', 'commission_bps'])
    .orderBy('created_at')
    .executeTakeFirst();
  if (!organiser) return 0;
  const base = { organiserId: organiser.id, commissionBps: organiser.commission_bps };
  await db.transaction().execute(async (trx) => {
    await insertEvent(trx, {
      ...base,
      title: 'Lokdhara — A Night of Marathi Folk',
      description:
        'Powada, lavani, gondhal and bharud on one stage: forty artists carry Maharashtra’s folk traditions from village squares into the auditorium. A three-hour journey through songs that have been sung for centuries, with live dhol-tasha and a finale you will hum for days.',
      venue: 'Balgandharva Rangmandir, Shivajinagar',
      city: 'Pune',
      category: 'Music',
      language: 'Marathi',
      durationMinutes: 180,
      inDays: 9,
      hour: 18,
      featured: true,
      tiers: [
        { name: 'Platinum', rupees: 1500 },
        { name: 'Gold', rupees: 1000 },
        { name: 'Silver', rupees: 600 },
        { name: 'Balcony', rupees: 400 },
      ],
      layout: auditoriumLayout,
    });
    await insertEvent(trx, {
      ...base,
      title: 'Navratri Garba Night',
      description:
        'Live dhol, a 12-piece band, food stalls and a full night of garba and dandiya under the open sky. Traditional wear encouraged; dandiya sticks available at the venue.',
      venue: 'Shaniwar Wada Grounds',
      city: 'Pune',
      category: 'Festival',
      language: 'Gujarati, Hindi',
      durationMinutes: 300,
      ageLimit: 'All ages',
      inDays: 14,
      hour: 19,
      featured: true,
      tiers: [
        { name: 'Early Bird', rupees: 399, capacity: 100 },
        { name: 'Regular', rupees: 599, capacity: 300 },
        { name: 'VIP Lounge', rupees: 1499, capacity: 40 },
      ],
    });
    await insertEvent(trx, {
      ...base,
      title: 'Stand-up Saturday: Pune Edition',
      description:
        'Five of Pune’s sharpest comics, ninety minutes, zero filter. Hindi and English sets; the front rows may become part of the show.',
      venue: 'The Box, Erandwane',
      city: 'Pune',
      category: 'Comedy',
      language: 'Hindi, English',
      durationMinutes: 90,
      ageLimit: '16+',
      inDays: 5,
      hour: 20,
      tiers: [{ name: 'Entry', rupees: 349, capacity: 120 }],
    });
  });
  return 3;
}

// CLI: `npm run db:showcase` adds the showcase events to an existing database.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const env = loadEnv();
  const db = createDb(env.DATABASE_URL);
  try {
    await migrateToLatest(db);
    const n = await seedShowcase(db);
    console.log(n ? `Added ${n} showcase events.` : 'No organiser yet: run npm run db:seed first.');
  } finally {
    await db.destroy();
  }
}
