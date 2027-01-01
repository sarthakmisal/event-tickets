import type { ScanLogDto } from '@et/shared';
import { Pill } from '../../components/ui';

/** One scan: who, in or out, by whom and when. */
export function ScanLogRow({ scan: s, time }: { scan: ScanLogDto; time: string }) {
  return (
    <div className="entry">
      <Pill tone={s.ok ? 'good' : 'bad'}>
        {s.ok ? (s.mode === 'ENTRY' ? 'In' : 'Out') : 'Rejected'}
      </Pill>
      <div className="entry-main">
        <b>{s.attendeeName ?? s.code}</b>
        {s.reason && <span className="cell-sub">{s.reason.replace(/_/g, ' ').toLowerCase()}</span>}
      </div>
      <span className="t">
        {time}
        <br />
        {s.scannedBy}
      </span>
    </div>
  );
}
