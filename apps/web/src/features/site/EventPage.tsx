import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { PublicEventDto } from '@et/shared';
import { Icon } from '../../components/Icon';
import type { IconName } from '../../components/Icon';
import { useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { eventLink } from '../../lib/config';
import { formatINR } from '../../lib/format';
import { useQuery } from '../../lib/hooks';
import { priceText } from './EventCard';
import { Poster } from './Poster';
import { SiteLayout } from './SiteLayout';
import { SiteModal } from './SiteModal';
import { durationText, isSoldOut, showDay, showLongDate, showTime } from './when';

function Fact({ icon, children }: { icon: IconName; children: React.ReactNode }) {
  return (
    <li className="fact">
      <Icon name={icon} />
      <span>{children}</span>
    </li>
  );
}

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
  const query = useQuery(() => api.public.event(id), [id], 30_000);
  const [booking, setBooking] = useState(false);
  const [more, setMore] = useState(false);
  const e = query.data;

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

  return (
    <SiteLayout>
      <div className="site-wrap evp">
        <aside className="evp-side">
          <div className="evp-poster">
            <Poster event={e} />
          </div>
          <div className="evp-buy">
            <div>
              <span className="evp-buy-label">Tickets</span>
              <b className="evp-buy-price">{priceText(e)}</b>
              {e.open && !soldOut && e.remaining <= 20 && (
                <span className="evp-buy-few">Only {e.remaining} left</span>
              )}
            </div>
            <button
              type="button"
              className="cta"
              disabled={!canBook}
              onClick={() => setBooking(true)}
            >
              {cta}
            </button>
          </div>
        </aside>
        <div className="evp-main">
          <div className="evp-titlebar">
            <span className="evp-cat">{e.category}</span>
            <button
              type="button"
              className="icon-btn"
              onClick={() => void share()}
              aria-label="Share"
            >
              <Icon name="share" />
            </button>
          </div>
          <h1 className="evp-title">{e.title}</h1>
          <ul className="facts">
            <Fact icon="calendar">
              {showDay(e.startsAt)}, {showTime(e.startsAt)}
            </Fact>
            {durationText(e.durationMinutes) && (
              <Fact icon="hourglass">{durationText(e.durationMinutes)}</Fact>
            )}
            {e.language && <Fact icon="globe">{e.language}</Fact>}
            {e.ageLimit && <Fact icon="users">{e.ageLimit}</Fact>}
            <Fact icon="seat">
              {e.seatingMode === 'SEATED' ? 'Choose your seat' : 'Open seating'}
            </Fact>
            <Fact icon="pin">
              {e.venue}
              {e.city ? `, ${e.city}` : ''}
            </Fact>
          </ul>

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
            <h2>Ticket prices</h2>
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
          </section>

          <section className="evp-sec evp-venue">
            <h2>Venue</h2>
            <p>
              <b>{e.venue}</b>
              {e.city && <span>{e.city}</span>}
            </p>
            <a
              className="textbtn"
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                `${e.venue} ${e.city}`,
              )}`}
              target="_blank"
              rel="noreferrer"
            >
              <Icon name="pin" /> Get directions
            </a>
          </section>
          <p className="evp-org">Presented by {e.organiserName}</p>
        </div>
      </div>

      <div className="mbar" role="region" aria-label="Book">
        <div>
          <b>{priceText(e)}</b>
          <span>{showDay(e.startsAt)}</span>
        </div>
        <button type="button" className="cta" disabled={!canBook} onClick={() => setBooking(true)}>
          {cta}
        </button>
      </div>

      {booking && <BookFlow event={e} onClose={() => setBooking(false)} />}
    </SiteLayout>
  );
}
