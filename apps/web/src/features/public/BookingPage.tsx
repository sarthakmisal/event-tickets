import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useState } from 'react';
import type { BookingDto, PublicEventDto } from '@et/shared';
import { Icon } from '../../components/Icon';
import { BookingStatusPill } from '../../components/status';
import { fmtDateTime, formatINR } from '../../lib/format';
import { api } from '../../lib/api';
import { useQuery } from '../../lib/hooks';
import { Pass } from '../site/Pass';
import { Poster } from '../site/Poster';
import { SiteLayout } from '../site/SiteLayout';
import { toneStyle, useHue } from '../site/tone';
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

/** The page behind the WhatsApp link: payment status and one ticket stub per person. */
/** Passes side by side on desktop; on phones a swipeable stack, like a wallet. */
function Passes({
  booking,
  event,
  hue,
}: {
  booking: BookingDto;
  event: PublicEventDto;
  hue: number;
}) {
  const [at, setAt] = useState(0);
  const n = booking.tickets.length;
  return (
    <div className="passes-wrap">
      <div
        className={`passes${n === 1 ? ' is-single' : ''}`}
        onScroll={(e) => {
          const el = e.currentTarget;
          const card = el.firstElementChild as HTMLElement | null;
          if (card) setAt(Math.round(el.scrollLeft / (card.offsetWidth + 16)));
        }}
      >
        {booking.tickets.map((t, i) => (
          <Pass key={t.id} ticket={t} event={event} index={i} total={n} hue={hue} />
        ))}
      </div>
      {n > 1 && (
        <div className="passes-dots" aria-hidden="true">
          {booking.tickets.map((t, i) => (
            <i key={t.id} className={i === at ? 'is-on' : ''} />
          ))}
        </div>
      )}
    </div>
  );
}

/** The page behind the WhatsApp link: payment status, then one pass per person. */
export function BookingPage() {
  const { id = '' } = useParams();
  const token = useSearchParams()[0].get('t') ?? '';
  // refresh = read + (throttled) re-check with the payment provider while the payment is still open.
  const data = useQuery(() => api.public.refresh(id, token), [id, token], 4000);
  const view = data.data;
  const b = view?.booking;
  const e = view?.event;
  const hue = useHue(e?.id ?? id, e?.posterUrl ?? null);
  const paid = b?.status === 'PAID' && b.tickets.length > 0;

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
        <div className={`bk${paid ? ' is-paid' : ''}`} style={toneStyle(hue)}>
          <div className="bk-glow" aria-hidden="true" />
          <div className="site-wrap bk-in">
            <header className="bk-head">
              {paid ? (
                <>
                  <span className="bk-ok">
                    <Icon name="check" /> Booking confirmed
                  </span>
                  <h1>You’re going to {e.title}</h1>
                  <p className="bk-meta">
                    {b.quantity} {b.quantity === 1 ? 'ticket' : 'tickets'} for {b.customerName}
                    {b.amountPaise > 0 ? `, ${formatINR(b.amountPaise)} paid` : ''}. A copy is on
                    your WhatsApp.
                  </p>
                </>
              ) : (
                <div className="bk-pending">
                  <Poster event={e} className="bk-poster" />
                  <div>
                    <BookingStatusPill status={b.status} />
                    <h1>{e.title}</h1>
                    <p className="bk-meta">
                      {showDay(e.startsAt)}, {showTime(e.startsAt)}, {e.venue}
                    </p>
                    <p className="bk-meta">
                      {b.customerName}, {b.quantity} {b.quantity === 1 ? 'ticket' : 'tickets'},{' '}
                      {b.amountPaise === 0 ? 'free' : formatINR(b.amountPaise)}
                    </p>
                  </div>
                </div>
              )}
            </header>
            <PaymentBanner b={b} />
            {paid && <Passes booking={b} event={e} hue={hue} />}
            {paid && (
              <p className="bk-hint">
                <Icon name="qr" /> Each guest shows their own QR at the gate. Turn your screen
                brightness up; a screenshot works too.
              </p>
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
            <Link to="/" className="textbtn bk-more">
              Find more shows
            </Link>
          </div>
        </div>
      )}
    </SiteLayout>
  );
}
