import { useRef } from 'react';
import type { CSSProperties, PointerEvent } from 'react';
import type { PublicEventDto } from '@et/shared';
import { Poster } from './Poster';

/** How far poster `i` sits from the middle one, going round the short way. */
function offset(i: number, at: number, n: number): number {
  const d = (((i - at) % n) + n) % n;
  return d > n / 2 ? d - n : d;
}

/** Posters side by side in depth: tap or swipe to bring one forward, tap the front one to open it. */
export function Covers({
  events,
  index,
  onPick,
  onOpen,
}: {
  events: PublicEventDto[];
  index: number;
  onPick: (i: number) => void;
  onOpen: (e: PublicEventDto, poster: HTMLElement) => void;
}) {
  const start = useRef<number | null>(null);
  const swiped = useRef(false);
  const n = events.length;

  const up = (e: PointerEvent) => {
    if (start.current === null) return;
    const dx = e.clientX - start.current;
    start.current = null;
    swiped.current = Math.abs(dx) > 36;
    if (swiped.current && n > 1) onPick((index + (dx < 0 ? 1 : -1) + n) % n);
  };

  return (
    <div
      className="covers"
      onPointerDown={(e) => {
        start.current = e.clientX;
        swiped.current = false;
      }}
      onPointerUp={up}
      onPointerLeave={up}
      onPointerCancel={() => {
        start.current = null;
      }}
    >
      {events.map((e, i) => {
        const d = offset(i, index, n);
        return (
          <button
            key={e.id}
            type="button"
            className="cover"
            data-far={Math.abs(d) > 1 ? '' : undefined}
            style={{ ['--d' as string]: d, ['--a' as string]: Math.abs(d) } as CSSProperties}
            aria-label={d === 0 ? `Open ${e.title}` : `Show ${e.title}`}
            tabIndex={d === 0 ? 0 : -1}
            onClick={(ev) => {
              if (swiped.current) return;
              if (d === 0) onOpen(e, ev.currentTarget);
              else onPick(i);
            }}
          >
            <Poster event={e} eager={Math.abs(d) <= 1} />
          </button>
        );
      })}
    </div>
  );
}
