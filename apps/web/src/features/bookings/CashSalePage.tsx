import { useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { chargeOn, cashSaleSchema, expandLayout, MAX_TICKETS_PER_BOOKING } from '@et/shared';
import type { BookingDto, SeatMapDto } from '@et/shared';
import { Icon } from '../../components/Icon';
import { SeatMap } from '../../components/SeatMap';
import { Button, Field, Input, LoadState, PageHead, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { formatINR } from '../../lib/format';
import { errorMessage, useQuery } from '../../lib/hooks';

/** The counter: pick tickets, take the cash, hand over a printed ticket or send it on WhatsApp. */
export function CashSalePage() {
  const { id = '' } = useParams();
  const toast = useToast();
  const event = useQuery(() => api.events.get(id), [id], 15_000);
  const e = event.data;
  const seated = e?.seatingMode === 'SEATED';
  const map = useQuery<SeatMapDto | null>(
    () => (seated ? api.public.seats(id) : Promise.resolve(null)),
    [id, seated],
    seated ? 8000 : undefined,
  );
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [picked, setPicked] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [whatsapp, setWhatsapp] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [sold, setSold] = useState<BookingDto | null>(null);

  const back = (
    <Link className="back" to={`/admin/events/${id}`}>
      <Icon name="back" />
      {e?.title ?? 'Event'}
    </Link>
  );
  if (!e) return <LoadState loading={event.loading} error={event.error} onRetry={event.reload} />;

  const taken = new Set([...(map.data?.sold ?? []), ...(map.data?.held ?? [])]);
  const free = picked.filter((k) => !taken.has(k));
  const seatTier = map.data
    ? new Map(expandLayout(map.data.layout).seats.map((s) => [s.key, s.tierId]))
    : new Map<string, string>();
  const extra = (tierId?: string) =>
    chargeOn(e.tiers.find((t) => t.id === tierId)?.pricePaise ?? 0, e.charge);
  const price = (tierId?: string) =>
    (e.tiers.find((t) => t.id === tierId)?.pricePaise ?? 0) + extra(tierId);
  const count = seated ? free.length : Object.values(counts).reduce((n, c) => n + c, 0);
  const total = seated
    ? free.reduce((n, k) => n + price(seatTier.get(k)), 0)
    : Object.entries(counts).reduce((n, [tier, c]) => n + c * price(tier), 0);

  const charges = seated
    ? free.reduce((n, k) => n + extra(seatTier.get(k)), 0)
    : Object.entries(counts).reduce((n, [tier, c]) => n + c * extra(tier), 0);

  async function sell(ev: FormEvent) {
    ev.preventDefault();
    const parsed = cashSaleSchema.safeParse({
      customerName: name.trim() || 'Counter sale',
      customerPhone: phone || null,
      whatsappConsent: whatsapp,
      ...(seated
        ? { seats: free }
        : {
            items: Object.entries(counts)
              .filter(([, n]) => n > 0)
              .map(([tierId, quantity]) => ({ tierId, quantity })),
          }),
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) next[String(issue.path[0])] ??= issue.message;
      setErrors(next);
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      setSold(await api.bookings.sellForCash(id, parsed.data));
      setCounts({});
      setPicked([]);
      setName('');
      setPhone('');
      setWhatsapp(false);
    } catch (err) {
      toast(errorMessage(err), 'bad');
    } finally {
      setBusy(false);
      event.reload();
      map.reload();
    }
  }

  if (sold) {
    return (
      <>
        <PageHead back={back} title="Tickets are ready" />
        <div className="card card-body stack" style={{ gap: 16, maxWidth: 520 }}>
          <div className="sell-total">
            <span>
              {sold.quantity} {sold.quantity === 1 ? 'ticket' : 'tickets'} for {sold.customerName}
            </span>
            <b className="num">{formatINR(sold.amountPaise)}</b>
          </div>
          <div className="chips">
            {sold.tickets.map((t) => (
              <code key={t.id} className="vchip">
                {t.code}
                {t.seatLabel ? `, ${t.seatLabel}` : ''}
              </code>
            ))}
          </div>
          <div className="form-actions">
            <Link className="btn primary" to={`/admin/bookings/${sold.id}/print`} target="_blank">
              <Icon name="print" />
              Print tickets
            </Link>
            <Button onClick={() => setSold(null)}>Next customer</Button>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHead
        back={back}
        title="Sell for cash"
        sub={`You collect the cash. The platform's commission on it is adjusted in your payout.`}
      />
      {e.status !== 'PUBLISHED' && (
        <div className="banner">
          <Icon name="alert" /> Publish the event first. Tickets can be sold only while it is live.
        </div>
      )}
      <form className="sell-grid" onSubmit={(ev) => void sell(ev)} noValidate>
        <div className="card card-body">
          {!seated &&
            e.tiers.map((t) => {
              const n = counts[t.id] ?? 0;
              const full = n >= t.remaining || count >= MAX_TICKETS_PER_BOOKING;
              return (
                <div key={t.id} className="sell-row">
                  <div>
                    <b>{t.name}</b>
                    <span className="cell-sub">
                      {formatINR(t.pricePaise)}, {t.remaining} left
                    </span>
                  </div>
                  <div className="sell-count" role="group" aria-label={`${t.name} tickets`}>
                    <Button
                      size="sm"
                      aria-label={`One less ${t.name}`}
                      disabled={n === 0}
                      onClick={() => setCounts({ ...counts, [t.id]: n - 1 })}
                    >
                      <Icon name="minus" />
                    </Button>
                    <output aria-live="polite">{n}</output>
                    <Button
                      size="sm"
                      aria-label={`One more ${t.name}`}
                      disabled={full}
                      onClick={() => setCounts({ ...counts, [t.id]: n + 1 })}
                    >
                      <Icon name="plus" />
                    </Button>
                  </div>
                </div>
              );
            })}
          {seated && map.data && (
            <SeatMap
              layout={map.data.layout}
              tiers={e.tiers}
              sold={new Set(map.data.sold)}
              held={new Set(map.data.held)}
              selected={new Set(free)}
              onSeat={(seat, status) => {
                if (status === 'selected') setPicked(free.filter((k) => k !== seat.key));
                else if (status === 'available' && free.length < MAX_TICKETS_PER_BOOKING)
                  setPicked([...free, seat.key]);
              }}
            />
          )}
        </div>
        <div className="card card-body stack" style={{ gap: 14 }}>
          <Field label="Buyer name" optional error={errors.customerName}>
            <Input value={name} onChange={(ev) => setName(ev.target.value)} />
          </Field>
          <Field
            label="WhatsApp number"
            optional
            note="Leave empty for a printed ticket only"
            error={errors.customerPhone}
          >
            <Input
              type="tel"
              inputMode="numeric"
              maxLength={10}
              value={phone}
              onChange={(ev) => {
                const digits = ev.target.value.replace(/\D/g, '');
                setPhone(digits);
                if (!digits) setWhatsapp(false);
              }}
            />
          </Field>
          {phone && (
            <label className="check">
              <input
                type="checkbox"
                checked={whatsapp}
                onChange={(ev) => setWhatsapp(ev.target.checked)}
              />
              Buyer wants the tickets on WhatsApp
            </label>
          )}
          <div className="sell-total">
            <span>
              Collect in cash
              {charges > 0 && (
                <span className="cell-sub">with {formatINR(charges)} platform charges</span>
              )}
            </span>
            <b className="num">{formatINR(total)}</b>
          </div>
          <Button
            variant="primary"
            type="submit"
            busy={busy}
            disabled={count === 0 || e.status !== 'PUBLISHED'}
          >
            {count === 0
              ? 'Choose tickets'
              : `Cash received, make ${count === 1 ? 'ticket' : `${count} tickets`}`}
          </Button>
        </div>
      </form>
    </>
  );
}
