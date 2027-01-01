import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { PublicEventDto } from '@et/shared';
import { Icon } from '../../components/Icon';
import { useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { eventLink } from '../../lib/config';
import { formatINR } from '../../lib/format';
import { useQuery } from '../../lib/hooks';
import { chargeText, priceText } from './EventCard';
import { recall } from './known';
import { Poster } from './Poster';
import { SiteLayout } from './SiteLayout';
import { SiteModal } from './SiteModal';
import { toneStyle, useHue } from './tone';
import { durationText, isLong, isSoldOut, showDay, showLongDate, showTime } from './when';

/** "Book tickets" → confirm the show → (seat maps) how many seats → seat selection. */
function BookFlow({ event, onClose }: { event: PublicEventDto; onClose: () => void }) {
  const navigate = useNavigate();
  const [step, setStep] = useState<'confirm' | 'count'>('confirm');
  const [count, setCount] = useState(2);
  const max = Math.min(event.maxPerBooking, event.remaining);

  if (step === 'confirm') {
    return (
      <SiteModal title="Confirm your show" onClose={onClose}>
        <div className="confirm-show">
          <Poster event={event} className="confirm-poster" />
          <div>
            <b className="confirm-title">{event.title}</b>
            <p>
              <Icon name="calendar" /> {showLongDate(event.startsAt)}, {showTime(event.startsAt)}
            </p>
            <p>
              <Icon name="pin" /> {event.venue}
              {event.city ? `, ${event.city}` : ''}
            </p>
          </div>
        </div>
        <p className="confirm-note">Check the date, time and venue before choosing your seats.</p>
        <div className="smodal-actions">
          <button type="button" className="cta ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="cta"
            data-autofocus
            onClick={() =>
              event.seatingMode === 'SEATED' ? setStep('count') : navigate(`/e/${event.id}/book`)
            }
          >
            {event.seatingMode === 'SEATED' ? 'Continue' : 'Choose tickets'}
          </button>
        </div>
      </SiteModal>
    );
  }
  return (
    <SiteModal title="How many seats?" onClose={onClose}>
      <div className="count-pills" role="radiogroup" aria-label="Number of seats">
        {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={count === n}
            className={count === n ? 'is-on' : ''}
            onClick={() => setCount(n)}
            data-autofocus={count === n ? true : undefined}
          >
            {n}
          </button>
        ))}
      </div>
      <div className="count-tiers">
        {event.tiers.map((t) => (
          <span key={t.id} className={t.remaining === 0 ? 'is-out' : ''}>
            <i style={{ background: t.color }} />
            {t.name} {formatINR(t.pricePaise)}
            {t.remaining === 0 && <em>Sold out</em>}
          </span>
        ))}
      </div>
      <div className="smodal-actions">
        <button
          key="select"
          type="button"
          className="cta wide"
          onClick={() => navigate(`/e/${event.id}/book?n=${Math.min(count, max)}`)}
        >
          Select {Math.min(count, max)} {Math.min(count, max) === 1 ? 'seat' : 'seats'}
        </button>
      </div>
    </SiteModal>
  );
}

