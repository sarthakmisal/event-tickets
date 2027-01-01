import { useRef } from 'react';
import type { PointerEvent } from 'react';
import type { TicketDto } from '@et/shared';
import { Icon } from '../../components/Icon';
import { QrImage } from '../../components/ui';
import { BRAND } from '../../lib/brand';
import { ticketLink } from '../../lib/config';
import { Poster } from './Poster';
import { showDay, showTime } from './when';

interface PassEvent {
  title: string;
  venue: string;
  city?: string;
  startsAt: string;
  posterUrl: string | null;
  id: string;
  category: string;
}

/** "Stalls · G-10" / "G-10" → the three boxes printed on a theatre ticket. */
function seatParts(label: string | null): { section?: string; row: string; seat: string } | null {
  if (!label) return null;
  const m = /^(?:(.*?)\s*[·,]?\s+)?([A-Za-z]{1,3})-(\d+)$/.exec(label.trim());
  if (!m) return null;
  return { section: m[1]?.replace(/[·,]\s*$/, '').trim() || undefined, row: m[2]!, seat: m[3]! };
}

/** ABCD EFGH IJ: easier to read out at the gate than one long string. */
const spaced = (code: string) => code.replace(/(.{4})(?=.)/g, '$1 ');

const STATE_TEXT: Partial<Record<TicketDto['state'], string>> = {
  INSIDE: 'Checked in',
  EXITED: 'Stepped out',
};

/**
 * The ticket, built like a wallet pass: the show on top in its own colour, a tear line, then the seat in
 * large type and the gate QR on a white plate (scanners need the contrast). It catches the light as the
 * pointer moves over it.
 */
export function Pass({
  ticket,
  event,
  index,
  total,
  hue,
  actions = 'all',
}: {
  ticket: TicketDto;
  event: PassEvent;
  index?: number;
  total?: number;
  hue: number;
  /** The single-ticket page is already the ticket, so it only offers the download. */
  actions?: 'all' | 'save';
}) {
  const ref = useRef<HTMLElement>(null);
  const seat = seatParts(ticket.seatLabel);
  const state = STATE_TEXT[ticket.state];
  const isVoid = ticket.state === 'VOID';

  const move = (e: PointerEvent) => {
    const el = ref.current;
    if (!el || e.pointerType !== 'mouse') return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${((e.clientX - r.left) / r.width) * 100}%`);
    el.style.setProperty('--my', `${((e.clientY - r.top) / r.height) * 100}%`);
  };

  return (
    <article
      ref={ref}
      className={`pass${isVoid ? ' is-void' : ''}`}
      style={{ ['--h' as string]: hue, ['--i' as string]: index ?? 0 }}
      onPointerMove={move}
      aria-label={`Ticket for ${ticket.attendeeName}`}
    >
      <div className="pass-top">
        <div className="pass-row">
          <span className="pass-brand">
            <Icon name="ticket" /> {BRAND}
          </span>
          {total !== undefined && total > 1 && index !== undefined && (
            <span className="pass-count">
              {index + 1} / {total}
            </span>
          )}
        </div>
        <div className="pass-head">
          <h3 className="pass-title">{event.title}</h3>
          <Poster event={event} className="pass-art" />
        </div>
        <dl className="pass-when">
          <div>
            <dt>Date</dt>
            <dd>{showDay(event.startsAt)}</dd>
          </div>
          <div>
            <dt>Time</dt>
            <dd>{showTime(event.startsAt)}</dd>
          </div>
        </dl>
        <p className="pass-venue">
          <Icon name="pin" />
          {event.venue}
          {event.city ? `, ${event.city}` : ''}
        </p>
      </div>

      <div className="pass-tear" aria-hidden="true" />

      <div className="pass-bottom">
        {seat ? (
          <dl className="pass-seat">
            {seat.section && (
              <div className="is-wide">
                <dt>Section</dt>
                <dd>{seat.section}</dd>
              </div>
            )}
            <div>
              <dt>Row</dt>
              <dd>{seat.row}</dd>
            </div>
            <div>
              <dt>Seat</dt>
              <dd>{seat.seat}</dd>
            </div>
          </dl>
        ) : (
          <dl className="pass-seat">
            <div className="is-wide">
              <dt>Entry</dt>
              <dd>{ticket.tierName ?? 'General'}</dd>
            </div>
          </dl>
        )}

        {state && <span className="pass-state">{state}</span>}
        <div className="pass-qr">
          <QrImage
            value={ticketLink(ticket.code)}
            size={196}
            label={`Gate QR for ${ticket.attendeeName}`}
          />
          {isVoid && <span className="pass-stamp">Cancelled</span>}
        </div>
        <code className="pass-code">{spaced(ticket.code)}</code>

        <div className="pass-holder">
          <div>
            <span>Guest</span>
            <b>{ticket.attendeeName}</b>
          </div>
          {seat && (
            <div>
              <span>Type</span>
              <b>{ticket.tierName ?? 'General'}</b>
            </div>
          )}
        </div>

        <div className="pass-actions">
          <a
            className="pass-btn"
            href={`/api/public/tickets/${ticket.code}/qr.png`}
            download={`ticket-${ticket.code}.png`}
          >
            <Icon name="download" /> Save QR
          </a>
          {actions === 'all' && (
            <a className="pass-btn" href={ticketLink(ticket.code)} target="_blank" rel="noreferrer">
              <Icon name="next" /> Open ticket
            </a>
          )}
        </div>
      </div>
      <span className="pass-glare" aria-hidden="true" />
    </article>
  );
}
