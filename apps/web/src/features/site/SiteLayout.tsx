import type { ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { Mark } from '../../components/Theatre';
import { BRAND } from '../../lib/brand';
import { useSite } from '../../lib/hooks';
import { SearchBox } from './SearchBox';

const NAV_CATEGORIES = ['Music', 'Comedy', 'Theatre', 'Festival'] as const;

function Footer() {
  const site = useSite();
  return (
    <footer className="site-foot">
      <div className="site-foot-in">
        <div>
          <Link to="/" className="site-brand">
            <Mark />
            <span className="site-brand-name">{BRAND}</span>
          </Link>
          <p>Plays, music, comedy and festivals near you. Pick your seat, pay, walk in.</p>
        </div>
        <div className="site-foot-links">
          <h2>Shows</h2>
          <Link to="/explore">All shows</Link>
          <Link to="/explore?when=weekend">This weekend</Link>
        </div>
        <div className="site-foot-links">
          <h2>Organisers</h2>
          <Link to="/login">Sign in</Link>
          {site?.phone && <a href={`tel:${site.phone.replace(/[^+\d]/g, '')}`}>{site.phone}</a>}
          {site?.email && <a href={`mailto:${site.email}`}>{site.email}</a>}
        </div>
        <div className="site-foot-links">
          <h2>Policies</h2>
          <Link to="/terms">Terms</Link>
          <Link to="/privacy">Privacy</Link>
          <Link to="/refunds">Refunds</Link>
        </div>
      </div>
    </footer>
  );
}

/** Public site frame: header, page, footer. `bare` drops browsing links. */
export function SiteLayout({
  children,
  bare = false,
  dark = false,
}: {
  children: ReactNode;
  bare?: boolean;
  /** The page starts with a dark stage, so the header joins it. */
  dark?: boolean;
}) {
  return (
    <div className={`site${dark ? ' is-dark-top' : ''}`}>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="site-head">
        <div className={`site-head-in${bare ? ' is-bare' : ''}`}>
          <Link to="/" className="site-brand" aria-label={`${BRAND} home`}>
            <Mark />
            <span className="site-brand-name">{BRAND}</span>
          </Link>
          {!bare && (
            <>
              <nav className="site-nav" aria-label="Shows">
                {NAV_CATEGORIES.map((c) => (
                  <NavLink key={c} to={`/explore/${c}`} className="site-nav-link">
                    {c}
                  </NavLink>
                ))}
                <NavLink to="/explore" end className="site-nav-link">
                  All shows
                </NavLink>
              </nav>
              <SearchBox />
              <Link to="/explore" className="site-find" aria-label="Search shows">
                <Icon name="search" />
              </Link>
            </>
          )}
          <Link to={bare ? '/explore' : '/login'} className="site-org">
            {bare ? 'All shows' : 'For organisers'}
          </Link>
        </div>
      </header>
      <main id="main" className="site-main">
        {children}
      </main>
      <Footer />
    </div>
  );
}
