import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Link, NavLink, useNavigate, useSearchParams } from 'react-router-dom';
import { EVENT_CATEGORIES } from '@et/shared';
import { Icon } from '../../components/Icon';

const NAV_CATEGORIES = ['Music', 'Comedy', 'Theatre', 'Festival', 'Workshop'] as const;

/** Public site frame: brand, category navigation, search, organiser entry, footer. */
export function SiteLayout({ children, bare = false }: { children: ReactNode; bare?: boolean }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  useEffect(() => setQ(params.get('q') ?? ''), [params]);

  function search(e: FormEvent) {
    e.preventDefault();
    navigate(q.trim() ? `/explore?q=${encodeURIComponent(q.trim())}` : '/explore');
  }

  return (
    <div className="site">
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="site-head">
        <div className="site-head-in">
          <Link to="/" className="site-brand" aria-label="Event Tickets home">
            <span className="site-brand-mark" aria-hidden="true">
              <Icon name="ticket" />
            </span>
            <span className="site-brand-name">Event Tickets</span>
          </Link>
          {!bare && (
            <nav className="site-nav" aria-label="Categories">
              {NAV_CATEGORIES.map((c) => (
                <NavLink key={c} to={`/explore/${c}`} className="site-nav-link">
                  {c}
                </NavLink>
              ))}
              <NavLink to="/explore" end className="site-nav-link">
                All shows
              </NavLink>
            </nav>
          )}
          {!bare && (
            <form className="site-search" role="search" onSubmit={search}>
              <Icon name="search" />
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search shows, artists, venues"
                aria-label="Search shows"
              />
            </form>
          )}
          <Link to="/login" className="site-org">
            For organisers
          </Link>
        </div>
        {!bare && (
          <nav className="site-cats-m" aria-label="Categories">
            <NavLink to="/explore" end>
              All
            </NavLink>
            {EVENT_CATEGORIES.filter((c) => c !== 'Other').map((c) => (
              <NavLink key={c} to={`/explore/${c}`}>
                {c}
              </NavLink>
            ))}
          </nav>
        )}
      </header>
      <main id="main" className="site-main">
        {children}
      </main>
      <footer className="site-foot">
        <div className="site-foot-in">
          <div>
            <b>Event Tickets</b>
            <p>
              Live shows, plays and concerts near you. Pay securely with UPI or card; tickets arrive
              on WhatsApp.
            </p>
          </div>
          <div className="site-foot-links">
            <Link to="/explore">All shows</Link>
            <Link to="/login">Sell tickets for your event</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
