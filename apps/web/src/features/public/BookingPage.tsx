import { Link, useParams, useSearchParams } from 'react-router-dom';
import type { BookingDto, PublicEventDto, TicketDto } from '@et/shared';
import { Icon } from '../../components/Icon';
import { BookingStatusPill, TicketStatePill } from '../../components/status';
import { QrImage } from '../../components/ui';
import { api } from '../../lib/api';
import { ticketLink } from '../../lib/config';
import { fmtDateTime, formatINR } from '../../lib/format';
import { useQuery } from '../../lib/hooks';
import { Poster } from '../site/Poster';
import { SiteLayout } from '../site/SiteLayout';
import { showDay, showTime } from '../site/when';

/**
 * What the customer is told about their money. Only server-confirmed states are shown as success, and
 * every state that might involve money leaving their account says exactly what happens next.
 */
function PaymentBanner({ b }: { b: BookingDto }) {
  const p = b.payment;
  const amount = formatINR(
    p?.status === 'CAPTURED' || p?.status === 'REFUNDED' ? b.amountPaise : 0,
  );
  let tone: 'clock' | 'alert' = 'alert';
  let text: string | null = null;

  if (p?.refundStatus === 'PROCESSED') {
    text = `Your payment of ${formatINR(b.amountPaise)} was refunded${
      p.refundedAt ? ` on ${fmtDateTime(p.refundedAt)}` : ''
    }. Banks take 5–7 working days to show it in your account.`;
  } else if (p?.refundStatus === 'FAILED') {
    text =
      'We could not refund your payment automatically. The organiser has been alerted and will refund you directly.';
  } else if (p?.refundStatus === 'PENDING' || (b.needsRefund && p?.status === 'CAPTURED')) {
    text = `We received ${amount}, but ${
      b.status === 'PAID'
        ? 'this event was cancelled'
        : 'the seats ran out before your payment completed'
    }. A full refund has been started automatically; banks take 5–7 working days.`;
  } else if (b.status === 'PENDING') {
    if (p?.status === 'FAILED') {
      text = `Your last payment attempt failed${
        p.failureReason ? ` (${p.failureReason})` : ''
      }. No money was taken. Go back to the event to try again.`;
    } else {
      tone = 'clock';
      text =
        'We are confirming your payment with the bank. This page updates by itself, please don’t pay again.';
    }
  } else if (b.status === 'EXPIRED' || b.status === 'CANCELLED') {
    text =
      b.status === 'EXPIRED'
        ? 'This booking expired before payment completed, and no payment has reached us. If money left your account, it is refunded automatically within a few days.'
        : 'This booking was cancelled. No payment has reached us for it. If money left your account, it is refunded automatically within a few days.';
  }
  if (!text) return null;
  return (
    <div className="banner" role="status">
      <Icon name={tone} />
      {text}
    </div>
  );
}

/** One ticket as a perforated stub: who, what, where on the left; the gate QR on the right. */
function TicketStub({
  ticket,
  event,
  index,
  total,
}: {
  ticket: TicketDto;
  event: PublicEventDto;
  index: number;
  total: number;
}) {
  const used = ticket.state !== 'ISSUED';
  return (
    <article
      className={`stub${ticket.state === 'VOID' ? ' is-void' : ''}`}
      aria-label={`Ticket ${index + 1}`}
    >
      <div className="stub-main">
        <span className="stub-count">
          Ticket {index + 1} of {total}
        </span>
        <b className="stub-name">{ticket.attendeeName}</b>
        <div className="stub-grid">
          <div>
            <span>Type</span>
            <b>{ticket.tierName ?? 'General'}</b>
          </div>
          {ticket.seatLabel && (
            <div>
              <span>Seat</span>
              <b>{ticket.seatLabel}</b>
            </div>
          )}
          <div>
            <span>Date</span>
            <b>{showDay(event.startsAt)}</b>
          </div>
          <div>
            <span>Time</span>
            <b>{showTime(event.startsAt)}</b>
          </div>
        </div>
        {used && <TicketStatePill state={ticket.state} />}
      </div>
      <div className="stub-qr">
        <QrImage
          value={ticketLink(ticket.code)}
          size={148}
          label={`QR for ${ticket.attendeeName}`}
        />
        <code>{ticket.code}</code>
        <a
          className="textbtn"
          href={`/api/public/tickets/${ticket.code}/qr.png`}
          download={`ticket-${ticket.code}.png`}
        >
          <Icon name="download" /> Save QR
        </a>
      </div>
    </article>
  );
}

/** The page behind the WhatsApp link: payment status and one ticket stub per person. */
export function BookingPage() {
  const { id = '' } = useParams();
  const token = useSearchParams()[0].get('t') ?? '';
  // refresh = read + (throttled) re-check with the payment provider while the payment is still open.
  const data = useQuery(() => api.public.refresh(id, token), [id, token], 4000);
  const view = data.data;
  const b = view?.booking;
  const e = view?.event;

  return (
    <SiteLayout bare>
      {!view && (
        <div className="site-wrap">
          {data.error ? (
            <div className="site-empty">
              <h2>We couldn’t open this booking</h2>
              <p>Use the link from your WhatsApp message; it carries the key to your tickets.</p>
            </div>
          ) : (
            <div className="ev-skeleton" aria-busy="true" />
          )}
        </div>
      )}
      {b && e && (
        <div className="site-wrap bk">
          <header className="bk-head">
            <Poster event={e} className="bk-poster" />
            <div>
              <p className="bk-status">
                {b.status === 'PAID' ? (
                  <span className="bk-ok">
                    <Icon name="check" /> Booking confirmed
                  </span>
                ) : (
                  <BookingStatusPill status={b.status} />
                )}
              </p>
              <h1>{e.title}</h1>
              <p className="bk-meta">
                <span>
                  <Icon name="calendar" /> {showDay(e.startsAt)}, {showTime(e.startsAt)}
                </span>
                <span>
                  <Icon name="pin" /> {e.venue}
                  {e.city ? `, ${e.city}` : ''}
                </span>
              </p>
              <p className="bk-who">
                {b.customerName}, {b.quantity} {b.quantity === 1 ? 'ticket' : 'tickets'},{' '}
                {b.amountPaise === 0 ? 'free' : formatINR(b.amountPaise)}
              </p>
            </div>
          </header>
          <PaymentBanner b={b} />
          {b.status === 'PAID' && b.tickets.length > 0 && (
            <>
              <p className="bk-hint">
                Show each QR at the gate. Everyone scans their own ticket; a screenshot works too.
              </p>
              <div className="stubs">
                {b.tickets.map((t, i) => (
                  <TicketStub key={t.id} ticket={t} event={e} index={i} total={b.tickets.length} />
                ))}
              </div>
            </>
          )}
          {b.status !== 'PAID' && b.items.length > 0 && (
            <ul className="bk-items">
              {b.items.map((it, i) => (
                <li key={i}>
                  {it.tierName}
                  {it.seatLabel ? `, ${it.seatLabel}` : ''}
                  <b>{formatINR(it.pricePaise)}</b>
                </li>
              ))}
            </ul>
          )}
          <Link to="/" className="textbtn">
            Find more shows
          </Link>
        </div>
      )}
    </SiteLayout>
  );
}
