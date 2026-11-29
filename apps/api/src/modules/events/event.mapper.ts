import { isEventOpen, MAX_TICKETS_PER_BOOKING, seatsRemaining, sellableSeats } from '@et/shared';
import type { EventCategory, EventDetailsDto, EventDto, PublicEventDto, TierDto } from '@et/shared';
import type { EventRow, EventWithCounts } from './events.repository';
import type { TierRow, TierUsage } from './tiers.repository';

export const mediaUrl = (id: string | null) => (id ? `/api/media/${id}` : null);

/** Ticket types with live availability. SEATED capacity = sellable seats of that type in the layout. */
export function toTierDtos(
  event: Pick<EventRow, 'seating_mode' | 'seat_layout'>,
  tiers: TierRow[],
  usage: Map<string, TierUsage>,
): TierDto[] {
  const seatCounts = new Map<string, number>();
  if (event.seating_mode === 'SEATED' && event.seat_layout) {
    for (const seat of sellableSeats(event.seat_layout).values()) {
      seatCounts.set(seat.tierId, (seatCounts.get(seat.tierId) ?? 0) + 1);
    }
  }
  return tiers.map((t) => {
    const { sold, held } = usage.get(t.id) ?? { sold: 0, held: 0 };
    const capacity =
      event.seating_mode === 'SEATED' ? (seatCounts.get(t.id) ?? 0) : (t.capacity ?? 0);
    return {
      id: t.id,
      name: t.name,
      pricePaise: t.price_paise,
      color: t.color,
      capacity,
      sold,
      held,
      remaining: seatsRemaining(capacity, sold, held),
    };
  });
}

const details = (e: EventRow): EventDetailsDto => ({
  category: e.category as EventCategory,
  language: e.language,
  city: e.city,
  durationMinutes: e.duration_minutes,
  ageLimit: e.age_limit,
  posterId: e.poster_media_id,
  bannerId: e.banner_media_id,
  posterUrl: mediaUrl(e.poster_media_id),
  bannerUrl: mediaUrl(e.banner_media_id),
  featured: e.featured,
  seatingMode: e.seating_mode,
});

const fromPrice = (e: EventRow, tiers: TierDto[]) =>
  tiers.length ? Math.min(...tiers.map((t) => t.pricePaise)) : e.price_paise;

export const toEventDto = (e: EventWithCounts, tiers: TierDto[]): EventDto => ({
  ...details(e),
  id: e.id,
  organiserId: e.organiser_id,
  organiserName: e.organiser_name,
  title: e.title,
  description: e.description,
  venue: e.venue,
  startsAt: e.starts_at.toISOString(),
  endsAt: e.ends_at?.toISOString() ?? null,
  pricePaise: fromPrice(e, tiers),
  capacity: e.capacity,
  status: e.status,
  commissionBps: e.commission_bps,
  sold: e.sold,
  held: e.held,
  remaining: seatsRemaining(e.capacity, e.sold, e.held),
  inside: e.inside,
  tiers,
  seatLayout: e.seat_layout,
});

/** The customer-facing view: no commission, headcount or other internals. */
export const toPublicEventDto = (
  e: EventWithCounts,
  tiers: TierDto[],
  now: Date,
): PublicEventDto => ({
  ...details(e),
  id: e.id,
  title: e.title,
  description: e.description,
  venue: e.venue,
  startsAt: e.starts_at.toISOString(),
  endsAt: e.ends_at?.toISOString() ?? null,
  pricePaise: fromPrice(e, tiers),
  remaining: tiers.reduce((sum, t) => sum + t.remaining, 0),
  maxPerBooking: MAX_TICKETS_PER_BOOKING,
  organiserName: e.organiser_name,
  open: isEventOpen(e.status, e.starts_at, e.ends_at, now),
  tiers: tiers.map((t) => ({ ...t, sold: 0, held: 0 })),
});
