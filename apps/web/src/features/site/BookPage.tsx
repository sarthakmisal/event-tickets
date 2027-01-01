import { useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { CreatedBookingDto, CreateBookingInput, PublicEventDto, SeatMapDto } from '@et/shared';
import { chargeOn, createBookingSchema, expandLayout, seatLabel } from '@et/shared';
import { Icon } from '../../components/Icon';
import { pickSeats, SeatMap } from '../../components/SeatMap';
import { useToast } from '../../components/ui';
import { api, ApiError } from '../../lib/api';
import { formatINR } from '../../lib/format';
import { errorMessage, useQuery } from '../../lib/hooks';
import { payWithRazorpay } from '../public/checkout';
import { recall } from './known';
import { Poster } from './Poster';
import { SiteLayout } from './SiteLayout';
import { SiteModal } from './SiteModal';
import { toneStyle, useHue } from './tone';
import { showDay, showTime } from './when';

/** Whatever was typed or autofilled (+91 98765 43210, 098765…, 98765-43210) → 10 digits. */
function tenDigits(raw: string): string {
  let d = raw.replace(/\D/g, '');
  if (d.length > 10 && d.startsWith('91')) d = d.slice(2);
  if (d.length > 10 && d.startsWith('0')) d = d.slice(1);
  return d.slice(0, 10);
}
const groupPhone = (d: string) => (d.length > 5 ? `${d.slice(0, 5)} ${d.slice(5)}` : d);

type Step = 'select' | 'details' | 'pay';
interface Line {
  key: string;
  tierName: string;
  color: string;
  label: string | null;
  pricePaise: number;
}

/** Added by the organiser on top of each paid ticket. */
const chargesFor = (event: PublicEventDto, lines: Line[]) =>
  lines.reduce((sum, l) => sum + chargeOn(l.pricePaise, event.charge), 0);

function useCountdown(iso: string | null): number {
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (!iso) return undefined;
    const tick = () => setLeft(Math.max(0, Math.floor((Date.parse(iso) - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [iso]);
  return left;
}

function Stepper({ step, seated }: { step: Step; seated: boolean }) {
  const steps: { id: Step; label: string }[] = [
    { id: 'select', label: seated ? 'Seats' : 'Tickets' },
    { id: 'details', label: 'Your details' },
    { id: 'pay', label: 'Payment' },
  ];
  const at = steps.findIndex((s) => s.id === step);
  return (
    <ol className="bsteps" aria-label="Booking steps">
      {steps.map((s, i) => (
        <li
          key={s.id}
          className={i < at ? 'is-done' : i === at ? 'is-on' : ''}
          aria-current={i === at ? 'step' : undefined}
        >
          <Icon name="bell" />
          {s.label}
        </li>
      ))}
    </ol>
  );
}

/** Right-hand (bottom on phones) summary: the show, what is picked, the total, the next action. */
function Summary({
  event,
  lines,
  children,
  countControl,
  hue,
}: {
  hue: number;
  event: PublicEventDto;
  lines: Line[];
  children: React.ReactNode;
  countControl?: React.ReactNode;
}) {
  const charges = chargesFor(event, lines);
  const total = lines.reduce((s, l) => s + l.pricePaise, 0) + charges;
  const groups = new Map<string, Line[]>();
  for (const l of lines) groups.set(l.tierName, [...(groups.get(l.tierName) ?? []), l]);
  return (
    <aside className="summary" aria-label="Booking summary" style={toneStyle(hue)}>
      <div className="summary-show">
        {event.posterUrl && <img className="summary-bg" src={event.posterUrl} alt="" />}
        <Poster event={event} className="summary-poster" />
        <div>
          <b>{event.title}</b>
          <span>
            {showDay(event.startsAt)}, {showTime(event.startsAt)}
          </span>
          <span>{event.venue}</span>
        </div>
      </div>
      <div className="summary-tear" aria-hidden="true" />
      <div className="summary-body">
        {countControl}
        {lines.length > 0 ? (
          <ul className="summary-lines">
            {[...groups.entries()].map(([tier, ls]) => (
              <li key={tier}>
                <div>
                  <i style={{ background: ls[0]!.color }} aria-hidden="true" />
                  <span>
                    {tier} × {ls.length}
                  </span>
                  <b>{formatINR(ls.reduce((s, l) => s + l.pricePaise, 0))}</b>
                </div>
                {ls.some((l) => l.label) && (
                  <p className="summary-seats">{ls.map((l) => l.label).join(', ')}</p>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="summary-empty">Nothing picked yet.</p>
        )}
        {charges > 0 && (
          <div className="summary-charge">
            <span>Platform charges</span>
            <b>{formatINR(charges)}</b>
          </div>
        )}
        <div className="summary-total">
          <span>Total</span>
          <b>{total === 0 && lines.length ? 'Free' : formatINR(total)}</b>
        </div>
        {children}
      </div>
    </aside>
  );
}

/** Step 3: seats are held; pay with Razorpay (or the stand-in checkout in test mode). */
function Pay({
  consent,
  created,
  onPaid,
  onBack,
}: {
  consent: boolean;
  created: CreatedBookingDto;
  onPaid: () => void;
  onBack: () => void;
}) {
  const { booking, payment } = created;
  const left = useCountdown(booking.holdExpiresAt);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState('');
  const [mockOpen, setMockOpen] = useState(false);
  if (!payment) return null;

  /** The money may already be taken, so a confirm that fails on the network still goes to the booking. */
  async function confirm(input: Parameters<typeof api.public.confirm>[2]) {
    setConfirming(true);
    setError('');
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        await api.public.confirm(booking.id, created.accessToken, input);
        break;
      } catch (e) {
        if (e instanceof ApiError && (e.code === 'PAYMENT_FAILED' || e.code === 'VALIDATION')) {
          setConfirming(false);
          setError(`${e.message}. If money was deducted it will be refunded automatically.`);
          return;
        }
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      }
    }
    onPaid();
  }

  async function showFailure() {
    const view = await api.public.refresh(booking.id, created.accessToken).catch(() => null);
    setError(
      `Payment failed: ${view?.booking.payment?.failureReason ?? 'declined'}. No money was taken. Try again.`,
    );
  }

  async function pay() {
    if (!payment) return;
    setError('');
    if (payment.provider === 'mock') {
      setMockOpen(true);
      return;
    }
    setBusy(true);
    try {
      const result = await payWithRazorpay(payment, {
        name: booking.customerName,
        phone: booking.customerPhone ?? '',
      });
      if (result.kind === 'paid') await confirm(result.confirm);
      else if (result.lastError) setError(`Payment failed: ${result.lastError}. Try again.`);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const expired = left === 0;
  if (confirming) {
    return (
      <div className="paybox" role="status">
        <span className="spinner" aria-hidden="true" />
        <b>Confirming your payment</b>
        <p>Keep this page open and don’t pay again. This usually takes a few seconds.</p>
      </div>
    );
  }
  return (
    <div className="paybox">
      <div className={`hold${left < 120 ? ' is-low' : ''}`} role="timer" aria-live="off">
        <Icon name="clock" />
        {expired ? (
          'Your seats were released. Go back and pick them again.'
        ) : (
          <>
            Seats held for{' '}
            <b>
              {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
            </b>
          </>
        )}
      </div>
      {booking.chargePaise > 0 && (
        <p className="paybox-to">
          Tickets {formatINR(booking.amountPaise - booking.chargePaise)} + platform charges{' '}
          {formatINR(booking.chargePaise)}
        </p>
      )}
      <p className="paybox-to">
        {consent ? (
          <>
            Tickets also go to WhatsApp <b>+91 {booking.customerPhone}</b>
          </>
        ) : (
          'Your tickets open here right after payment.'
        )}
      </p>
      {error && (
        <p className="form-err" role="alert">
          {error}
        </p>
      )}
      <button
        type="button"
        className="cta wide big"
        disabled={expired || busy}
        onClick={() => void pay()}
      >
        {busy ? 'Opening payment…' : `Pay ${formatINR(payment.amountPaise)}`}
      </button>
      <button type="button" className="textbtn" onClick={onBack} disabled={busy}>
        Change seats
      </button>
      <p className="paybox-safe">
        UPI, cards and net banking via Razorpay. We never see your card details.
      </p>
      {mockOpen && (
        <SiteModal title="Test payment" onClose={() => setMockOpen(false)}>
          <p className="confirm-note">
            Payments are in test mode, so this stands in for Razorpay. Nothing is charged.
          </p>
          <div className="smodal-actions">
            <button
              type="button"
              className="cta ghost"
              onClick={() => {
                setMockOpen(false);
                void api.public
                  .mockPay(payment.orderId, 'failed')
                  .then(showFailure)
                  .catch((e: unknown) => setError(errorMessage(e)));
              }}
            >
              Simulate failure
            </button>
            <button
              type="button"
              className="cta"
              data-autofocus
              onClick={() => {
                setMockOpen(false);
                void api.public
                  .mockPay(payment.orderId)
                  .then(confirm)
                  .catch((e: unknown) => setError(errorMessage(e)));
              }}
            >
              Pay {formatINR(payment.amountPaise)}
            </button>
          </div>
        </SiteModal>
      )}
    </div>
  );
}

export function BookPage() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const eventQ = useQuery(() => api.public.event(id), [id], undefined, recall(id));
  const event = eventQ.data;
  const hue = useHue(event?.id ?? id, event?.posterUrl ?? null);
  const seated = event?.seatingMode === 'SEATED';
  const mapQ = useQuery<SeatMapDto | null>(
    () => (seated ? api.public.seats(id) : Promise.resolve(null)),
    [id, seated],
    seated ? 8000 : undefined,
  );
  const map = mapQ.data ?? null;

  const [step, setStep] = useState<Step>('select');
  const [picked, setPicked] = useState<string[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [focusTier, setFocusTier] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<CreatedBookingDto | null>(null);
  const [countOpen, setCountOpen] = useState(false);

  const max = event?.maxPerBooking ?? 10;
  const wanted = Math.max(1, Math.min(max, Number(params.get('n')) || 2));
  const sold = useMemo(() => new Set(map?.sold ?? []), [map]);
  const held = useMemo(() => new Set(map?.held ?? []), [map]);
  const seats = useMemo(
    () => (map ? new Map(expandLayout(map.layout).seats.map((s) => [s.key, s])) : new Map()),
    [map],
  );
  const multipleSections = (map?.layout.sections.length ?? 0) > 1;

  // Each step starts at its top; on phones the last one often ended far down the page.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [step]);

  // Someone else bought a seat we had picked: drop it and say so.
  useEffect(() => {
    const lost = picked.filter((k) => sold.has(k) || held.has(k));
    if (lost.length && step === 'select') {
      setPicked((p) => p.filter((k) => !lost.includes(k)));
      toast('A seat you picked was just taken. Please pick another.', 'bad');
    }
  }, [sold, held]);

  if (!event) {
    return (
      <SiteLayout bare>
        <div className="site-wrap">
          {eventQ.error ? (
            <p className="site-error">{eventQ.error}</p>
          ) : (
            <div className="ev-skeleton" aria-busy="true" />
          )}
        </div>
      </SiteLayout>
    );
  }
  if (!event.open) {
    return (
      <SiteLayout bare>
        <div className="site-wrap site-empty">
          <h2>Bookings for this show are closed</h2>
          <Link to="/" className="cta">
            See other shows
          </Link>
        </div>
      </SiteLayout>
    );
  }

  const tierById = new Map(event.tiers.map((t) => [t.id, t]));
  const lines: Line[] = seated
    ? picked.flatMap((key) => {
        const seat = seats.get(key);
        const tier = seat ? tierById.get(seat.tierId) : undefined;
        if (!seat || !tier) return [];
        return [
          {
            key,
            tierName: tier.name,
            color: tier.color,
            label: multipleSections ? `${seat.sectionName} ${seatLabel(seat)}` : seatLabel(seat),
            pricePaise: tier.pricePaise,
          },
        ];
      })
    : event.tiers.flatMap((t) =>
        Array.from({ length: counts[t.id] ?? 0 }, (_, i) => ({
          key: `${t.id}-${i}`,
          tierName: t.name,
          color: t.color,
          label: null,
          pricePaise: t.pricePaise,
        })),
      );
  const charges = chargesFor(event, lines);
  const total = lines.reduce((s, l) => s + l.pricePaise, 0) + charges;
  const count = lines.length;
  const ready = seated ? count === wanted : count > 0;

  const setWanted = (n: number) => {
    const next = new URLSearchParams(params);
    next.set('n', String(n));
    setParams(next, { replace: true });
    setPicked((p) => p.slice(0, n));
  };

  const request = (): CreateBookingInput => ({
    customerName: name,
    customerPhone: phone,
    attendeeNames: [],
    whatsappConsent: consent && total > 0,
    ...(seated
      ? { seats: picked }
      : {
          items: Object.entries(counts)
            .filter(([, n]) => n > 0)
            .map(([tierId, quantity]) => ({ tierId, quantity })),
        }),
  });

  async function submitDetails(e: FormEvent) {
    e.preventDefault();
    const parsed = createBookingSchema.safeParse(request());
    if (!parsed.success) {
      const errs: Record<string, string> = {};
      for (const issue of parsed.error.issues) errs[String(issue.path[0])] ??= issue.message;
      setErrors(errs);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const result = await api.public.book(event!.id, parsed.data);
      if (!result.payment) {
        navigate(`/b/${result.booking.id}?t=${encodeURIComponent(result.accessToken)}`, {
          state: { curtain: true },
        });
        return;
      }
      setCreated(result);
      setStep('pay');
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'SEAT_TAKEN' || err.code === 'SOLD_OUT')) {
        toast(err.message, 'bad');
        if (err.code === 'SEAT_TAKEN') setPicked([]);
        mapQ.reload();
        eventQ.reload();
        setStep('select');
      } else if (err instanceof ApiError && err.field) {
        setErrors({ [err.field]: err.message });
      } else {
        toast(errorMessage(err), 'bad');
      }
    } finally {
      setBusy(false);
    }
  }

  async function backFromPay() {
    if (created) {
      // Releases the hold right away (the server first checks that no money arrived).
      await api.public.cancel(created.booking.id, created.accessToken).catch(() => undefined);
    }
    setCreated(null);
    mapQ.reload();
    setStep('select');
  }

  const countControl = seated ? (
    <button type="button" className="summary-count" onClick={() => setCountOpen(true)}>
      <Icon name="seat" />
      {wanted} {wanted === 1 ? 'seat' : 'seats'}
      <span>Change</span>
    </button>
  ) : undefined;

  return (
    <SiteLayout bare>
      <div className="book-top">
        <div className="site-wrap book-top-in">
          <Link to={`/e/${event.id}`} className="book-back" aria-label="Back to the show">
            <Icon name="back" />
          </Link>
          <div className="book-top-title">
            <b>{event.title}</b>
            <span>
              {showDay(event.startsAt)}, {showTime(event.startsAt)}, {event.venue}
            </span>
          </div>
          <Stepper step={step} seated={seated} />
        </div>
      </div>

      <div className="site-wrap book">
        <div className="book-stage">
          {step === 'select' && seated && (
            <>
              <div className="legend" aria-label="Legend">
                <span>
                  <i className="lg-free" /> Available
                </span>
                <span>
                  <i className="lg-sel" /> Your pick
                </span>
                <span>
                  <i className="lg-held" /> Being booked
                </span>
                <span>
                  <i className="lg-sold" /> Sold
                </span>
              </div>
              <div className="tierkeys" onMouseLeave={() => setFocusTier(null)}>
                {event.tiers.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`tierkey${focusTier === t.id ? ' is-on' : ''}${t.remaining === 0 ? ' is-out' : ''}`}
                    onMouseEnter={() => setFocusTier(t.id)}
                    onFocus={() => setFocusTier(t.id)}
                    onBlur={() => setFocusTier(null)}
                    onClick={() => setFocusTier(focusTier === t.id ? null : t.id)}
                    aria-pressed={focusTier === t.id}
                  >
                    <i style={{ borderColor: t.color }} />
                    <span>{t.name}</span>
                    <b>{formatINR(t.pricePaise)}</b>
                    <em>{t.remaining === 0 ? 'Sold out' : `${t.remaining} left`}</em>
                  </button>
                ))}
              </div>
              {map ? (
                <SeatMap
                  layout={map.layout}
                  tiers={event.tiers}
                  sold={sold}
                  held={held}
                  selected={new Set(picked)}
                  focusTier={focusTier}
                  onSeat={(seat) =>
                    setPicked((current) =>
                      pickSeats(
                        map.layout,
                        current,
                        seat,
                        wanted,
                        (k) => !sold.has(k) && !held.has(k) && !map.layout.blocked.includes(k),
                      ),
                    )
                  }
                />
              ) : (
                <div className="ev-skeleton" aria-busy="true" />
              )}
              <p className="book-hint">
                {count === wanted
                  ? 'All seats picked. Tap a seat to change it.'
                  : `Tap a seat: we pick up to ${wanted - count} next to it in the same row.`}
              </p>
            </>
          )}

          {step === 'select' && !seated && (
            <div className="tickets">
              <h1 className="book-h">Choose tickets</h1>
              <div className="ticketrows">
                {event.tiers.map((t) => {
                  const n = counts[t.id] ?? 0;
                  const limit = Math.min(t.remaining, max - count + n);
                  return (
                    <div
                      key={t.id}
                      className={`ticketrow${t.remaining === 0 ? ' is-out' : ''}${n > 0 ? ' is-picked' : ''}`}
                    >
                      <i style={{ background: t.color }} aria-hidden="true" />
                      <div className="ticketrow-name">
                        <b>{t.name}</b>
                        <span className={t.remaining > 0 && t.remaining <= 10 ? 'is-few' : ''}>
                          {t.remaining === 0
                            ? 'Sold out'
                            : t.remaining <= 10
                              ? `Only ${t.remaining} left`
                              : 'Available'}
                        </span>
                      </div>
                      <b className="ticketrow-price">
                        {t.pricePaise === 0 ? 'Free' : formatINR(t.pricePaise)}
                        {chargeOn(t.pricePaise, event.charge) > 0 && (
                          <span className="price-extra">
                            + {formatINR(chargeOn(t.pricePaise, event.charge))} charges
                          </span>
                        )}
                      </b>
                      <div className="stepperq" role="group" aria-label={`${t.name} tickets`}>
                        <button
                          type="button"
                          aria-label={`One less ${t.name}`}
                          disabled={n === 0}
                          onClick={() => setCounts({ ...counts, [t.id]: n - 1 })}
                        >
                          <Icon name="minus" />
                        </button>
                        <output aria-live="polite">{n}</output>
                        <button
                          type="button"
                          aria-label={`One more ${t.name}`}
                          disabled={n >= limit}
                          onClick={() => setCounts({ ...counts, [t.id]: n + 1 })}
                        >
                          <Icon name="plus" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="book-hint">Up to {max} tickets per booking.</p>
            </div>
          )}

          {step === 'details' && (
            <form className="details" onSubmit={(e) => void submitDetails(e)} noValidate>
              <h1 className="book-h">Your details</h1>
              <p className="book-sub">
                Your QR tickets open on your booking page right after{' '}
                {total === 0 ? 'you confirm' : 'payment'}.
                {total === 0 && ' You can also get them on WhatsApp from there.'}
              </p>
              <label className="sfield">
                <span>Full name</span>
                <input
                  autoComplete="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  aria-invalid={!!errors.customerName}
                  required
                />
                {errors.customerName && <em>{errors.customerName}</em>}
              </label>
              <label className="sfield">
                <span>WhatsApp number</span>
                <div className="sfield-phone">
                  <b>+91</b>
                  <input
                    type="tel"
                    inputMode="numeric"
                    autoComplete="tel"
                    placeholder="98765 43210"
                    value={groupPhone(phone)}
                    onChange={(e) => setPhone(tenDigits(e.target.value))}
                    aria-invalid={!!errors.customerPhone}
                    required
                  />
                </div>
                {errors.customerPhone ? (
                  <em>{errors.customerPhone}</em>
                ) : (
                  <small>Just the 10 digits; no need for +91.</small>
                )}
              </label>
              {total > 0 && (
                <label className="scheck">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => setConsent(e.target.checked)}
                  />
                  <span>Send my tickets to this number on WhatsApp</span>
                </label>
              )}
              {(errors.seats || errors.items || errors.quantity) && (
                <p className="form-err" role="alert">
                  {errors.seats ?? errors.items ?? errors.quantity}
                </p>
              )}
              <p className="book-hint">
                By booking you accept the{' '}
                <Link to="/terms" target="_blank">
                  Terms
                </Link>{' '}
                and{' '}
                <Link to="/refunds" target="_blank">
                  Refund policy
                </Link>
                .
              </p>
              <div className="details-actions">
                <button type="button" className="cta ghost" onClick={() => setStep('select')}>
                  Back
                </button>
                <button type="submit" className="cta" disabled={busy}>
                  {busy
                    ? 'Holding your seats…'
                    : total === 0
                      ? 'Get tickets'
                      : 'Continue to payment'}
                </button>
              </div>
            </form>
          )}

          {step === 'pay' && created && (
            <Pay
              consent={consent}
              created={created}
              onPaid={() =>
                navigate(`/b/${created.booking.id}?t=${encodeURIComponent(created.accessToken)}`, {
                  state: { curtain: true },
                })
              }
              onBack={() => void backFromPay()}
            />
          )}
        </div>

        <Summary
          hue={hue}
          event={event}
          lines={lines}
          countControl={step === 'select' ? countControl : undefined}
        >
          {step === 'select' && (
            <button
              type="button"
              className="cta wide big"
              disabled={!ready}
              onClick={() => setStep('details')}
            >
              {ready
                ? `Proceed, ${formatINR(total)}`
                : seated
                  ? `Pick ${wanted - count} more ${wanted - count === 1 ? 'seat' : 'seats'}`
                  : 'Choose tickets'}
            </button>
          )}
        </Summary>
      </div>

      {step === 'select' && (
        <div className="mbar">
          <div>
            <b>{formatINR(total)}</b>
            <span>
              {count} {count === 1 ? 'ticket' : 'tickets'}
              {charges > 0 && `, with ${formatINR(charges)} platform charges`}
            </span>
          </div>
          <button
            type="button"
            className="cta"
            disabled={!ready}
            onClick={() => setStep('details')}
          >
            Proceed
          </button>
        </div>
      )}

      {countOpen && (
        <SiteModal title="How many seats?" onClose={() => setCountOpen(false)}>
          <div className="count-pills" role="radiogroup" aria-label="Number of seats">
            {Array.from({ length: max }, (_, i) => i + 1).map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={wanted === n}
                className={wanted === n ? 'is-on' : ''}
                data-autofocus={wanted === n ? true : undefined}
                onClick={() => {
                  setWanted(n);
                  setCountOpen(false);
                }}
              >
                {n}
              </button>
            ))}
          </div>
        </SiteModal>
      )}
    </SiteLayout>
  );
}
