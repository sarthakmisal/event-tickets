import { useState } from 'react';
import {
  bpsToPercent,
  chargeOn,
  formatINR,
  percentToBps,
  rupeesToPaise,
  splitCommission,
} from '@et/shared';
import type { ChargeMode, TicketCharge } from '@et/shared';
import { Button, Input } from '../../components/ui';

const MODES: { mode: ChargeMode; label: string }[] = [
  { mode: 'NONE', label: 'None' },
  { mode: 'FIXED', label: '₹ per ticket' },
  { mode: 'PERCENT', label: '% of price' },
];

/** What the organiser adds on top of the ticket price, with what it means for one ticket. */
export function ChargeField({
  charge,
  onChange,
  pricePaise,
  commissionBps,
  error,
}: {
  charge: TicketCharge;
  onChange: (c: TicketCharge) => void;
  pricePaise: number;
  /** Unknown while the owner creates nothing; then the shortcut is left out. */
  commissionBps: number | null;
  error?: string;
}) {
  const show = (c: TicketCharge) => (c.mode === 'NONE' ? '' : String(c.value / 100));
  const [text, setText] = useState(show(charge));
  const set = (c: TicketCharge) => {
    onChange(c);
    setText(show(c));
  };
  const type = (value: string) => {
    setText(value);
    const n = Number(value || 0);
    if (Number.isNaN(n) || n < 0) return;
    onChange({ ...charge, value: charge.mode === 'PERCENT' ? percentToBps(n) : rupeesToPaise(n) });
  };
  const extra = chargeOn(pricePaise, charge);
  const fee = splitCommission(pricePaise, commissionBps ?? 0).platformFeePaise;

  return (
    <fieldset className="charge">
      <legend>Platform charges</legend>
      <p className="cell-sub">
        Added on top of the ticket price and shown to the buyer. You keep all of it.
      </p>
      <div className="charge-row">
        <div className="seg" role="radiogroup" aria-label="Platform charges">
          {MODES.map((m) => (
            <button
              key={m.mode}
              type="button"
              role="radio"
              aria-checked={charge.mode === m.mode}
              onClick={() => set({ mode: m.mode, value: 0 })}
            >
              {m.label}
            </button>
          ))}
        </div>
        {charge.mode !== 'NONE' && (
          <Input
            type="number"
            min="0"
            step={charge.mode === 'PERCENT' ? '0.5' : '1'}
            inputMode="decimal"
            value={text}
            onChange={(e) => type(e.target.value)}
            aria-label={charge.mode === 'PERCENT' ? 'Percent' : 'Rupees per ticket'}
            placeholder={charge.mode === 'PERCENT' ? '%' : '₹'}
          />
        )}
        {!!commissionBps && (
          <Button size="sm" onClick={() => set({ mode: 'PERCENT', value: commissionBps })}>
            Cover my {bpsToPercent(commissionBps)}% commission
          </Button>
        )}
      </div>
      {error && (
        <span className="err" role="alert">
          {error}
        </span>
      )}
      {pricePaise > 0 && (
        <dl className="charge-sum">
          <div>
            <dt>Buyer pays</dt>
            <dd>{formatINR(pricePaise + extra)}</dd>
          </div>
          <div>
            <dt>Commission</dt>
            <dd>− {formatINR(fee)}</dd>
          </div>
          <div>
            <dt>You get</dt>
            <dd>{formatINR(pricePaise + extra - fee)}</dd>
          </div>
        </dl>
      )}
    </fieldset>
  );
}
