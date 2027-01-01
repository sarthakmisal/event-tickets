import { useState } from 'react';
import {
  bpsToPercent,
  dayInIndia,
  daysBetween,
  declineRequestSchema,
  formatINR,
  payoutFee,
  payoutRate,
  payoutSettingsSchema,
  PAYOUT_SPEEDS,
  percentToBps,
  payRequestSchema,
  requestPayoutSchema,
} from '@et/shared';
import type {
  EventBalanceDto,
  PayoutMethod,
  PayoutRates,
  PayoutRequestDto,
  PayoutRequestPage,
  PayoutRequestStatus,
  PayoutSpeed,
} from '@et/shared';
import { useUser } from '../../app/auth';
import { Button, Field, Input, Modal, Pager, Pill, Select, useToast } from '../../components/ui';
import type { Tone } from '../../components/ui';
import { api } from '../../lib/api';
import { fmtDate } from '../../lib/format';
import { errorMessage } from '../../lib/hooks';

const SPEED: Record<PayoutSpeed, string> = {
  SAME_DAY: 'Same day',
  NEXT_DAY: 'Next day',
  STANDARD: 'Day after tomorrow',
};
const STATUS: Record<PayoutRequestStatus, [Tone, string]> = {
  PENDING: ['warn', 'Waiting'],
  PAID: ['good', 'Paid'],
  DECLINED: ['bad', 'Declined'],
  WITHDRAWN: ['', 'Withdrawn'],
};
const METHODS: Record<PayoutMethod, string> = { UPI: 'UPI', BANK: 'Bank transfer', CASH: 'Cash' };

interface FormError {
  field?: string;
  message: string;
}
const firstIssue = (issues: { path: PropertyKey[]; message: string }[]): FormError => ({
  field: String(issues[0]?.path[0]),
  message: issues[0]?.message ?? 'Check this',
});

