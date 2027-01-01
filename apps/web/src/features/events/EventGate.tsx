import { useState } from 'react';
import { Empty, Pager } from '../../components/ui';
import { api } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { useQuery } from '../../lib/hooks';
import { ScanLogRow } from '../gate/ScanLogRow';

/** Who worked the gate at this event, and every scan. Pick a person to see only theirs. */
export function EventGate({ eventId }: { eventId: string }) {
  const gate = useQuery(() => api.events.gate(eventId), [eventId], 15_000);
  const [staffId, setStaffId] = useState('');
  const [page, setPage] = useState(1);
  const scans = useQuery(
    () => api.events.scans(eventId, page, staffId || undefined),
    [eventId, page, staffId],
    15_000,
  );
  const g = gate.data;
  if (!g) return null;
  const pick = (id: string) => {
    setPage(1);
    setStaffId(id === staffId ? '' : id);
  };
  return (
    <div className="card">
      <div className="card-head">
        <h2>At the gate</h2>
        <span className="hint">
          {g.arrived} arrived, {g.inside} inside now
        </span>
      </div>
      {g.staff.length === 0 ? (
        <Empty title="No scans yet">Everyone who scans here is listed with their count.</Empty>
      ) : (
        <>
          <div className="gate-people" role="group" aria-label="Show scans of">
            {g.staff.map((p) => (
              <button
                key={p.id}
                type="button"
                aria-pressed={staffId === p.id}
                onClick={() => pick(p.id)}
              >
                <b>{p.name}</b>
                <span className="num">
                  {p.entries} in, {p.exits} out
                  {p.rejected > 0 && `, ${p.rejected} rejected`}
                </span>
                <small>
                  {p.lastScanAt && `Last scan ${fmtDateTime(p.lastScanAt)}`}
                  {!p.active && ' (disabled)'}
                </small>
              </button>
            ))}
          </div>
          {scans.data?.scans.map((s) => (
            <ScanLogRow key={s.id} scan={s} time={fmtDateTime(s.createdAt)} />
          ))}
          {scans.data && <Pager info={scans.data} onPage={setPage} />}
        </>
      )}
    </div>
  );
}
