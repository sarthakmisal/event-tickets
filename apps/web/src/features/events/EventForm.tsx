import { useState } from 'react';
import type { CreateEventInput, EventCategory, EventDto, TicketCharge } from '@et/shared';
import { createEventSchema, EVENT_CATEGORIES, rupeesToPaise } from '@et/shared';
import { useUser } from '../../app/auth';
import { Button, Field, Input, Modal, Select, TextArea } from '../../components/ui';
import { fromLocalInput, toLocalInput } from '../../lib/format';
import { ChargeField } from './ChargeField';
import { ImageUpload } from './ImageUpload';

interface Props {
  event?: EventDto;
  onSubmit: (input: CreateEventInput) => Promise<void>;
  onClose: () => void;
}

/**
 * Create or edit an event, including what the public page shows (poster, category, language…).
 * Price and capacity here set the single ticket type; several types or a seat map are set up under
 * "Tickets & seating" on the event page. Validation uses the same zod schema as the server.
 */
export function EventForm({ event, onSubmit, onClose }: Props) {
  const user = useUser();
  const titleLocked = !!event && user.role !== 'OWNER' && event.sold + event.held > 0;
  const simple = !event || (event.seatingMode === 'GENERAL' && event.tiers.length <= 1);
  const [title, setTitle] = useState(event?.title ?? '');
  const [venue, setVenue] = useState(event?.venue ?? '');
  const [city, setCity] = useState(event?.city ?? '');
  const [category, setCategory] = useState<EventCategory>(event?.category ?? 'Music');
  const [language, setLanguage] = useState(event?.language ?? '');
  const [duration, setDuration] = useState(
    event?.durationMinutes ? String(event.durationMinutes) : '',
  );
  const [ageLimit, setAgeLimit] = useState(event?.ageLimit ?? '');
  const [description, setDescription] = useState(event?.description ?? '');
  const [startsAt, setStartsAt] = useState(event ? toLocalInput(event.startsAt) : '');
  const [endsAt, setEndsAt] = useState(event?.endsAt ? toLocalInput(event.endsAt) : '');
  const [price, setPrice] = useState(event ? String(event.pricePaise / 100) : '');
  const [capacity, setCapacity] = useState(event ? String(event.capacity) : '');
  const [poster, setPoster] = useState(
    event?.posterId ? { id: event.posterId, url: event.posterUrl! } : null,
  );
  const [banner, setBanner] = useState(
    event?.bannerId ? { id: event.bannerId, url: event.bannerUrl! } : null,
  );
  const [charge, setCharge] = useState<TicketCharge>(event?.charge ?? { mode: 'NONE', value: 0 });
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    const parsed = createEventSchema.safeParse({
      title,
      venue,
      city,
      category,
      language,
      durationMinutes: duration ? Number(duration) : null,
      ageLimit,
      description,
      charge,
      posterId: poster?.id ?? null,
      bannerId: banner?.id ?? null,
      startsAt: startsAt ? fromLocalInput(startsAt) : '',
      endsAt: endsAt ? fromLocalInput(endsAt) : null,
      pricePaise: rupeesToPaise(Number(price || 0)),
      capacity: Number(capacity || (simple ? 0 : event?.capacity)),
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError({ field: issue?.path[0]?.toString(), message: issue?.message ?? 'Invalid input' });
      return;
    }
    setBusy(true);
    try {
      await onSubmit(
        simple
          ? parsed.data
          : { ...parsed.data, pricePaise: event!.pricePaise, capacity: event!.capacity },
      );
    } catch (e) {
      setError({ message: e instanceof Error ? e.message : 'Could not save' });
      setBusy(false);
    }
  }
  const err = (f: string) => (error?.field === f ? error.message : undefined);

  return (
    <Modal title={event ? 'Edit event' : 'New event'} onClose={onClose} wide>
      <div className="stack" style={{ gap: 14 }}>
        <Field
          label="Title"
          note={titleLocked ? 'Tickets are sold, so the name is locked' : undefined}
          error={err('title')}
        >
          <Input
            disabled={titleLocked}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Lokdhara: a night of Marathi folk"
          />
        </Field>
        <div className="grid-2">
          <Field label="Venue" error={err('venue')}>
            <Input
              value={venue}
              onChange={(e) => setVenue(e.target.value)}
              placeholder="Balgandharva Rangmandir"
            />
          </Field>
          <Field label="City" optional error={err('city')}>
            <Input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Pune" />
          </Field>
        </div>
        <div className="grid-2">
          <Field label="Starts (IST)" error={err('startsAt')}>
            <Input
              type="datetime-local"
              value={startsAt}
              onChange={(e) => setStartsAt(e.target.value)}
            />
          </Field>
          <Field label="Ends (IST)" optional error={err('endsAt')}>
            <Input
              type="datetime-local"
              value={endsAt}
              onChange={(e) => setEndsAt(e.target.value)}
            />
          </Field>
        </div>
        <div className="grid-3">
          <Field label="Category">
            <Select value={category} onChange={(e) => setCategory(e.target.value as EventCategory)}>
              {EVENT_CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          </Field>
          <Field label="Language" optional error={err('language')}>
            <Input
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              placeholder="Marathi"
            />
          </Field>
          <Field label="Duration (min)" optional error={err('durationMinutes')}>
            <Input
              type="number"
              min="5"
              value={duration}
              onChange={(e) => setDuration(e.target.value)}
              placeholder="150"
            />
          </Field>
        </div>
        {simple ? (
          <div className="grid-3">
            <Field label="Ticket price (₹)" note="0 = free" error={err('pricePaise')}>
              <Input
                type="number"
                min="0"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="499"
              />
            </Field>
            <Field label="Tickets" error={err('capacity')}>
              <Input
                type="number"
                min="1"
                value={capacity}
                onChange={(e) => setCapacity(e.target.value)}
                placeholder="200"
              />
            </Field>
            <Field label="Age" optional error={err('ageLimit')}>
              <Input
                value={ageLimit}
                onChange={(e) => setAgeLimit(e.target.value)}
                placeholder="5+"
              />
            </Field>
          </div>
        ) : (
          <div className="grid-2">
            <Field label="Age" optional error={err('ageLimit')}>
              <Input
                value={ageLimit}
                onChange={(e) => setAgeLimit(e.target.value)}
                placeholder="5+"
              />
            </Field>
            <p className="note" style={{ alignSelf: 'center' }}>
              Prices and seats are set under Tickets &amp; seating on the event page.
            </p>
          </div>
        )}
        {!event && (
          <p className="note">
            Need several ticket types (VIP, Gold…) or a seat map? Create the event, then set them up
            under Tickets &amp; seating.
          </p>
        )}
        <div className="grid-2">
          <ImageUpload
            label="Poster"
            hint="Portrait, 4:5 works best"
            url={poster?.url ?? null}
            onChange={setPoster}
          />
          <ImageUpload
            label="Wide banner"
            hint="For the home page spotlight"
            url={banner?.url ?? null}
            wide
            onChange={setBanner}
          />
        </div>
        <ChargeField
          charge={charge}
          onChange={setCharge}
          pricePaise={simple ? rupeesToPaise(Number(price || 0)) : (event?.pricePaise ?? 0)}
          commissionBps={event?.commissionBps ?? user.commissionBps}
          error={err('charge')}
        />
        <Field label="About the show" optional>
          <TextArea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            style={{ minHeight: 110 }}
            placeholder="What will people see and hear? Who is performing?"
          />
        </Field>
        {error && !error.field && <span className="err">{error.message}</span>}
      </div>
      <div className="row">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} onClick={() => void save()}>
          {event ? 'Save changes' : 'Create draft'}
        </Button>
      </div>
    </Modal>
  );
}
