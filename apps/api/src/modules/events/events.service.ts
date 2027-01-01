import { isEventOver, layoutProblems, sellableSeats, seatLabel } from '@et/shared';
import type {
  CreateEventInput,
  EventChangeDto,
  EventDto,
  EventOptionDto,
  EventPageDto,
  PublicEventDto,
  SeatMapDto,
  UpdateEventInput,
  UpdateSeatingInput,
} from '@et/shared';
import type { Db, EventChange, Executor } from '../../db/schema';
import type { Clock } from '../../shared/clock';
import { badRequest, conflict, forbidden, notFound } from '../../shared/errors';
import { offsetOf, pageInfo } from '../../shared/paging';
import { PAGE_SIZE } from '@et/shared';
import type { Actor } from '../auth/actor';
import { organiserScope } from '../auth/actor';
import { bookingsRepository } from '../bookings/bookings.repository';
import { organisersRepository } from '../organisers/organisers.repository';
import { messagesRepository } from '../messaging/messages.repository';
import { historyRepository } from './history.repository';
import type { HistoryAction } from './history.repository';
import { ticketsRepository } from '../tickets/tickets.repository';
import { toEventDto, toPublicEventDto, toPublicTierDto, toTierDtos } from './event.mapper';
import { eventsRepository } from './events.repository';
import type { EventRow, EventWithCounts } from './events.repository';
import { tiersRepository } from './tiers.repository';

