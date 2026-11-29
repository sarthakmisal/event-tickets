import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { expandLayout, seatLabel } from '@et/shared';
import type { Seat, SeatLayout } from '@et/shared';
import { formatINR } from '../lib/format';
import { Icon } from './Icon';

/** One seat cell, in SVG units. */
const U = 30;
const R = 11.5;

export interface SeatMapTier {
  id: string;
  name: string;
  color: string;
  pricePaise: number;
}

export type SeatStatus = 'available' | 'selected' | 'held' | 'sold' | 'blocked';

interface Props {
  layout: SeatLayout;
  tiers: SeatMapTier[];
  sold?: Set<string>;
  held?: Set<string>;
  selected?: Set<string>;
  /** Editor: blocked seats are drawn and clickable (to unblock). */
  editing?: boolean;
  onSeat?: (seat: Seat, status: SeatStatus) => void;
  /** Tier to emphasise (others fade), e.g. while hovering the price legend. */
  focusTier?: string | null;
}

/**
 * The hall as seen from the stage: stage glow on top, sections and rows below, every seat a circle
 * ringed in its ticket type's colour. Pans by scrolling, zooms with the buttons, fits the width first.
 */
export function SeatMap({
  layout,
  tiers,
  sold,
  held,
  selected,
  editing = false,
  onSeat,
  focusTier = null,
}: Props) {
  const expanded = useMemo(() => expandLayout(layout), [layout]);
  const tierById = useMemo(() => new Map(tiers.map((t) => [t.id, t])), [tiers]);
  const blocked = useMemo(() => new Set(layout.blocked), [layout.blocked]);
  const wrap = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(1);
  const [zoom, setZoom] = useState(1);

  const left = -2 * U;
  const top = -3.4 * U;
  const vbWidth = (expanded.width + 4) * U;
  const vbHeight = (expanded.height + 3.8) * U;

  // Fit the whole hall to the available width (never enlarge past natural size). On phones never shrink
  // seats below a tappable size: the hall then pans sideways, starting from the centre.
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return undefined;
    const measure = () => {
      const width = el.clientWidth - 8;
      const tappable = width < 700 ? 0.72 : 0;
      setFit(Math.min(1, Math.max(tappable, width / vbWidth)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [vbWidth]);
  useEffect(() => setZoom(1), [vbWidth]);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (el && el.scrollWidth > el.clientWidth)
      el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
  }, [fit, zoom]);

  const scale = fit * zoom;
  const statusOf = (seat: Seat): SeatStatus =>
    blocked.has(seat.key)
      ? 'blocked'
      : selected?.has(seat.key)
        ? 'selected'
        : sold?.has(seat.key)
          ? 'sold'
          : held?.has(seat.key)
            ? 'held'
            : 'available';

  const clickable = (status: SeatStatus) =>
    editing ? true : status === 'available' || status === 'selected';

  const press = (seat: Seat, status: SeatStatus) => {
    if (onSeat && clickable(status)) onSeat(seat, status);
  };
  const onKey = (e: KeyboardEvent, seat: Seat, status: SeatStatus) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      press(seat, status);
    }
  };

  const stageW = Math.min(expanded.width * U * 0.7, 18 * U);
  const cx = (expanded.width * U) / 2 - U / 2;

  return (
    <div className="seatmap">
      <div className="seatmap-zoom" role="group" aria-label="Zoom">
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(4, z * 1.35))}
          aria-label="Zoom in"
        >
          <Icon name="plus" />
        </button>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(1, z / 1.35))}
          aria-label="Zoom out"
          disabled={zoom <= 1}
        >
          <Icon name="minus" />
        </button>
      </div>
      <div className="seatmap-scroll" ref={wrap}>
        <svg
          viewBox={`${left} ${top} ${vbWidth} ${vbHeight}`}
          width={vbWidth * scale}
          height={vbHeight * scale}
          className="seatmap-svg"
          role="img"
          aria-label="Seat map"
        >
          <defs>
            <radialGradient id="stage-glow" cx="50%" cy="0%" r="70%">
              <stop offset="0%" stopColor="#18172b" stopOpacity="0.07" />
              <stop offset="100%" stopColor="#18172b" stopOpacity="0" />
            </radialGradient>
          </defs>
          <ellipse
            cx={cx}
            cy={top + 0.6 * U}
            rx={stageW * 0.9}
            ry={2.4 * U}
            fill="url(#stage-glow)"
          />
          <path
            d={`M ${cx - stageW / 2} ${top + 0.9 * U} Q ${cx} ${top + 2.1 * U} ${cx + stageW / 2} ${top + 0.9 * U}`}
            className="seatmap-stage"
          />
          <text x={cx} y={top + 1.1 * U} className="seatmap-stage-label" textAnchor="middle">
            {layout.stage || 'Stage'}
          </text>

          {expanded.sectionTitles.map((s) => (
            <text
              key={`t-${s.y}`}
              x={cx}
              y={s.y * U + U * 0.15}
              className="seatmap-section"
              textAnchor="middle"
            >
              {s.name}
            </text>
          ))}
          {expanded.rowLabels.map((r) => (
            <g key={`r-${r.y}`} className="seatmap-row">
              <text x={(r.left - 1.1) * U} y={r.y * U + 4} textAnchor="middle">
                {r.label}
              </text>
              <text x={(r.right + 1.1) * U} y={r.y * U + 4} textAnchor="middle">
                {r.label}
              </text>
            </g>
          ))}

          {expanded.seats.map((seat) => {
            const status = statusOf(seat);
            const tier = tierById.get(seat.tierId);
            const color = tier?.color ?? '#8b8aa3';
            const faded = focusTier !== null && focusTier !== seat.tierId;
            const label = `${tier?.name ?? ''}, row ${seat.row} seat ${seat.number}, ${
              tier ? formatINR(tier.pricePaise) : ''
            }, ${status}`;
            const canPress = onSeat !== undefined && clickable(status);
            return (
              <g
                key={seat.key}
                transform={`translate(${seat.x * U} ${seat.y * U})`}
                className={`seat is-${status}${faded ? ' is-faded' : ''}${canPress ? ' can-press' : ''}`}
                style={{ ['--tier' as string]: color }}
                role={canPress ? 'button' : undefined}
                tabIndex={canPress && status !== 'blocked' ? 0 : undefined}
                aria-label={label}
                aria-pressed={status === 'selected' ? true : undefined}
                onClick={() => press(seat, status)}
                onKeyDown={(e) => onKey(e, seat, status)}
              >
                <title>{`${tier?.name ?? ''} ${seatLabel(seat)}`}</title>
                <circle r={R} />
                {status === 'blocked' ? (
                  <path d="M-4 -4 L4 4 M4 -4 L-4 4" className="seat-x" />
                ) : (
                  <text y={3.6} textAnchor="middle">
                    {seat.number}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}

/**
 * Picks seats like a box office: clicking a free seat takes it and the free seats to its right in the
 * same row and ticket type (up to the number wanted). Clicking a picked seat drops it; clicking once all
 * are picked starts a new block there.
 */
export function pickSeats(
  layout: SeatLayout,
  current: string[],
  seat: Seat,
  wanted: number,
  isFree: (key: string) => boolean,
): string[] {
  if (current.includes(seat.key)) return current.filter((k) => k !== seat.key);
  const base = current.length >= wanted ? [] : current;
  const room = wanted - base.length;
  const row = expandLayout(layout)
    .seats.filter((s) => s.sectionId === seat.sectionId && s.row === seat.row)
    .sort((a, b) => a.x - b.x);
  const block: string[] = [];
  let lastX = seat.x - 1;
  for (const s of row) {
    if (s.x < seat.x) continue;
    if (block.length >= room) break;
    if (s.x !== lastX + 1 || s.tierId !== seat.tierId) break; // stop at an aisle or a type change
    if (!isFree(s.key) || base.includes(s.key)) break;
    block.push(s.key);
    lastX = s.x;
  }
  return [...base, ...block];
}
