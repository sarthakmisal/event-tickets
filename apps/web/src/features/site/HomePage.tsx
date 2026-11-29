import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { PublicEventDto } from '@et/shared';
import { EVENT_CATEGORIES } from '@et/shared';
import { Icon } from '../../components/Icon';
import { api } from '../../lib/api';
import { useQuery } from '../../lib/hooks';
import { EventCard, priceText, Shelf } from './EventCard';
import { backdropOf, Poster } from './Poster';
import { SiteLayout } from './SiteLayout';
import { durationText, isSoldOut, matchesWhen, showDay, showTime } from './when';

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The marquee: one show at a time on a stage-lit band, its poster on the right. */
function Hero({ events }: { events: PublicEventDto[] }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused || events.length < 2 || reducedMotion()) return undefined;
    const t = setInterval(() => setIndex((i) => (i + 1) % events.length), 7000);
    return () => clearInterval(t);
  }, [paused, events.length]);
  const e = events[index % events.length];
  if (!e) return null;
  const bg = backdropOf(e);
  return (
    <section
      className="hero"
      aria-roledescription="carousel"
      aria-label="Spotlight shows"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
      style={bg.style}
    >
      {bg.image && <img className="hero-backdrop" src={bg.image} alt="" aria-hidden="true" />}
      <div className="hero-in" key={e.id}>
        <div className="hero-copy">
          <p className="hero-when">
            <span>{showDay(e.startsAt)}</span>
            <span>{showTime(e.startsAt)}</span>
            <span>{e.city || e.venue}</span>
          </p>
          <h1 className="hero-title">{e.title}</h1>
          <p className="hero-when hero-meta">
            {[e.category, e.language, durationText(e.durationMinutes)].filter(Boolean).map((x) => (
              <span key={x}>{x}</span>
            ))}
          </p>
          <div className="hero-cta">
            <Link to={`/e/${e.id}`} className="cta">
              {isSoldOut(e) ? 'View show' : 'Book tickets'}
            </Link>
            <span className="hero-price">{priceText(e)}</span>
          </div>
        </div>
        <Link to={`/e/${e.id}`} className="hero-poster" tabIndex={-1} aria-hidden="true">
          <Poster event={e} />
        </Link>
      </div>
      {events.length > 1 && (
        <div className="hero-dots" role="tablist" aria-label="Choose a spotlight show">
          {events.map((ev, i) => (
            <button
              key={ev.id}
              type="button"
              role="tab"
              aria-selected={i === index}
              aria-label={ev.title}
              className={i === index ? 'is-on' : ''}
              onClick={() => setIndex(i)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

export function HomePage() {
  const query = useQuery(() => api.public.events(), [], 60_000);
  const events = useMemo(
    () => [...(query.data ?? [])].sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
    [query.data],
  );
  const spotlight = useMemo(() => {
    const featured = events.filter((e) => e.featured && !isSoldOut(e));
    return (featured.length ? featured : events.filter((e) => !isSoldOut(e))).slice(0, 6);
  }, [events]);
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of events) map.set(e.category, (map.get(e.category) ?? 0) + 1);
    return map;
  }, [events]);

  return (
    <SiteLayout>
      {query.loading && !query.data ? (
        <div className="hero hero-skeleton" aria-busy="true" />
      ) : (
        <Hero events={spotlight} />
      )}

      <div className="site-wrap">
        {counts.size > 0 && (
          <nav className="catrail" aria-label="Browse by category">
            {EVENT_CATEGORIES.filter((c) => counts.has(c)).map((c) => (
              <Link key={c} to={`/explore/${c}`} className="catchip">
                <span>{c}</span>
                <b>{counts.get(c)}</b>
              </Link>
            ))}
          </nav>
        )}

        {query.error && (
          <p className="site-error" role="alert">
            {query.error}
          </p>
        )}

        {!query.loading && events.length === 0 && !query.error && (
          <div className="site-empty">
            <Icon name="ticket" />
            <h2>No shows on sale right now</h2>
            <p>New shows are added every week. Organisers can list one in a few minutes.</p>
            <Link to="/login" className="cta">
              List your show
            </Link>
          </div>
        )}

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

        {events.length > 0 && (
          <section className="grid-sec" aria-label="All shows">
            <div className="shelf-head">
              <h2>All shows</h2>
              <Link to="/explore" className="shelf-more">
                Filter
              </Link>
            </div>
            <div className="egrid">
              {events.map((e) => (
                <EventCard key={e.id} event={e} />
              ))}
            </div>
          </section>
        )}
      </div>
    </SiteLayout>
  );
}
