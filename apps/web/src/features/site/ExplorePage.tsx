import { useMemo } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { EVENT_CATEGORIES } from '@et/shared';
import { api } from '../../lib/api';
import { useQuery } from '../../lib/hooks';
import { CardSkeletons, EventCard } from './EventCard';
import { recallAll, remember } from './known';
import { SearchBox } from './SearchBox';
import { SiteLayout } from './SiteLayout';
import { matchesWhen, WHEN_LABELS } from './when';
import type { WhenFilter } from './when';

const norm = (s: string) => s.toLowerCase().normalize('NFKD');

/** Filterable catalogue: category (path), search, date window, city and price (query string). */
export function ExplorePage() {
  const { category } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const q = params.get('q') ?? '';
  const when = (params.get('when') as WhenFilter | null) ?? 'any';
  const city = params.get('city') ?? '';
  const free = params.get('free') === '1';
  const query = useQuery(() => api.public.events().then(remember), [], 60_000, recallAll());
  const all = useMemo(
    () => [...(query.data ?? [])].sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
    [query.data],
  );
  const categories = EVENT_CATEGORIES.filter(
    (c) => c === category || all.some((e) => e.category === c),
  );
  const cities = useMemo(() => [...new Set(all.map((e) => e.city).filter(Boolean))].sort(), [all]);
  const shown = all.filter(
    (e) =>
      (!category || e.category === category) &&
      matchesWhen(e, when) &&
      (!city || e.city === city) &&
      (!free || e.pricePaise === 0) &&
      (!q ||
        norm(`${e.title} ${e.venue} ${e.city} ${e.organiserName} ${e.language}`).includes(norm(q))),
  );

  const set = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const keep = params.toString() ? `?${params.toString()}` : '';

  return (
    <SiteLayout>
      <div className="site-wrap explore">
        <header className="explore-head">
          <h1>{q ? `Results for “${q}”` : (category ?? 'All shows')}</h1>
          <p>
            {query.loading && !query.data
              ? 'Loading shows…'
              : `${shown.length} ${shown.length === 1 ? 'show' : 'shows'}`}
          </p>
        </header>

        <SearchBox className="explore-search" />
        <div className="filters" role="group" aria-label="Filters">
          <div className="filter-row" aria-label="Category">
            <Link to={`/explore${keep}`} className={`fchip${!category ? ' is-on' : ''}`}>
              All
            </Link>
            {categories.map((c) => (
              <Link
                key={c}
                to={`/explore/${c}${keep}`}
                className={`fchip${category === c ? ' is-on' : ''}`}
                aria-current={category === c ? 'page' : undefined}
              >
                {c}
              </Link>
            ))}
          </div>
          <div className="filter-row">
            {(Object.keys(WHEN_LABELS) as WhenFilter[]).map((w) => (
              <button
                key={w}
                type="button"
                className={`fchip${when === w ? ' is-on' : ''}`}
                aria-pressed={when === w}
                onClick={() => set('when', w === 'any' ? null : w)}
              >
                {WHEN_LABELS[w]}
              </button>
            ))}
            <button
              type="button"
              className={`fchip${free ? ' is-on' : ''}`}
              aria-pressed={free}
              onClick={() => set('free', free ? null : '1')}
            >
              Free
            </button>
            {cities.length > 1 && (
              <select
                className="fselect"
                value={city}
                onChange={(e) => set('city', e.target.value || null)}
                aria-label="City"
              >
                <option value="">All cities</option>
                {cities.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            )}
          </div>
        </div>

        {query.error && (
          <p className="site-error" role="alert">
            {query.error}
          </p>
        )}
        {shown.length > 0 ? (
          <div className="egrid">
            {shown.map((e) => (
              <EventCard key={e.id} event={e} />
            ))}
          </div>
        ) : query.loading && !query.data ? (
          <CardSkeletons />
        ) : (
          !query.error && (
            <div className="site-empty">
              <h2>Nothing matches these filters</h2>
              <p>Try another date or category, or clear the search.</p>
              <button type="button" className="cta ghost" onClick={() => navigate('/explore')}>
                Clear filters
              </button>
            </div>
          )
        )}
      </div>
    </SiteLayout>
  );
}
