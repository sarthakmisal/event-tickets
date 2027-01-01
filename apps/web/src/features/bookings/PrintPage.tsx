import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { Button, Field, LoadState, QrImage, Select } from '../../components/ui';
import { api } from '../../lib/api';
import { ticketLink } from '../../lib/config';
import { fmtDateTime, formatINR } from '../../lib/format';
import { useQuery } from '../../lib/hooks';

const PAPERS = {
  roll80: { label: 'Ticket printer, 80 mm roll', page: '80mm 130mm', margin: '0', qr: 170 },
  roll58: { label: 'Ticket printer, 58 mm roll', page: '58mm 115mm', margin: '0', qr: 140 },
  a4: { label: 'Normal printer, A4 paper', page: 'A4', margin: '10mm', qr: 150 },
} as const;
type Paper = keyof typeof PAPERS;

const KEY = 'ticket-paper';
/** The counter always uses the same printer, so remember its paper. */
function savedPaper(): Paper {
  try {
    const value = localStorage.getItem(KEY);
    return value && value in PAPERS ? (value as Paper) : 'roll80';
  } catch {
    return 'roll80';
  }
}

/** Paper tickets with the same QR the gate scans. */
export function PrintPage() {
  const { id = '' } = useParams();
  const [paper, setPaper] = useState<Paper>(savedPaper);
  const query = useQuery(async () => {
    const booking = await api.bookings.get(id);
    return { booking, event: await api.events.get(booking.eventId) };
  }, [id]);
  const p = PAPERS[paper];
  const { booking: b, event: e } = query.data ?? {};

  return (
    <div className="print-page">
      <style>{`@page { size: ${p.page}; margin: ${p.margin}; }`}</style>
      <div className="print-bar">
        <Field label="Paper">
          <Select
            value={paper}
            onChange={(ev) => {
              const next = ev.target.value as Paper;
              setPaper(next);
              try {
                localStorage.setItem(KEY, next);
              } catch {
                // private window: just use it this time
              }
            }}
          >
            {Object.entries(PAPERS).map(([key, value]) => (
              <option key={key} value={key}>
                {value.label}
              </option>
            ))}
          </Select>
        </Field>
        <Button variant="primary" disabled={b?.status !== 'PAID'} onClick={() => window.print()}>
          <Icon name="print" />
          Print
        </Button>
      </div>
      <LoadState loading={query.loading} error={query.error} onRetry={query.reload} />
      {b && b.status !== 'PAID' && (
        <p style={{ textAlign: 'center' }}>This booking is not valid, so it cannot be printed.</p>
      )}
      {b?.status === 'PAID' && e && (
        <div className="print-list">
          {b.tickets.map((t, i) => (
            <article key={t.id} className={`stub ${paper}`}>
              <h2>{e.title}</h2>
              <p>{fmtDateTime(e.startsAt)}</p>
              <p>{e.venue}</p>
              <hr />
              <p className="stub-big">{[t.tierName, t.seatLabel].filter(Boolean).join(', ')}</p>
              <QrImage value={ticketLink(t.code)} size={p.qr} label={`Ticket ${t.code}`} />
              <code>{t.code}</code>
              <hr />
              <p>
                {t.attendeeName}, Ticket {i + 1} of {b.tickets.length}
              </p>
              <p>
                {b.items[i]?.pricePaise ? formatINR(b.items[i].pricePaise) : 'Free'}
                {b.chargePaise > 0 && b.items[i]?.pricePaise ? ' + platform charges' : ''}
                {b.source === 'CASH' ? ', Cash' : ''}, {e.organiserName}
              </p>
              <p>Admits one. Keep this ticket safe.</p>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
