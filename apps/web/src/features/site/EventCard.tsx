import { Link } from 'react-router-dom';
import { bpsToPercent, chargeOn } from '@et/shared';
import type { PublicEventDto } from '@et/shared';
import { formatINR } from '../../lib/format';
import { Poster } from './Poster';
import { ShowLink } from './ShowLink';
import { fewLeft, isSoldOut, showDay, showTime } from './when';

export const priceText = (e: PublicEventDto) =>
  e.pricePaise === 0
    ? 'Free'
    : e.tiers.length > 1
      ? `From ${formatINR(e.pricePaise)}`
      : formatINR(e.pricePaise);

/** "+ ₹30 platform charges", when the organiser adds any: said wherever a price is shown. */
export function chargeText(e: PublicEventDto): string | null {
  if (e.pricePaise === 0 && e.tiers.every((t) => t.pricePaise === 0)) return null;
  if (e.charge.mode === 'FIXED') return `+ ${formatINR(e.charge.value)} platform charges`;
  if (e.charge.mode === 'PERCENT')
    return e.tiers.length > 1
      ? `+ ${bpsToPercent(e.charge.value)}% platform charges`
      : `+ ${formatINR(chargeOn(e.pricePaise, e.charge))} platform charges`;
  return null;
}

/** Poster-first card used in every row and grid of the catalogue. */
export function EventCard({ event }: { event: PublicEventDto }) {
  const soldOut = isSoldOut(event);
  return (
    <ShowLink id={event.id} className={`ecard${soldOut ? ' is-soldout' : ''}`}>
      <div className="ecard-poster" data-poster>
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
        <span className="ecard-price">
          {priceText(event)}
          {chargeText(event) && <span className="price-extra">{chargeText(event)}</span>}
        </span>
      </div>
    </ShowLink>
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

/** Keeps the page still while shows load. */
export const CardSkeletons = () => (
  <div className="egrid is-loading" aria-hidden="true">
    {[0, 1, 2, 3].map((i) => (
      <div key={i} className="ecard">
        <div className="ecard-poster" />
        <div className="ecard-body">
          <i />
          <i />
        </div>
      </div>
    ))}
  </div>
);
