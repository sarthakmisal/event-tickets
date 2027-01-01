import { useState } from 'react';
import { createPayoutSchema, rupeesToPaise } from '@et/shared';
import type { EventBalanceDto, PayoutDto, PayoutMethod } from '@et/shared';
import { useUser } from '../../app/auth';
import {
  Button,
  Empty,
  Field,
  Input,
  LoadState,
  Modal,
  PageHead,
  Pager,
  Pill,
  Select,
  useToast,
} from '../../components/ui';
import { Icon } from '../../components/Icon';
import { api } from '../../lib/api';
import { fmtDate, formatINR, toLocalInput } from '../../lib/format';
import { errorMessage, useQuery } from '../../lib/hooks';
import { PayoutRequests, RateSettings, RequestPayout } from './PayoutRequests';

export const METHOD: Record<PayoutMethod, string> = {
  UPI: 'UPI',
  BANK: 'Bank transfer',
  CASH: 'Cash',
};

/** What is still to be settled for each event, and every payment made. The owner records payments. */
export function PayoutsPage() {
  const user = useUser();
  const owner = user.role === 'OWNER';
  const toast = useToast();
  const [page, setPage] = useState(1);
  const [paidPage, setPaidPage] = useState(1);
  const [requestPage, setRequestPage] = useState(1);
  const balances = useQuery(() => api.payouts.balances(page), [page]);
  const payouts = useQuery(() => api.payouts.list(paidPage), [paidPage]);
  const [recording, setRecording] = useState<EventBalanceDto | null>(null);
  const requests = useQuery(() => api.payouts.requests(requestPage), [requestPage], 30_000);
  const rates = useQuery(() => api.payouts.rates(), []);
  const [asking, setAsking] = useState<EventBalanceDto | null>(null);
  const [settings, setSettings] = useState(false);
  const [voiding, setVoiding] = useState<PayoutDto | null>(null);
  const [busy, setBusy] = useState(false);
  const reload = () => {
    balances.reload();
    payouts.reload();
    requests.reload();
  };

  async function voidPayout(p: PayoutDto) {
    setBusy(true);
    try {
      await api.payouts.void(p.id);
      toast('Entry marked as void');
      reload();
    } catch (e) {
      toast(errorMessage(e), 'bad');
    } finally {
      setBusy(false);
      setVoiding(null);
    }
  }

  /** The same amount reads differently for each side. */
  const due = (paise: number) => {
    if (paise === 0) return <span className="cell-sub">Settled</span>;
    const toOrganiser = paise > 0;
    const text = owner
      ? toOrganiser
        ? 'You pay'
        : 'You receive'
      : toOrganiser
        ? 'You receive'
        : 'You pay';
    return (
      <>
        <b className={text === 'You pay' ? 'money-out' : 'money-in'}>
          {formatINR(Math.abs(paise))}
        </b>
        <span className="cell-sub">{text}</span>
      </>
    );
  };
  const pay = owner ? balances.data?.toPayPaise : balances.data?.toReceivePaise;
  const receive = owner ? balances.data?.toReceivePaise : balances.data?.toPayPaise;

  return (
    <>
      <PageHead
        title="Payouts"
        sub={
          owner
            ? 'Online money comes to you, cash stays with the organiser. Record each payment here.'
            : 'Online money goes to the platform, cash stays with you. Once an event is over you can request what is left.'
        }
      >
        {owner && (
          <Button onClick={() => setSettings(true)}>
            <Icon name="rupee" />
            Quick payout charges
          </Button>
        )}
      </PageHead>
      <div className="kpis">
        <div className="kpi">
          <span className="kpi-label">You pay</span>
          <div className="kpi-value num">{formatINR(pay ?? 0)}</div>
          <div className="kpi-sub">{owner ? 'To organisers' : 'Commission on cash sales'}</div>
        </div>
        <div className="kpi">
          <span className="kpi-label">You receive</span>
          <div className="kpi-value num">{formatINR(receive ?? 0)}</div>
          <div className="kpi-sub">{owner ? 'Commission on cash sales' : 'From the platform'}</div>
        </div>
      </div>
      {requests.data && requests.data.total > 0 && (
        <PayoutRequests data={requests.data} onPage={setRequestPage} onChanged={reload} />
      )}
      <div className="card">
        <div className="card-head">
          <h2>By event</h2>
        </div>
        <LoadState
          loading={balances.loading && !balances.data}
          error={balances.error}
          onRetry={balances.reload}
        />
        {balances.data && (
          <>
            <div className="tbl stack-tbl wide">
              <table>
                <thead>
                  <tr>
                    <th>Event</th>
                    <th>Organiser share, online</th>
                    <th>Commission on cash</th>
                    <th>Paid so far</th>
                    <th>Left</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {balances.data.balances.map((b) => (
                    <tr key={b.eventId}>
                      <td className="full">
                        <b>{b.eventTitle}</b>
                        <span className="cell-sub">
                          {owner ? `${b.organiserName}, ` : ''}
                          {fmtDate(b.startsAt)}
                        </span>
                      </td>
                      <td data-label="Organiser share, online" className="num">
                        {formatINR(b.onlineSharePaise)}
                      </td>
                      <td data-label="Commission on cash" className="num">
                        {b.cashCommissionPaise
                          ? `− ${formatINR(b.cashCommissionPaise)}`
                          : formatINR(0)}
                      </td>
                      <td data-label="Paid so far" className="num">
                        {formatINR(b.settledPaise)}
                      </td>
                      <td data-label="Left" className="num">
                        {due(b.duePaise)}
                      </td>
                      <td className="r full">
                        {b.request ? (
                          <Pill tone="warn">Requested</Pill>
                        ) : owner ? (
                          b.duePaise !== 0 && (
                            <Button size="sm" onClick={() => setRecording(b)}>
                              Record payment
                            </Button>
                          )
                        ) : b.duePaise > 0 ? (
                          b.over ? (
                            <Button size="sm" variant="primary" onClick={() => setAsking(b)}>
                              Request payout
                            </Button>
                          ) : (
                            <span className="cell-sub">After the event</span>
                          )
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {balances.data.balances.length === 0 && (
              <Empty title="Nothing to settle yet">
                Events appear here after their first paid ticket.
              </Empty>
            )}
            <Pager info={balances.data} onPage={setPage} />
          </>
        )}
      </div>
      <div className="card">
        <div className="card-head">
          <h2>Payments made</h2>
        </div>
        <LoadState
          loading={payouts.loading && !payouts.data}
          error={payouts.error}
          onRetry={payouts.reload}
        />
        {payouts.data && (
          <>
            <div className="tbl stack-tbl wide">
              <table>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Event</th>
                    <th>Amount</th>
                    <th>How</th>
                    {owner && <th />}
                  </tr>
                </thead>
                <tbody>
                  {payouts.data.payouts.map((p) => (
                    <tr key={p.id} className={p.voidedAt ? 'is-voided' : ''}>
                      <td data-label="Date">{fmtDate(p.paidOn)}</td>
                      <td className="full">
                        <b>{p.eventTitle}</b>
                        <span className="cell-sub">
                          {p.direction === 'TO_ORGANISER'
                            ? `Paid to ${p.organiserName}`
                            : `Received from ${p.organiserName}`}
                          {p.note ? `, ${p.note}` : ''}
                        </span>
                      </td>
                      <td data-label="Amount" className="num">
                        <span className="amount">{formatINR(p.amountPaise)}</span>
                        {p.feePaise > 0 && (
                          <span className="cell-sub">
                            {formatINR(p.amountPaise - p.feePaise)} sent, {formatINR(p.feePaise)}{' '}
                            charge
                          </span>
                        )}
                        {p.voidedAt && <span className="cell-sub">Void</span>}
                      </td>
                      <td data-label="How">
                        {METHOD[p.method]}
                        {p.reference && <span className="cell-sub">{p.reference}</span>}
                      </td>
                      {owner && (
                        <td className="r">
                          {!p.voidedAt && (
                            <Button size="sm" onClick={() => setVoiding(p)}>
                              Mark void
                            </Button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {payouts.data.payouts.length === 0 && <Empty title="No payments yet" />}
            <Pager info={payouts.data} onPage={setPaidPage} />
          </>
        )}
      </div>
      {recording && (
        <PayoutForm
          balance={recording}
          onClose={() => setRecording(null)}
          onDone={() => {
            setRecording(null);
            toast('Payment recorded');
            reload();
          }}
        />
      )}
      {asking && rates.data && (
        <RequestPayout
          balance={asking}
          rates={rates.data}
          onClose={() => setAsking(null)}
          onDone={() => {
            setAsking(null);
            toast('Payout requested');
            reload();
          }}
        />
      )}
      {settings && rates.data && (
        <RateSettings
          rates={rates.data}
          onClose={() => setSettings(false)}
          onDone={() => {
            setSettings(false);
            toast('Charges saved');
            rates.reload();
          }}
        />
      )}
      {voiding && (
        <Modal title="Mark this entry as void?" onClose={() => setVoiding(null)}>
          <p className="sub">
            Use this when {formatINR(voiding.amountPaise)} was entered by mistake. It stops
            counting, but stays in the list.
          </p>
          <div className="row">
            <Button onClick={() => setVoiding(null)}>Keep it</Button>
            <Button variant="danger" busy={busy} onClick={() => void voidPayout(voiding)}>
              Mark void
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}

function PayoutForm({
  balance,
  onClose,
  onDone,
}: {
  balance: EventBalanceDto;
  onClose: () => void;
  onDone: () => void;
}) {
  const incoming = balance.duePaise < 0;
  const open = Math.abs(balance.duePaise);
  const [f, setF] = useState({
    amount: String(open / 100),
    method: 'UPI' as PayoutMethod,
    reference: '',
    paidOn: toLocalInput(new Date().toISOString()).slice(0, 10),
    note: '',
  });
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF({ ...f, [k]: e.target.value });
  const err = (k: string) => (error?.field === k ? error.message : undefined);

  async function save() {
    const parsed = createPayoutSchema.safeParse({
      eventId: balance.eventId,
      direction: incoming ? 'FROM_ORGANISER' : 'TO_ORGANISER',
      amountPaise: rupeesToPaise(Number(f.amount || 0)),
      method: f.method,
      reference: f.reference,
      paidOn: f.paidOn,
      note: f.note,
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      setError({ field: issue?.path[0]?.toString(), message: issue?.message ?? 'Invalid input' });
      return;
    }
    setBusy(true);
    try {
      await api.payouts.create(parsed.data);
      onDone();
    } catch (e) {
      setError({ field: 'amountPaise', message: errorMessage(e) });
      setBusy(false);
    }
  }

  return (
    <Modal
      title={
        incoming ? `Received from ${balance.organiserName}` : `Paid to ${balance.organiserName}`
      }
      onClose={onClose}
    >
      <p className="sub">
        {balance.eventTitle}: {formatINR(open)} left. This only records the payment; no money moves.
      </p>
      <div className="stack" style={{ gap: 14 }}>
        <div className="grid-2">
          <Field label="Amount (₹)" error={err('amountPaise')}>
            <Input type="number" min="0" step="0.01" value={f.amount} onChange={set('amount')} />
          </Field>
          <Field label="Date" error={err('paidOn')}>
            <Input type="date" value={f.paidOn} onChange={set('paidOn')} />
          </Field>
        </div>
        <div className="grid-2">
          <Field label="How">
            <Select value={f.method} onChange={set('method')}>
              {Object.entries(METHOD).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Transaction number" optional error={err('reference')}>
            <Input value={f.reference} onChange={set('reference')} />
          </Field>
        </div>
        <Field label="Note" optional error={err('note')}>
          <Input value={f.note} onChange={set('note')} />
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
