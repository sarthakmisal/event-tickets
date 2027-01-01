import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { PublicEventDto } from '@et/shared';
import { EVENT_CATEGORIES } from '@et/shared';
import { Icon } from '../../components/Icon';
import { api } from '../../lib/api';
import { useQuery, useSite } from '../../lib/hooks';
import { CardSkeletons, chargeText, EventCard, priceText, Shelf } from './EventCard';
import { Bells } from '../../components/Theatre';
import { smoothly } from '../../lib/transition';
import { Covers } from './Covers';
import { recallAll, remember } from './known';
import { ShowLink } from './ShowLink';
import { toneStyle, useHue } from './tone';
import { SiteLayout } from './SiteLayout';
import { isLong, isSoldOut, matchesWhen, showDay, showTime } from './when';

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The stage: one show in front, the others waiting beside it. */
function Stage({ events }: { events: PublicEventDto[] }) {
  const navigate = useNavigate();
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused || events.length < 2 || reducedMotion()) return undefined;
    const t = setTimeout(() => {
      if (!document.hidden) setIndex((i) => (i + 1) % events.length);
    }, 7000);
    return () => clearTimeout(t);
  }, [paused, events.length, index]);
  const e = events[index % events.length];
  const hue = useHue(e?.id ?? '', e?.posterUrl ?? null);
  if (!e) return null;
  return (
    <section
      className="stage"
      style={toneStyle(hue)}
      aria-roledescription="carousel"
      aria-label="Spotlight shows"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
    >
      <div className="stage-glow" aria-hidden="true" />
      <div className="stage-in">
        <div className="stage-copy" key={e.id}>
          <h1 className={`stage-title${isLong(e.title) ? ' is-long' : ''}`}>{e.title}</h1>
          <p className="stage-when">
            <b>
              {showDay(e.startsAt)}, {showTime(e.startsAt)}
            </b>
            {e.venue}
            {e.city ? `, ${e.city}` : ''}
          </p>
          <div className="stage-cta">
            <ShowLink id={e.id} className="cta big on-dark">
              {isSoldOut(e) ? 'View show' : 'Book tickets'}
            </ShowLink>
            <span className="stage-price">
              {priceText(e)}
              {chargeText(e) && <span className="price-extra">{chargeText(e)}</span>}
            </span>
          </div>
          {events.length > 1 && (
            <div className="stage-dots" role="group" aria-label="Choose a show">
              {events.map((ev, i) => (
                <button
                  key={ev.id}
                  type="button"
                  aria-current={i === index}
                  aria-label={ev.title}
                  className={i === index ? 'is-on' : ''}
                  onClick={() => setIndex(i)}
                />
              ))}
            </div>
          )}
        </div>
        <Covers
          events={events}
          index={index % events.length}
          onPick={setIndex}
          onOpen={(ev, poster) => {
            poster.style.viewTransitionName = 'poster';
            smoothly(() => navigate(`/e/${ev.id}`));
          }}
        />
      </div>
    </section>
  );
}

const STEPS = [
  { title: 'Pick your seat', text: 'See the real hall and tap the seat you want.' },
  { title: 'Pay', text: 'UPI, card or net banking. Your tickets open right after.' },
  { title: 'Walk in', text: 'Show the QR on your phone or on paper. No queue for tickets.' },
];

/** How buying works, told the way a Marathi play begins. */
function ThreeBells() {
  return (
    <section className="bells" aria-label="How it works">
      <div className="site-wrap bells-in">
        <div>
          <h2>The show begins at the third bell</h2>
          <p>
            In Marathi theatre, three bells ring before the curtain goes up. Getting your ticket
            takes three steps too.
          </p>
        </div>
        <ol>
          {STEPS.map((s, i) => (
            <li key={s.title}>
              <Bells n={i + 1} />
              <div>
                <b>{s.title}</b>
                <p>{s.text}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** Shelves by date and type only help once there is enough to sort through. */
const SHELVES_FROM = 9;

export function HomePage() {
  const site = useSite();
  const query = useQuery(() => api.public.events().then(remember), [], 60_000, recallAll());
  const events = useMemo(
    () => [...(query.data ?? [])].sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
    [query.data],
  );
  const spotlight = useMemo(() => {
    // Featured first; the rest of the row is filled with what comes up next.
    const open = events.filter((e) => !isSoldOut(e));
    return [...open.filter((e) => e.featured), ...open.filter((e) => !e.featured)].slice(0, 6);
  }, [events]);
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of events) map.set(e.category, (map.get(e.category) ?? 0) + 1);
    return map;
  }, [events]);

  return (
    <SiteLayout dark={(query.loading && !query.data) || spotlight.length > 0}>
      {query.loading && !query.data ? (
        <div className="stage" aria-busy="true">
          <div className="stage-in" />
        </div>
      ) : (
        <Stage events={spotlight} />
      )}

      <div className="site-wrap">
        {query.error && (
          <p className="site-error" role="alert">
            {query.error}
          </p>
        )}

        {!query.loading && events.length === 0 && !query.error && (
          <div className="site-empty">
            <Icon name="ticket" />
            <h2>No shows on sale right now</h2>
            <p>Come back soon. New shows appear here as soon as they go on sale.</p>
          </div>
        )}

        {events.length >= SHELVES_FROM && (
          <>
            <Shelf
              title="This weekend"
              events={events.filter((e) => matchesWhen(e, 'weekend'))}
              more="/explore?when=weekend"
            />
            <Shelf
              title="In the next 7 days"
              events={events.filter((e) => matchesWhen(e, 'week') && !matchesWhen(e, 'weekend'))}
              more="/explore?when=week"
            />
            {EVENT_CATEGORIES.filter((c) => (counts.get(c) ?? 0) >= 2).map((c) => (
              <Shelf
                key={c}
                title={c}
                events={events.filter((e) => e.category === c)}
                more={`/explore/${c}`}
              />
            ))}
          </>
        )}

        {query.loading && !query.data && <CardSkeletons />}
        {events.length > 0 && (
          <section className="grid-sec" aria-label="All shows">
            <div className="shelf-head">
              <h2>Now showing</h2>
              {counts.size > 1 && (
                <nav className="catrail" aria-label="Browse by category">
                  {EVENT_CATEGORIES.filter((c) => counts.has(c)).map((c) => (
                    <Link key={c} to={`/explore/${c}`} className="fchip">
                      {c}
                    </Link>
                  ))}
                </nav>
              )}
            </div>
            <div className="egrid">
              {events.map((e) => (
                <EventCard key={e.id} event={e} />
              ))}
            </div>
          </section>
        )}
      </div>

      <ThreeBells />
      <section className="site-wrap house" aria-label="For organisers">
        <div>
          <h2>Have a show of your own?</h2>
          <p>
            Sell online and for cash, scan tickets at the gate, and see what you earned from every
            event.
          </p>
        </div>
        {site?.phone ? (
          <a className="cta" href={`tel:${site.phone.replace(/[^+\d]/g, '')}`}>
            Call {site.phone}
          </a>
        ) : (
          <Link className="cta" to="/login">
            Organiser sign in
          </Link>
        )}
      </section>
    </SiteLayout>
  );
}
