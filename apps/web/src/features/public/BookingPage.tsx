import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { emailTicketsSchema } from '@et/shared';
import type { CustomerBookingDto, PublicEventDto, TicketDeliveryDto } from '@et/shared';
import { Icon } from '../../components/Icon';
import { CurtainUp } from '../../components/Theatre';
import { BookingStatusPill } from '../../components/status';
import { fmtDateTime, formatINR } from '../../lib/format';
import { api } from '../../lib/api';
import { errorMessage, useQuery } from '../../lib/hooks';
import { Pass } from '../site/Pass';
import { Poster } from '../site/Poster';
import { SiteLayout } from '../site/SiteLayout';
import { toneStyle, useHue } from '../site/tone';
import { showDay, showTime } from '../site/when';

/**
 * What the customer is told about their money. Only server-confirmed states are shown as success, and
 * every state that might involve money leaving their account says exactly what happens next.
 */
function PaymentBanner({ b }: { b: CustomerBookingDto }) {
  const p = b.payment;
  const amount = formatINR(
    p?.status === 'CAPTURED' || p?.status === 'REFUNDED' ? b.amountPaise : 0,
  );
  let tone: 'clock' | 'alert' = 'alert';
  let text: string | null = null;

  if (b.source === 'CASH' && b.status === 'CANCELLED') {
    text = b.needsRefund
      ? 'This event was cancelled. You paid in cash, so please collect your money from the organiser.'
      : 'The organiser cancelled this cash sale, so these tickets no longer work.';
  } else if (p?.refundStatus === 'PROCESSED') {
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

/** Passes side by side on desktop; on phones a swipeable stack, like a wallet. */
function Passes({
  booking,
  event,
  hue,
}: {
  booking: CustomerBookingDto;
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

/** A copy by email, asked for after paying so buying itself stays short. */
function EmailTickets({
  id,
  token,
  left,
  onSent,
}: {
  id: string;
  token: string;
  left: number;
  onSent: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [busy, setBusy] = useState(false);

  async function send(e: FormEvent) {
    e.preventDefault();
    const parsed = emailTicketsSchema.safeParse({ email });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Enter a valid email');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await api.public.emailTickets(id, token, parsed.data.email);
      setSentTo(parsed.data.email);
      setOpen(false);
      onSent();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  if (!left && !sentTo) return null;
  return (
    <div className="bk-wa">
      {!open && left > 0 && (
        <button type="button" className="cta ghost" onClick={() => setOpen(true)}>
          {sentTo ? 'Email again' : 'Email my tickets'}
        </button>
      )}
      {open && (
        <form className="bk-mail" onSubmit={(e) => void send(e)} noValidate>
          <input
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            aria-label="Your email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoFocus
          />
          <button type="submit" className="cta" disabled={busy || !email}>
            {busy ? 'Sending…' : 'Send'}
          </button>
        </form>
      )}
      {error && <em role="alert">{error}</em>}
      {sentTo && !open && (
        <small role="status">Sent to {sentTo}. Not there? Check the spam folder.</small>
      )}
    </div>
  );
}

/** Asking from the buyer's own WhatsApp proves the number is theirs, so nobody else is messaged. */
function GetOnWhatsApp({ delivery }: { delivery: TicketDeliveryDto }) {
  if (delivery.state !== 'TAP' || !delivery.link) return null;
  return (
    <div className="bk-wa">
      <a className="cta ghost" href={delivery.link} target="_blank" rel="noreferrer">
        Get tickets on WhatsApp
      </a>
      <small>WhatsApp opens with a message ready. Press send and your tickets come back.</small>
    </div>
  );
}

/** The page behind the booking link: payment status, then one pass per person. */
export function BookingPage() {
  const { id = '' } = useParams();
  const token = useSearchParams()[0].get('t') ?? '';
  // refresh = read + (throttled) re-check with the payment provider while the payment is still open.
  const [settled, setSettled] = useState(false);
  // Quick checks only while the payment is open; afterwards the page changes rarely.
  const data = useQuery(() => api.public.refresh(id, token), [id, token], settled ? 20_000 : 4000);
  const view = data.data;
  const b = view?.booking;
  const waiting = !b || b.status === 'PENDING' || view?.whatsapp.state === 'SENDING';
  useEffect(() => setSettled(!waiting), [waiting]);
  const e = view?.event;
  const hue = useHue(e?.id ?? id, e?.posterUrl ?? null);
  const paid = b?.status === 'PAID' && b.tickets.length > 0;

  // Straight from checkout the curtain opens on the tickets. Forget it at once, so a reload doesn't repeat it.
  const location = useLocation();
  const navigate = useNavigate();
  const [curtain] = useState(() => (location.state as { curtain?: boolean } | null)?.curtain);
  useEffect(() => {
    if (curtain) navigate(location.pathname + location.search, { replace: true, state: null });
  }, []);

  return (
    <SiteLayout bare>
      {curtain && <CurtainUp ready={!!view || !!data.error} />}
      {!view && (
        <div className="site-wrap">
          {data.error ? (
            <div className="site-empty">
              <h2>We couldn’t open this booking</h2>
              <p>Use your full booking link; it carries the key to your tickets.</p>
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
                    {b.amountPaise > 0 ? `, ${formatINR(b.amountPaise)} paid` : ''}
                    {b.chargePaise > 0 && ` (with ${formatINR(b.chargePaise)} platform charges)`}.
                    {view.whatsapp.state === 'SENT' && ' A copy is on your WhatsApp.'}
                    {view.whatsapp.state === 'SENDING' && ' A copy is on its way to your WhatsApp.'}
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
              <div className="bk-copies">
                <GetOnWhatsApp delivery={view.whatsapp} />
                <EmailTickets id={id} token={token} left={view.emailsLeft} onSent={data.reload} />
              </div>
            )}
            {paid && (
              <p className="bk-hint">Save this page’s link: it opens your tickets any time.</p>
            )}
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
                {b.chargePaise > 0 && (
                  <li>
                    Platform charges
                    <b>{formatINR(b.chargePaise)}</b>
                  </li>
                )}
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