export function EventPage() {
  const { id = '' } = useParams();
  const toast = useToast();
  const query = useQuery(() => api.public.event(id), [id], 30_000, recall(id));
  const [booking, setBooking] = useState(false);
  const [more, setMore] = useState(false);
  const e = query.data;
  const hue = useHue(e?.id ?? id, e?.posterUrl ?? null);

  if (!e) {
    return (
      <SiteLayout>
        <div className="site-wrap">
          {query.error ? (
            <div className="site-empty">
              <h2>This show is not available</h2>
              <p>It may have ended or been removed.</p>
              <Link to="/" className="cta">
                See other shows
              </Link>
            </div>
          ) : (
            <div className="ev-skeleton" aria-busy="true" />
          )}
        </div>
      </SiteLayout>
    );
  }

  const soldOut = isSoldOut(e);
  const canBook = e.open && !soldOut;
  const share = async () => {
    const url = eventLink(e.id);
    try {
      if (navigator.share) await navigator.share({ title: e.title, url });
      else {
        await navigator.clipboard.writeText(url);
        toast('Link copied');
      }
    } catch {
      /* closed the share sheet */
    }
  };
  const cta = canBook ? 'Book tickets' : soldOut ? 'Sold out' : 'Bookings closed';
  const longDescription = e.description.length > 420;

  const facts = [
    { label: 'Duration', value: durationText(e.durationMinutes) },
    { label: 'Language', value: e.language },
    { label: 'Age', value: e.ageLimit },
    { label: 'Type', value: e.category },
    { label: 'Seating', value: e.seatingMode === 'SEATED' ? 'Pick your seat' : 'Open seating' },
  ].filter((f) => f.value);

  return (
    <SiteLayout dark>
      <section className="evh" style={toneStyle(hue)}>
        <div className="site-wrap evh-in">
          <div className="evh-poster">
            <Poster event={e} eager />
          </div>
          <div className="evh-copy">
            <h1 className={`evp-title${isLong(e.title) ? ' is-long' : ''}`}>{e.title}</h1>
            <p className="evh-when">
              <b>
                {showLongDate(e.startsAt).replace(/,? \d{4}$/, '')}, {showTime(e.startsAt)}
              </b>
              <span>
                {e.venue}
                {e.city ? `, ${e.city}` : ''}
              </span>
            </p>
            <div className="evh-buy">
              <button
                type="button"
                className="cta big on-dark"
                disabled={!canBook}
                onClick={() => setBooking(true)}
              >
                {cta}
              </button>
              <div>
                <b>{priceText(e)}</b>
                {chargeText(e) && <span>{chargeText(e)}</span>}
                {canBook && e.remaining <= 20 && (
                  <span className="evh-few">Only {e.remaining} left</span>
                )}
              </div>
              <button
                type="button"
                className="evh-share"
                onClick={() => void share()}
                aria-label="Share this show"
              >
                <Icon name="share" />
              </button>
            </div>
          </div>
        </div>
      </section>

      <div className="site-wrap evb">
        <ul className="facts">
          {facts.map((f) => (
            <li key={f.label} className="fact">
              <span>{f.label}</span>
              <b>{f.value}</b>
            </li>
          ))}
        </ul>

        <div className="evb-grid">
          <div className="evb-main">
            {e.description && (
              <section className="evp-sec">
                <h2>About the show</h2>
                <p className={`evp-about${longDescription && !more ? ' is-clamped' : ''}`}>
                  {e.description}
                </p>
                {longDescription && (
                  <button type="button" className="textbtn" onClick={() => setMore(!more)}>
                    {more ? 'Show less' : 'Read more'}
                  </button>
                )}
              </section>
            )}

            <section className="evp-sec">
              <h2>Tickets</h2>
              <ul className="tierlist">
                {e.tiers.map((t) => (
                  <li key={t.id} className={t.remaining === 0 ? 'is-out' : ''}>
                    <i style={{ background: t.color }} aria-hidden="true" />
                    <span className="tierlist-name">{t.name}</span>
                    <span className="tierlist-left">
                      {t.remaining === 0
                        ? 'Sold out'
                        : t.remaining <= 10
                          ? `${t.remaining} left`
                          : ''}
                    </span>
                    <b>{t.pricePaise === 0 ? 'Free' : formatINR(t.pricePaise)}</b>
                  </li>
                ))}
              </ul>
              {chargeText(e) && (
                <p className="tier-note">
                  {e.charge.mode === 'FIXED'
                    ? `${chargeText(e)} on each paid ticket`
                    : chargeText(e)}
                  , set by the organiser. You see the full amount before you pay.
                </p>
              )}
            </section>
          </div>
          <aside className="evb-side">
            <section className="evp-sec evp-venue">
              <h2>Venue</h2>
              <p className="venue-name">
                {e.venue}
                {e.city && <span>{e.city}</span>}
              </p>
              <a
                className="cta ghost"
                href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                  `${e.venue} ${e.city}`,
                )}`}
                target="_blank"
                rel="noreferrer"
              >
                Directions
              </a>
            </section>
            <p className="evp-org">Presented by {e.organiserName}</p>
          </aside>
        </div>
      </div>

      <div className="mbar" role="region" aria-label="Book">
        <div>
          <b>{priceText(e)}</b>
          <span>{chargeText(e) ?? showDay(e.startsAt)}</span>
        </div>
        <button type="button" className="cta" disabled={!canBook} onClick={() => setBooking(true)}>
          {cta}
        </button>
      </div>

      {booking && <BookFlow event={e} onClose={() => setBooking(false)} />}
    </SiteLayout>
  );
}