/** What organisers asked for: the owner pays or declines, the organiser follows it. */
export function PayoutRequests({
  data,
  onPage,
  onChanged,
}: {
  data: PayoutRequestPage;
  onPage: (page: number) => void;
  onChanged: () => void;
}) {
  const owner = useUser().role === 'OWNER';
  const toast = useToast();
  const [paying, setPaying] = useState<PayoutRequestDto | null>(null);
  const [declining, setDeclining] = useState<PayoutRequestDto | null>(null);
  const [busy, setBusy] = useState('');
  const today = dayInIndia(new Date());

  async function withdraw(id: string) {
    setBusy(id);
    try {
      await api.payouts.withdraw(id);
      toast('Request withdrawn');
      onChanged();
    } catch (e) {
      toast(errorMessage(e), 'bad');
    } finally {
      setBusy('');
    }
  }
  const due = (r: PayoutRequestDto) => {
    const days = daysBetween(today, r.dueOn);
    if (days < 0) return `Was due ${fmtDate(r.dueOn)}`;
    return days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow' : `Due ${fmtDate(r.dueOn)}`;
  };

  return (
    <div className="card">
      <div className="card-head">
        <h2>Payout requests</h2>
      </div>
      <ul className="requests">
        {data.requests.map((r) => (
          <li key={r.id} className={r.status === 'PENDING' ? 'is-open' : ''}>
            <div className="request-main">
              <b>{r.eventTitle}</b>
              <span className="cell-sub">
                {owner ? `${r.organiserName}, asked` : 'Asked'} {fmtDate(r.requestedOn)}.{' '}
                {SPEED[r.speed]}
              </span>
              {r.status === 'PENDING' && owner && (
                <span className="request-to">
                  Pay to <b>{r.payTo}</b>
                </span>
              )}
              {r.declineReason && <span className="cell-sub">Reason: {r.declineReason}</span>}
            </div>
            <div className="request-sum">
              <b className="num">{formatINR(r.amountPaise - r.feePaise)}</b>
              {r.feePaise > 0 && (
                <span className="cell-sub">
                  {formatINR(r.amountPaise)} − {formatINR(r.feePaise)} charge
                </span>
              )}
            </div>
            <div className="request-side">
              <Pill tone={STATUS[r.status][0]}>
                {r.status === 'PENDING' ? due(r) : STATUS[r.status][1]}
              </Pill>
              {r.status === 'PENDING' && (
                <div className="row-actions">
                  {owner ? (
                    <>
                      <Button size="sm" onClick={() => setDeclining(r)}>
                        Decline
                      </Button>
                      <Button size="sm" variant="primary" onClick={() => setPaying(r)}>
                        Mark paid
                      </Button>
                    </>
                  ) : (
                    <Button size="sm" busy={busy === r.id} onClick={() => void withdraw(r.id)}>
                      Withdraw
                    </Button>
                  )}
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
      <Pager info={data} onPage={onPage} />
      {paying && (
        <PayDialog
          request={paying}
          today={today}
          onClose={() => setPaying(null)}
          onDone={() => {
            setPaying(null);
            toast('Payment recorded');
            onChanged();
          }}
        />
      )}
      {declining && (
        <DeclineDialog
          request={declining}
          onClose={() => setDeclining(null)}
          onDone={() => {
            setDeclining(null);
            toast('Request declined');
            onChanged();
          }}
        />
      )}
    </div>
  );
}

function PayDialog({
  request: r,
  today,
  onClose,
  onDone,
}: {
  request: PayoutRequestDto;
  today: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [f, setF] = useState({ method: 'UPI' as PayoutMethod, reference: '', paidOn: today });
  const [error, setError] = useState<FormError | null>(null);
  const [busy, setBusy] = useState(false);
  const err = (k: string) => (error?.field === k ? error.message : undefined);
  const days = f.paidOn ? daysBetween(r.requestedOn, f.paidOn) : 0;
  const fee = payoutFee(r.amountPaise, r.speed, r.rates, Math.max(0, days));

  async function save() {
    const parsed = payRequestSchema.safeParse(f);
    if (!parsed.success) return setError(firstIssue(parsed.error.issues));
    setBusy(true);
    try {
      await api.payouts.pay(r.id, parsed.data);
      onDone();
    } catch (e) {
      setError({ field: 'paidOn', message: errorMessage(e) });
      setBusy(false);
    }
  }
  return (
    <Modal title={`Pay ${r.organiserName}`} onClose={onClose}>
      <div className="pay-to">
        <span>Send</span>
        <b className="num">{formatINR(r.amountPaise - fee)}</b>
        <span>
          to <b>{r.payTo}</b>
        </span>
      </div>
      <p className="sub">
        {fee > 0
          ? `${formatINR(r.amountPaise)} minus ${formatINR(fee)} for the quick payout. `
          : r.feePaise > 0
            ? 'Paid later than asked, so there is no charge. '
            : ''}
        Send the money first; this only records it.
      </p>
      <div className="grid-2">
        <Field label="How">
          <Select
            value={f.method}
            onChange={(e) => setF({ ...f, method: e.target.value as PayoutMethod })}
          >
            {Object.entries(METHODS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Paid on" error={err('paidOn')}>
          <Input
            type="date"
            min={r.requestedOn}
            max={today}
            value={f.paidOn}
            onChange={(e) => setF({ ...f, paidOn: e.target.value })}
          />
        </Field>
      </div>
      <Field label="Transaction number" optional error={err('reference')}>
        <Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />
      </Field>
      <div className="row">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} onClick={() => void save()}>
          Mark paid
        </Button>
      </div>
    </Modal>
  );
}

function DeclineDialog({
  request,
  onClose,
  onDone,
}: {
  request: PayoutRequestDto;
  onClose: () => void;
  onDone: () => void;
}) {
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    const parsed = declineRequestSchema.safeParse({ reason });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Write a reason');
    setBusy(true);
    try {
      await api.payouts.decline(request.id, parsed.data.reason);
      onDone();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  }
  return (
    <Modal title="Decline this request?" onClose={onClose}>
      <Field label="Reason" note={`${request.organiserName} sees this`} error={error}>
        <Input value={reason} onChange={(e) => setReason(e.target.value)} autoFocus />
      </Field>
      <div className="row">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="danger" busy={busy} onClick={() => void save()}>
          Decline
        </Button>
      </div>
    </Modal>
  );
}

const PAY_TO = 'payout-to';
const remembered = () => {
  try {
    return localStorage.getItem(PAY_TO) ?? '';
  } catch {
    return '';
  }
};

/** The organiser picks how soon, and sees what each choice costs before sending. */
export function RequestPayout({
  balance: b,
  rates,
  onClose,
  onDone,
}: {
  balance: EventBalanceDto;
  rates: PayoutRates;
  onClose: () => void;
  onDone: () => void;
}) {
  const [speed, setSpeed] = useState<PayoutSpeed>('STANDARD');
  const [payTo, setPayTo] = useState(remembered);
  const [error, setError] = useState<FormError | null>(null);
  const [busy, setBusy] = useState(false);
  const fee = payoutFee(b.duePaise, speed, rates);

  async function send() {
    const parsed = requestPayoutSchema.safeParse({ eventId: b.eventId, speed, payTo });
    if (!parsed.success) return setError(firstIssue(parsed.error.issues));
    setBusy(true);
    try {
      await api.payouts.request(parsed.data);
      try {
        localStorage.setItem(PAY_TO, parsed.data.payTo);
      } catch {
        /* private window: typed again next time */
      }
      onDone();
    } catch (e) {
      setError({ message: errorMessage(e) });
      setBusy(false);
    }
  }
  return (
    <Modal title="Request payout" onClose={onClose}>
      <p className="sub">
        {b.eventTitle}: {formatINR(b.duePaise)} is due to you.
      </p>
      <div className="speeds" role="radiogroup" aria-label="How soon">
        {PAYOUT_SPEEDS.map((s) => {
          const rate = payoutRate(s, rates);
          return (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={speed === s}
              onClick={() => setSpeed(s)}
            >
              <b>{SPEED[s]}</b>
              <span>{rate === 0 ? 'No charge' : `${bpsToPercent(rate)}% charge`}</span>
              <strong className="num">
                {formatINR(b.duePaise - payoutFee(b.duePaise, s, rates))}
              </strong>
            </button>
          );
        })}
      </div>
      <Field
        label="Send it to"
        note="Your UPI ID, or account number with IFSC"
        error={error?.field === 'payTo' ? error.message : undefined}
      >
        <Input value={payTo} onChange={(e) => setPayTo(e.target.value)} autoComplete="off" />
      </Field>
      {error && error.field !== 'payTo' && (
        <span className="err" role="alert">
          {error.message}
        </span>
      )}
      {fee > 0 && (
        <p className="cell-sub">If it is paid later than you ask, you pay the lower charge.</p>
      )}
      <div className="row">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} onClick={() => void send()}>
          Request {formatINR(b.duePaise - fee)}
        </Button>
      </div>
    </Modal>
  );
}

/** Owner: what a quick payout costs the organiser. */
export function RateSettings({
  rates,
  onClose,
  onDone,
}: {
  rates: PayoutRates;
  onClose: () => void;
  onDone: () => void;
}) {
  const [same, setSame] = useState(String(bpsToPercent(rates.sameDayBps)));
  const [next, setNext] = useState(String(bpsToPercent(rates.nextDayBps)));
  const [error, setError] = useState<FormError | null>(null);
  const [busy, setBusy] = useState(false);
  const err = (k: string) => (error?.field === k ? error.message : undefined);
  async function save() {
    const parsed = payoutSettingsSchema.safeParse({
      sameDayBps: percentToBps(Number(same || 0)),
      nextDayBps: percentToBps(Number(next || 0)),
    });
    if (!parsed.success) return setError(firstIssue(parsed.error.issues));
    setBusy(true);
    try {
      await api.payouts.setRates(parsed.data);
      onDone();
    } catch (e) {
      setError({ field: 'sameDayBps', message: errorMessage(e) });
      setBusy(false);
    }
  }
  return (
    <Modal title="Quick payout charges" onClose={onClose}>
      <p className="sub">
        Taken from the payout. The day after tomorrow is always free. Requests already made keep
        their charge.
      </p>
      <div className="grid-2">
        <Field label="Same day (%)" error={err('sameDayBps')}>
          <Input
            type="number"
            min="0"
            max="20"
            step="0.25"
            value={same}
            onChange={(e) => setSame(e.target.value)}
          />
        </Field>
        <Field label="Next day (%)" error={err('nextDayBps')}>
          <Input
            type="number"
            min="0"
            max="20"
            step="0.25"
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
        </Field>
      </div>
      <div className="row">
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} onClick={() => void save()}>
          Save
        </Button>
      </div>
    </Modal>
  );
}