export function createEventsService(db: Db, clock: Clock) {
  /** Organisers only see their own events; a foreign id looks the same as a missing one. */
  async function loadManaged(actor: Actor, id: string): Promise<EventWithCounts> {
    const event = await eventsRepository(db).findWithCounts(id, clock());
    const scope = organiserScope(actor);
    if (!event || (scope && event.organiser_id !== scope)) throw notFound('Event');
    return event;
  }

  /** A finished event that sold tickets is a record: organisers cannot rewrite it. */
  function assertNotOver(actor: Actor, event: EventWithCounts) {
    if (
      actor.role !== 'OWNER' &&
      event.sold > 0 &&
      isEventOver(event.starts_at, event.ends_at, clock())
    ) {
      throw forbidden('This event is over, so it can no longer be changed');
    }
  }

  /** Ticket types with availability for each event. */
  async function tiersFor(events: EventWithCounts[], now: Date) {
    const ids = events.map((e) => e.id);
    const repo = tiersRepository(db);
    const [tiers, usage] = await Promise.all([repo.listForEvents(ids), repo.usage(ids, now)]);
    return (e: EventWithCounts) => toTierDtos(e, tiers.get(e.id) ?? [], usage);
  }

  /** Uploaded images may be attached by the organiser who uploaded them (or by the owner). */
  async function assertMedia(
    trx: Executor,
    organiserId: string,
    ids: (string | null | undefined)[],
  ) {
    for (const id of ids) {
      if (!id) continue;
      const media = await trx
        .selectFrom('media')
        .select(['organiser_id'])
        .where('id', '=', id)
        .executeTakeFirst();
      if (!media || (media.organiser_id && media.organiser_id !== organiserId)) {
        throw badRequest('Image not found, upload it again', 'posterId');
      }
    }
  }

  return {
    /** Customer-facing: published events that are still open for booking, soonest first. */
    async listPublic(): Promise<PublicEventDto[]> {
      const now = clock();
      const rows = await eventsRepository(db).list(
        { organiserId: null, statuses: ['PUBLISHED'] },
        now,
      );
      const tiers = await tiersFor(rows, now);
      return rows
        .map((e) => toPublicEventDto(e, tiers(e), now))
        .filter((e) => e.open)
        .reverse();
    },

    async getPublic(id: string): Promise<PublicEventDto> {
      const now = clock();
      const event = await eventsRepository(db).findWithCounts(id, now);
      if (!event || event.status === 'DRAFT') throw notFound('Event');
      return toPublicEventDto(event, (await tiersFor([event], now))(event), now);
    },

    /** Live seat map for a seated event: the layout plus which seats are sold or being paid for. */
    async seatMap(id: string): Promise<SeatMapDto> {
      const now = clock();
      const event = await eventsRepository(db).findWithCounts(id, now);
      if (!event || event.status === 'DRAFT') throw notFound('Event');
      if (event.seating_mode !== 'SEATED' || !event.seat_layout) {
        throw badRequest('This event has no seat map');
      }
      const taken = await tiersRepository(db).takenSeats(id, now);
      return {
        layout: event.seat_layout,
        tiers: (await tiersFor([event], now))(event).map(toPublicTierDto),
        sold: taken.sold,
        held: taken.held,
      };
    },

    /** The owner can narrow the list to one organiser; an organiser always sees only their own. */
    async list(actor: Actor, page: number, onlyOrganiser?: string): Promise<EventPageDto> {
      const now = clock();
      const organiserId = organiserScope(actor) ?? onlyOrganiser ?? null;
      const repo = eventsRepository(db);
      const [rows, total] = await Promise.all([
        repo.list({ organiserId, limit: PAGE_SIZE, offset: offsetOf(page) }, now),
        repo.count(organiserId),
      ]);
      const tiers = await tiersFor(rows, now);
      return {
        // A seat map can be hundreds of kilobytes and no list shows it.
        events: rows.map((e) => ({ ...toEventDto(e, tiers(e)), seatLayout: null })),
        ...pageInfo(total, page),
      };
    },

    async options(actor: Actor): Promise<EventOptionDto[]> {
      const rows = await eventsRepository(db).options(organiserScope(actor));
      return rows.map((e) => ({ id: e.id, title: e.title, startsAt: e.starts_at.toISOString() }));
    },

    /** Owner only (checked by the route): who changed this event and how. */
    history: (id: string): Promise<EventChangeDto[]> => historyRepository(db).list(id, 200),

    async get(actor: Actor, id: string): Promise<EventDto> {
      const event = await loadManaged(actor, id);
      return toEventDto(event, (await tiersFor([event], clock()))(event));
    },

    async create(actor: Actor, input: CreateEventInput): Promise<EventDto> {
      const organiser = actor.organiserId
        ? await organisersRepository(db).findById(actor.organiserId)
        : undefined;
      if (!organiser) throw notFound('Organiser');
      const id = await db.transaction().execute(async (trx) => {
        await assertMedia(trx, organiser.id, [input.posterId, input.bannerId]);
        const row = await eventsRepository(trx).insert({
          organiser_id: organiser.id,
          title: input.title,
          description: input.description,
          venue: input.venue,
          starts_at: new Date(input.startsAt),
          ends_at: input.endsAt ? new Date(input.endsAt) : null,
          price_paise: input.pricePaise,
          capacity: input.capacity,
          commission_bps: organiser.commission_bps,
          charge_mode: input.charge.mode,
          charge_value: input.charge.value,
          category: input.category,
          language: input.language,
          city: input.city,
          duration_minutes: input.durationMinutes,
          age_limit: input.ageLimit,
          poster_media_id: input.posterId,
          banner_media_id: input.bannerId,
        });
        await trx
          .insertInto('ticket_tiers')
          .values({
            event_id: row.id,
            name: 'General',
            price_paise: input.pricePaise,
            capacity: input.capacity,
          })
          .execute();
        await historyRepository(trx).add(row.id, actor, 'CREATED');
        return row.id;
      });
      return this.get(actor, id);
    },

    async update(actor: Actor, id: string, input: UpdateEventInput): Promise<EventDto> {
      const event = await loadManaged(actor, id);
      if (event.status === 'CANCELLED') throw conflict('A cancelled event cannot be changed');
      if (input.featured !== undefined && actor.role !== 'OWNER') {
        throw forbidden('Only the platform owner can feature events');
      }
      assertNotOver(actor, event);
      if (
        actor.role !== 'OWNER' &&
        input.title !== undefined &&
        input.title !== event.title &&
        event.sold + event.held > 0
      ) {
        throw conflict('Tickets are already sold, so the event name cannot change', 'title');
      }

      const startsAt = input.startsAt ? new Date(input.startsAt) : event.starts_at;
      const endsAt =
        input.endsAt !== undefined ? (input.endsAt ? new Date(input.endsAt) : null) : event.ends_at;
      if (endsAt && endsAt <= startsAt) throw conflict('End must be after start', 'endsAt');
      if (input.status === 'DRAFT' && event.sold > 0) {
        throw conflict('Tickets are already sold; cancel the event instead of unpublishing');
      }
      if (input.status === 'PUBLISHED' && event.capacity === 0) {
        throw conflict('Add tickets or seats before publishing');
      }

      await db.transaction().execute(async (trx) => {
        await assertMedia(trx, event.organiser_id, [input.posterId, input.bannerId]);
        if (input.status === 'CANCELLED' && actor.role !== 'OWNER') {
          // Cancelling refunds everyone from the platform's account, so once people have paid it is
          // the owner's decision. Locked, so a sale cannot slip in between the check and the update.
          await eventsRepository(trx).lockById(id);
          const { sold, held } = await bookingsRepository(trx).occupancy(id, clock());
          if (sold + held > 0) {
            throw forbidden(
              'Tickets are already sold. Ask the platform owner to cancel this event',
            );
          }
        }
        // Price and capacity in the main form map onto the single ticket type of simple events.
        if (input.pricePaise !== undefined || input.capacity !== undefined) {
          const tiers = await tiersRepository(trx).findForEvent(id);
          const single = event.seating_mode === 'GENERAL' && tiers.length === 1 ? tiers[0] : null;
          const changesPrice =
            input.pricePaise !== undefined && input.pricePaise !== event.price_paise;
          const changesCapacity = input.capacity !== undefined && input.capacity !== event.capacity;
          if (!single && (changesPrice || changesCapacity)) {
            throw conflict(
              'This event has several ticket types or a seat map: change prices under Tickets & seating',
            );
          }
          if (single && input.capacity !== undefined && input.capacity < event.sold + event.held) {
            throw conflict(
              `Capacity cannot be below the ${event.sold + event.held} seats already taken`,
              'capacity',
            );
          }
          if (single) {
            await trx
              .updateTable('ticket_tiers')
              .set({
                ...(input.pricePaise !== undefined && { price_paise: input.pricePaise }),
                ...(input.capacity !== undefined && { capacity: input.capacity }),
              })
              .where('id', '=', single.id)
              .execute();
          }
        }
        await eventsRepository(trx).update(id, {
          ...(input.title !== undefined && { title: input.title }),
          ...(input.description !== undefined && { description: input.description }),
          ...(input.venue !== undefined && { venue: input.venue }),
          ...(input.pricePaise !== undefined && { price_paise: input.pricePaise }),
          ...(input.capacity !== undefined && { capacity: input.capacity }),
          ...(input.status !== undefined && { status: input.status }),
          ...(input.category !== undefined && { category: input.category }),
          ...(input.language !== undefined && { language: input.language }),
          ...(input.city !== undefined && { city: input.city }),
          ...(input.durationMinutes !== undefined && { duration_minutes: input.durationMinutes }),
          ...(input.ageLimit !== undefined && { age_limit: input.ageLimit }),
          ...(input.posterId !== undefined && { poster_media_id: input.posterId }),
          ...(input.bannerId !== undefined && { banner_media_id: input.bannerId }),
          ...(input.featured !== undefined && { featured: input.featured }),
          ...(input.charge !== undefined && {
            charge_mode: input.charge.mode,
            charge_value: input.charge.value,
          }),
          starts_at: startsAt,
          ends_at: endsAt,
        });
        if (input.status === 'CANCELLED') {
          await eventsRepository(trx).update(id, { cancel_requested_at: null });
          await bookingsRepository(trx).cancelForEvent(id);
          await ticketsRepository(trx).voidForEvent(id);
          await messagesRepository(trx).dropPending({ eventId: id });
        }
        const after = await eventsRepository(trx).findById(id);
        const changes = after ? describeChanges(event, after) : [];
        const action = STATUS_ACTIONS[input.status ?? ''];
        if (action && input.status !== event.status) {
          await historyRepository(trx).add(id, actor, action, changes);
        } else if (changes.length) {
          await historyRepository(trx).add(id, actor, 'EDITED', changes);
        }
      });
      return this.get(actor, id);
    },

    /** The organiser asks for (or withdraws) a cancellation; the owner can also turn it down. */
    async setCancelRequest(actor: Actor, id: string, requested: boolean): Promise<EventDto> {
      const event = await loadManaged(actor, id);
      if (event.status === 'CANCELLED') throw conflict('This event is already cancelled');
      assertNotOver(actor, event);
      await db.transaction().execute(async (trx) => {
        await eventsRepository(trx).update(id, { cancel_requested_at: requested ? clock() : null });
        await historyRepository(trx).add(
          id,
          actor,
          requested ? 'CANCEL_REQUESTED' : 'CANCEL_REQUEST_CLOSED',
        );
      });
      return this.get(actor, id);
    },

    /**
     * Replaces the event's ticket types and seat layout. Anything already sold or being paid for is
     * protected: its ticket type cannot go away or shrink below what is taken, and its seat must stay in
     * the layout, unblocked, with the same ticket type.
     */
    async updateSeating(actor: Actor, id: string, input: UpdateSeatingInput): Promise<EventDto> {
      const managed = await loadManaged(actor, id);
      if (managed.status === 'CANCELLED') throw conflict('A cancelled event cannot be changed');
      assertNotOver(actor, managed);
      const now = clock();

      await db.transaction().execute(async (trx) => {
        const event = await eventsRepository(trx).lockById(id);
        if (!event) throw notFound('Event');
        const repo = tiersRepository(trx);
        const ids = input.tiers.map((t) => t.id);
        if (await repo.idsOwnedElsewhere(ids, id)) throw badRequest('Unknown ticket type');

        const usage = await repo.usage([id], now);
        const live = (tierId: string) => {
          const u = usage.get(tierId);
          return (u?.sold ?? 0) + (u?.held ?? 0);
        };
        const current = await repo.findForEvent(id);
        const anyLive = current.some((t) => live(t.id) > 0);

        if (input.mode !== event.seating_mode && anyLive) {
          throw conflict(
            'Tickets are already sold or being paid for, so the seating type cannot change',
          );
        }
        for (const tier of current) {
          if (!ids.includes(tier.id) && live(tier.id) > 0) {
            throw conflict(
              `"${tier.name}" tickets are already sold, so this ticket type must stay`,
            );
          }
        }

        let capacity = 0;
        if (input.mode === 'GENERAL') {
          for (const tier of input.tiers) {
            if ((tier.capacity ?? 0) < live(tier.id)) {
              throw conflict(
                `"${tier.name}" already has ${live(tier.id)} tickets taken; capacity cannot be lower`,
              );
            }
            capacity += tier.capacity ?? 0;
          }
        } else {
          const layout = input.layout!;
          const problems = layoutProblems(layout, ids);
          if (problems.length) throw badRequest(problems[0]!, 'layout');
          const sellable = sellableSeats(layout);
          const taken = await repo.takenSeats(id, now);
          const takenKeys = [...taken.sold, ...taken.held];
          if (takenKeys.length) {
            const lines = await trx
              .selectFrom('booking_lines')
              .select(['seat_key', 'tier_id'])
              .where('event_id', '=', id)
              .where('seat_key', 'in', takenKeys)
              .execute();
            for (const line of lines) {
              const seat = sellable.get(line.seat_key!);
              if (!seat || seat.tierId !== line.tier_id) {
                const [, row, number] = line.seat_key!.split(':');
                throw conflict(
                  `Seat ${row}-${number} is already booked; keep it in the layout with the same ticket type`,
                );
              }
            }
          }
          capacity = sellable.size;
          if (capacity === 0) throw badRequest('The layout has no seats for sale', 'layout');
        }

        for (const [index, tier] of input.tiers.entries()) {
          await repo.upsert({
            id: tier.id,
            event_id: id,
            name: tier.name,
            price_paise: tier.pricePaise,
            color: tier.color,
            capacity: input.mode === 'GENERAL' ? tier.capacity : null,
            sort_order: index,
          });
        }
        await repo.removeOthers(id, ids, await repo.usedTierIds(id));
        await eventsRepository(trx).update(id, {
          seating_mode: input.mode,
          seat_layout: input.mode === 'SEATED' ? JSON.stringify(input.layout) : null,
          capacity,
          price_paise: Math.min(...input.tiers.map((t) => t.pricePaise)),
        });
        const changes = describeTiers(current, input);
        if (changes.length) {
          await historyRepository(trx).add(id, actor, 'TICKETS_CHANGED', changes);
        }
      });
      return this.get(actor, id);
    },
  };
}

