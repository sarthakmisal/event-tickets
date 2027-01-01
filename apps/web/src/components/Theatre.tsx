import { useEffect, useState } from 'react';
import { BRAND } from '../lib/brand';
import { PosterArt } from '../features/site/PosterArt';
import { Icon } from './Icon';

/** Our mark: a ticket with the third bell on it. */
export function Mark() {
  return (
    <svg className="mark" viewBox="0 0 34 34" aria-hidden="true">
      <path d="M3 7h28v6.2a3.8 3.8 0 0 0 0 7.6V27H3v-6.2a3.8 3.8 0 0 0 0-7.6z" fill="#f2cd84" />
      <path
        d="M17 9.5a1.3 1.3 0 0 1 1.3 1.3c2.3.6 3.6 2.5 3.6 5 0 2.8.5 4.2 1.7 5.3H10.4c1.2-1.1 1.7-2.5 1.7-5.3 0-2.5 1.3-4.4 3.6-5A1.3 1.3 0 0 1 17 9.5zM15.2 22.3h3.6a1.8 1.8 0 0 1-3.6 0z"
        fill="#6d1039"
      />
    </svg>
  );
}

/** One to three bells: in Marathi theatre the show begins at the third. */
export const Bells = ({ n }: { n: number }) => (
  <span className="bellset" aria-hidden="true">
    {Array.from({ length: n }, (_, i) => (
      <Icon key={i} name="bell" />
    ))}
  </span>
);

/** Closed until `ready`, then opens once and removes itself. Decoration only: it never blocks a tap. */
export function CurtainUp({ ready }: { ready: boolean }) {
  const [gone, setGone] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    if (!ready || gone) return undefined;
    const t = setTimeout(() => setGone(true), 1900);
    return () => clearTimeout(t);
  }, [ready, gone]);
  // Whatever happens to the request, the page is never left behind the curtain.
  useEffect(() => {
    const t = setTimeout(() => setGone(true), 6000);
    return () => clearTimeout(t);
  }, []);
  if (gone) return null;
  return (
    <div className={`curtain${ready ? ' is-open' : ''}`} aria-hidden="true">
      <i />
      <i />
      <span>
        <Icon name="bell" />
        <Icon name="bell" />
        <Icon name="bell" />
      </span>
    </div>
  );
}

const WALL = [
  'Music',
  'Festival',
  'Dance',
  'Comedy',
  'Theatre',
  'Screening',
  'Spiritual',
  'Kids',
  'Sports',
] as const;

/** Frame for sign-in and password pages: a wall of show prints, and the form. */
export function Door({ children }: { children: React.ReactNode }) {
  return (
    <div className="door">
      <div className="door-wall" aria-hidden="true">
        <div className="door-tiles">
          {WALL.map((c, i) => (
            <PosterArt key={c} ink={(i * 3) % 8} category={c} label="" />
          ))}
        </div>
      </div>
      <main className="door-form">
        <div className="door-card">
          <span className="door-brand">
            <Mark />
            {BRAND}
          </span>
          {children}
        </div>
      </main>
    </div>
  );
}
