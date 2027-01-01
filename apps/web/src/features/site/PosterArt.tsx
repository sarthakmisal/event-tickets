import type { CSSProperties } from 'react';
import { hueOf } from '../../lib/format';

/** Ink pairs for shows without an uploaded poster. `hue` tints that show's pages and tickets to match. */
const INKS = [
  { bg: '#6d1039', fg: '#f0bf62', hue: 334 },
  { bg: '#0f4b4e', fg: '#f2c063', hue: 182 },
  { bg: '#232e66', fg: '#f0a35e', hue: 230 },
  { bg: '#e3a12b', fg: '#4a0d27', hue: 34 },
  { bg: '#b6402a', fg: '#fbe0ae', hue: 10 },
  { bg: '#25513c', fg: '#edc56d', hue: 152 },
  { bg: '#a92560', fg: '#ffd59b', hue: 330 },
  { bg: '#1c3a57', fg: '#f3bfa4', hue: 208 },
] as const;
export const inksOf = (id: string) => INKS[hueOf(id) % INKS.length]!;

const BG = 'var(--art-bg)';
const ring = (n: number, r: number, cx: number, cy: number) =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2 - Math.PI / 2;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a), (a * 180) / Math.PI] as const;
  });

/** Two-colour drawings, one per kind of show, on a 100 x 125 sheet. */
function Motif({ category }: { category: string }) {
  switch (category) {
    case 'Music': // a pair of tabla, seen from above
      return (
        <>
          <circle cx="36" cy="46" r="42" />
          <circle cx="36" cy="46" r="35" fill={BG} />
          <circle cx="36" cy="46" r="31" />
          <circle cx="42" cy="50" r="13" fill={BG} />
          <circle cx="80" cy="102" r="27" />
          <circle cx="80" cy="102" r="21.5" fill={BG} />
          <circle cx="80" cy="102" r="18" />
          <circle cx="80" cy="102" r="8" fill={BG} />
        </>
      );
    case 'Comedy': // a grin
      return (
        <>
          <path d="M10 62h80a40 40 0 0 1-80 0z" />
          <path d="M18 62h64v9a4 4 0 0 1-4 4H22a4 4 0 0 1-4-4z" fill={BG} />
          <path d="M34 62v13M50 62v13M66 62v13" stroke="currentColor" strokeWidth="2.4" />
          <path
            d="M16 42a13 13 0 0 1 26 0M58 42a13 13 0 0 1 26 0"
            fill="none"
            stroke="currentColor"
            strokeWidth="7"
            strokeLinecap="round"
          />
        </>
      );
    case 'Theatre': // the curtain, and the light it opens on
      return (
        <>
          <circle cx="50" cy="96" r="22" />
          <path d="M0 0h50C50 44 34 74 12 84v41H0zM100 0H50c0 44 16 74 38 84v41h12z" />
          <path
            d="M14 0c0 34-3 60-9 84M27 0c0 34-6 58-17 80M39 0c0 34-9 58-24 78M86 0c0 34 3 60 9 84M73 0c0 34 6 58 17 80M61 0c0 34 9 58 24 78"
            fill="none"
            stroke={BG}
            strokeWidth="2.4"
          />
        </>
      );
    case 'Dance': // a ghagra in full turn
      return (
        <>
          {ring(16, 29, 50, 60).map(([x, y, a]) => (
            <ellipse key={a} cx={x} cy={y} rx="18" ry="5" transform={`rotate(${a} ${x} ${y})`} />
          ))}
          <circle cx="50" cy="60" r="16" />
          <circle cx="50" cy="60" r="11" fill={BG} />
          <circle cx="50" cy="60" r="6" />
        </>
      );
    case 'Workshop': // set square, compass, block
      return (
        <>
          <path d="M10 12h46v46H10z" />
          <circle cx="66" cy="62" r="27" stroke={BG} strokeWidth="4" />
          <path d="M8 114l36-52 36 52z" stroke={BG} strokeWidth="4" />
          <circle cx="44" cy="98" r="7" fill={BG} />
        </>
      );
    case 'Festival': // marigold strings over a rangoli
      return (
        <>
          {[4, 7, 5, 8, 5, 7, 4].map((n, col) =>
            Array.from({ length: n }, (_, i) => (
              <circle key={`${col}-${i}`} cx={5 + col * 15} cy={3 + i * 9.6} r="4.8" />
            )),
          )}
          {ring(16, 34, 50, 125).map(([x, y, a]) => (
            <ellipse key={a} cx={x} cy={y} rx="9" ry="5.4" transform={`rotate(${a} ${x} ${y})`} />
          ))}
          <circle cx="50" cy="125" r="21" />
          <circle cx="50" cy="125" r="13" fill={BG} />
          <circle cx="50" cy="125" r="6" />
        </>
      );
    case 'Sports': // lanes of a running track
      return (
        <g fill="none" stroke="currentColor" strokeWidth="6">
          {[0, 1, 2, 3].map((i) => (
            <rect
              key={i}
              x={8 + i * 10.5}
              y={12 + i * 10.5}
              width={84 - i * 21}
              height={101 - i * 21}
              rx={42 - i * 10.5}
            />
          ))}
        </g>
      );
    case 'Kids': // a kite
      return (
        <>
          <path d="M56 8l32 34-40 40-28-36z" />
          <path d="M56 8l-8 74M20 46l68-4" stroke={BG} strokeWidth="2.6" />
          <path d="M48 82c-14 10 14 16 0 38" fill="none" stroke="currentColor" strokeWidth="2.6" />
          <path d="M36 92l10 6-10 6zM60 92l-10 6 10 6zM40 110l9 5-9 5zM58 110l-9 5 9 5z" />
        </>
      );
    case 'Spiritual': // a lit lamp in a lotus
      return (
        <>
          <path d="M50 10c14 17 18 26 18 34a18 18 0 0 1-36 0c0-8 4-17 18-34z" />
          <path d="M50 32c6 8 8 11 8 15a8 8 0 0 1-16 0c0-4 2-7 8-15z" fill={BG} />
          <path d="M4 74c18-2 32 6 40 22-20 4-34-4-40-22zM96 74c-18-2-32 6-40 22 20 4 34-4 40-22z" />
          <path d="M50 66c12 10 14 24 0 38-14-14-12-28 0-38z" stroke={BG} strokeWidth="2.4" />
        </>
      );
    case 'Screening': // the projector's reel and its beam
      return (
        <>
          <circle cx="40" cy="44" r="34" />
          <circle cx="40" cy="44" r="4" fill={BG} />
          {ring(5, 19, 40, 44).map(([x, y]) => (
            <circle key={x} cx={x} cy={y} r="7.6" fill={BG} />
          ))}
          <path d="M20 92h80v26H20z" />
          {Array.from({ length: 8 }, (_, i) => (
            <path
              key={i}
              d={`M${24 + i * 10} 95.5h5v4h-5zM${24 + i * 10} 110.5h5v4h-5z`}
              fill={BG}
            />
          ))}
        </>
      );
    default: // a ticket, torn along the line
      return (
        <g transform="rotate(-24 50 62)">
          <path d="M4 38h92v16a8 8 0 0 0 0 16v16H4V70a8 8 0 0 0 0-16z" />
          <path d="M68 41v42" stroke={BG} strokeWidth="2.6" strokeDasharray="5 4" />
          <path d="M18 54h36M18 66h24" stroke={BG} strokeWidth="4" />
        </g>
      );
  }
}

export function PosterArt({
  id = '',
  ink,
  category,
  label,
  className = '',
}: {
  id?: string;
  /** A fixed ink pair instead of the one picked from the id. */
  ink?: number;
  category: string;
  label: string;
  className?: string;
}) {
  const inks = ink === undefined ? inksOf(id) : INKS[ink % INKS.length]!;
  return (
    <svg
      className={`poster poster-art ${className}`}
      viewBox="0 0 100 125"
      preserveAspectRatio="xMidYMid slice"
      fill="currentColor"
      style={{ ['--art-bg' as string]: inks.bg, ['--art-fg' as string]: inks.fg } as CSSProperties}
      role="img"
      aria-label={label}
    >
      <Motif category={category} />
    </svg>
  );
}