const STATUS_ACTIONS: Record<string, HistoryAction | undefined> = {
  PUBLISHED: 'PUBLISHED',
  DRAFT: 'UNPUBLISHED',
  CANCELLED: 'CANCELLED',
};

const indianTime = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Asia/Kolkata',
});
const rupees = (paise: number) => `₹${paise / 100}`;

/** What changed, in words the owner can read. */
const WATCHED: { field: string; read: (e: EventRow) => string }[] = [
  { field: 'Name', read: (e) => e.title },
  { field: 'Venue', read: (e) => e.venue },
  { field: 'City', read: (e) => e.city },
  { field: 'Starts', read: (e) => indianTime.format(e.starts_at) },
  { field: 'Ends', read: (e) => (e.ends_at ? indianTime.format(e.ends_at) : '') },
  { field: 'Price from', read: (e) => rupees(e.price_paise) },
  { field: 'Capacity', read: (e) => String(e.capacity) },
  { field: 'Category', read: (e) => e.category },
  { field: 'Language', read: (e) => e.language },
  { field: 'Age limit', read: (e) => e.age_limit },
  { field: 'Description', read: (e) => e.description.slice(0, 200) },
  {
    field: 'Poster',
    read: (e) => (e.poster_media_id ? `image ${e.poster_media_id.slice(0, 8)}` : ''),
  },
  {
    field: 'Banner',
    read: (e) => (e.banner_media_id ? `image ${e.banner_media_id.slice(0, 8)}` : ''),
  },
  { field: 'Spotlight', read: (e) => (e.featured ? 'on' : 'off') },
  { field: 'Platform charges', read: chargeText },
];

