import { Empty, LoadState } from '../../components/ui';
import { api } from '../../lib/api';
import { fmtDateTime } from '../../lib/format';
import { useQuery } from '../../lib/hooks';

const ACTION: Record<string, string> = {
  CREATED: 'created the event',
  EDITED: 'edited the event',
  TICKETS_CHANGED: 'changed tickets or seats',
  PUBLISHED: 'published the event',
  UNPUBLISHED: 'moved the event back to draft',
  CANCEL_REQUESTED: 'asked to cancel the event',
  CANCEL_REQUEST_CLOSED: 'closed the cancellation request',
  CANCELLED: 'cancelled the event',
  CASH_SALE_CANCELLED: 'cancelled a cash sale',
};

/** Owner only: who did what to this event. */
export function EventHistory({ eventId }: { eventId: string }) {
  const history = useQuery(() => api.events.history(eventId), [eventId], 30_000);
  return (
    <div className="card">
      <div className="card-head">
        <h2>History</h2>
        <span className="hint">Only you can see this</span>
      </div>
      <LoadState loading={history.loading && !history.data} error={history.error} />
      {history.data?.map((h) => (
        <div key={h.id} className="entry">
          <div>
            <b>
              {h.actorName} {ACTION[h.action] ?? h.action}
            </b>
            {h.changes.map((c, i) => (
              <span key={i} className="cell-sub">
                {c.field}: {c.from || 'empty'} → {c.to || 'removed'}
              </span>
            ))}
          </div>
          <span className="t">{fmtDateTime(h.createdAt)}</span>
        </div>
      ))}
      {history.data?.length === 0 && (
        <Empty title="No changes recorded">Changes are recorded from this version on.</Empty>
      )}
    </div>
  );
}
