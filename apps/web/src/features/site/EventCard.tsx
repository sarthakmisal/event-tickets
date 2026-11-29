import { Link } from 'react-router-dom';
import type { PublicEventDto } from '@et/shared';
import { formatINR } from '../../lib/format';
import { Poster } from './Poster';
import { fewLeft, isSoldOut, showDay, showTime } from './when';

export const priceText = (e: PublicEventDto) =>
  e.pricePaise === 0
    ? 'Free'
    : e.tiers.length > 1
      ? `From ${formatINR(e.pricePaise)}`
      : formatINR(e.pricePaise);

/** Poster-first card used in every row and grid of the catalogue. */
export function EventCard({ event }: { event: PublicEventDto }) {
  const soldOut = isSoldOut(event);
  return (
    <Link to={`/e/${event.id}`} className={`ecard${soldOut ? ' is-soldout' : ''}`}>
      <div className="ecard-poster">
        <Poster event={event} />
        {soldOut ? (
          <span className="ecard-flag is-out">Sold out</span>
        ) : fewLeft(event) ? (
          <span className="ecard-flag">Few seats left</span>
        ) : null}
      </div>
      <div className="ecard-body">
        <span className="ecard-when">
          {showDay(event.startsAt)}, {showTime(event.startsAt)}
        </span>
        <span className="ecard-title">{event.title}</span>
        <span className="ecard-venue">
          {event.venue}
          {event.city ? `, ${event.city}` : ''}
        </span>
        <span className="ecard-foot">
          <span className="ecard-price">{priceText(event)}</span>
          {event.language && <span className="ecard-lang">{event.language}</span>}
        </span>
      </div>
    </Link>
  );
}

/** A horizontally scrolling shelf of cards with a title and an optional "see all" link. */
export function Shelf({
  title,
  events,
  more,
}: {
  title: string;
  events: PublicEventDto[];
  more?: string;
}) {
  if (events.length < 2) return null;
  return (
    <section className="shelf" aria-label={title}>
      <div className="shelf-head">
        <h2>{title}</h2>
        {more && (
          <Link to={more} className="shelf-more">
            See all
          </Link>
        )}
      </div>
      <div className="shelf-track">
        {events.map((e) => (
          <EventCard key={e.id} event={e} />
        ))}
      </div>
    </section>
  );
}