function chargeText(e: EventRow): string {
  if (e.charge_mode === 'NONE') return '';
  return e.charge_mode === 'FIXED'
    ? `${rupees(e.charge_value)} per ticket`
    : `${e.charge_value / 100}%`;
}

function describeChanges(before: EventRow, after: EventRow): EventChange[] {
  return WATCHED.flatMap(({ field, read }) => {
    const [from, to] = [read(before), read(after)];
    return from === to ? [] : [{ field, from, to }];
  });
}

function describeTiers(
  before: { id: string; name: string; price_paise: number; capacity: number | null }[],
  input: UpdateSeatingInput,
): EventChange[] {
  const text = (name: string, paise: number, capacity: number | null) =>
    `${name}, ${rupees(paise)}${capacity === null ? '' : `, ${capacity} tickets`}`;
  const old = new Map(before.map((t) => [t.id, text(t.name, t.price_paise, t.capacity)]));
  const now = new Map(
    input.tiers.map((t) => [
      t.id,
      text(t.name, t.pricePaise, input.mode === 'GENERAL' ? t.capacity : null),
    ]),
  );
  const changes = [...new Set([...old.keys(), ...now.keys()])].flatMap((id) => {
    const [from, to] = [old.get(id) ?? '', now.get(id) ?? ''];
    return from === to ? [] : [{ field: 'Ticket type', from, to }];
  });
  // Seats can move without any ticket type changing.
  return changes.length ? changes : [{ field: 'Seat map', from: '', to: 'saved' }];
}

/** "Balcony · F-10" when the layout has several sections, otherwise "F-10". */
export const describeSeat = (
  seat: { sectionName: string; row: string; number: number },
  multipleSections: boolean,
) => (multipleSections ? `${seat.sectionName} · ${seatLabel(seat)}` : seatLabel(seat));

export type EventsService = ReturnType<typeof createEventsService>;
