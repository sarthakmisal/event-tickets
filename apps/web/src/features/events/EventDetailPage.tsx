import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import type { EventStatus } from '@et/shared';
import { bpsToPercent, isEventOver } from '@et/shared';
import { Icon } from '../../components/Icon';
import { EventStatusPill } from '../../components/status';
import {
  Button,
  Empty,
  LoadState,
  Modal,
  PageHead,
  Pager,
  QrImage,
  useToast,
} from '../../components/ui';
import { useUser } from '../../app/auth';
import { api } from '../../lib/api';
import { eventLink } from '../../lib/config';
import { fmtDateTime, formatINR } from '../../lib/format';
import { errorMessage, useQuery } from '../../lib/hooks';
import { BookingsTable } from '../bookings/BookingsTable';
import { EventGate } from './EventGate';
import { EventHistory } from './EventHistory';
import { EventForm } from './EventForm';
import { SeatingEditor } from './SeatingEditor';

export function EventDetailPage() {
  const { id = '' } = useParams();
  const user = useUser();
  const toast = useToast();
  const event = useQuery(() => api.events.get(id), [id], 15_000);
  const [page, setPage] = useState(1);
  const bookings = useQuery(() => api.bookings.list({ eventId: id, page }), [id, page], 15_000);
  const [editing, setEditing] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [busy, setBusy] = useState(false);
  const e = event.data;
  const reloadAll = () => {
    event.reload();
    bookings.reload();
  };

  async function setStatus(status: EventStatus) {
    setBusy(true);
    try {
      await api.events.update(id, { status });
      toast(
        status === 'PUBLISHED'
          ? 'Event is live'
          : status === 'CANCELLED'
            ? 'Event cancelled'
            : 'Moved back to draft',
      );
      event.reload();
      bookings.reload();
    } catch (err) {
      toast(errorMessage(err), 'bad');
    } finally {
      setBusy(false);
      setConfirmCancel(false);
    }
  }

  async function requestCancel(requested: boolean) {
    setBusy(true);
    try {
      await api.events.requestCancel(id, requested);
      toast(
        requested
          ? 'Sent to the platform owner'
          : user.role === 'OWNER'
            ? 'Request declined'
            : 'Request withdrawn',
      );
      event.reload();
    } catch (err) {
      toast(errorMessage(err), 'bad');
    } finally {
      setBusy(false);
      setConfirmCancel(false);
    }
  }

  async function setFeatured(featured: boolean) {
    setBusy(true);
    try {
      await api.events.update(id, { featured });
      toast(featured ? 'Added to the home page spotlight' : 'Removed from the spotlight');
      event.reload();
    } catch (err) {
      toast(errorMessage(err), 'bad');
    } finally {
      setBusy(false);
    }
  }

  const link = eventLink(id);
  const owner = user.role === 'OWNER';
  /** Once people have paid (or are paying), only the owner can cancel; the organiser asks. */
  const over =
    !!e && isEventOver(new Date(e.startsAt), e.endsAt ? new Date(e.endsAt) : null, new Date());
  /** A finished event with sales is a record; only the owner can still change it. */
  const locked = !owner && over && (e?.sold ?? 0) > 0;
  const mustAsk = !owner && !!e && e.sold + e.held > 0;

  return (
    <>
      <PageHead
        back={
          <Link className="back" to="/admin/events">
            <Icon name="back" />
            Events
          </Link>
        }
        title={e?.title ?? 'Event'}
        sub={
          e
            ? `${fmtDateTime(e.startsAt)}, ${e.venue}${owner ? `. By ${e.organiserName}` : ''}`
            : undefined
        }
      >
        {e && (
          <div className="form-actions">
            <EventStatusPill event={e} />
            {user.role === 'OWNER' && e.status !== 'CANCELLED' && (
              <Button
                size="sm"
                busy={busy}
                onClick={() => void setFeatured(!e.featured)}
                title="Show this event in the home page spotlight"
              >
                <Icon name="star" />
                {e.featured ? 'Remove from spotlight' : 'Spotlight'}
              </Button>
            )}
            {e.status === 'PUBLISHED' && !owner && !over && (
              <Link className="btn sm primary" to={`/admin/events/${id}/sell`}>
                Sell for cash
              </Link>
            )}
            {e.sold > 0 && (
              <a className="btn sm" href={api.bookings.guestListUrl(id)} download>
                <Icon name="download" />
                Guest list
              </a>
            )}
            {e.status !== 'CANCELLED' && !locked && (
              <Button size="sm" onClick={() => setEditing(true)}>
                Edit
              </Button>
            )}
            {e.status === 'DRAFT' && (
              <Button
                size="sm"
                variant="primary"
                busy={busy}
                onClick={() => void setStatus('PUBLISHED')}
              >
                Publish
              </Button>
            )}
            {e.status === 'PUBLISHED' && e.sold === 0 && (
              <Button size="sm" busy={busy} onClick={() => void setStatus('DRAFT')}>
                Unpublish
              </Button>
            )}
            {e.status !== 'CANCELLED' && !locked && !(mustAsk && e.cancelRequestedAt) && (
              <Button size="sm" variant="danger" onClick={() => setConfirmCancel(true)}>
                {mustAsk ? 'Request cancellation' : 'Cancel event'}
              </Button>
            )}
          </div>
        )}
      </PageHead>
      {e?.cancelRequestedAt && (
        <div className="banner">
          <Icon name="calendar" />
          <span style={{ flex: '1 1 220px' }}>
            {owner
              ? `${e.organiserName} asked to cancel this event. Approve with “Cancel event”; every buyer is then refunded.`
              : 'You asked the platform owner to cancel this event. It stays on sale until they decide.'}
          </span>
          <Button size="sm" busy={busy} onClick={() => void requestCancel(false)}>
            {owner ? 'Decline' : 'Withdraw'}
          </Button>
        </div>
      )}
      <LoadState loading={event.loading} error={event.error} onRetry={event.reload} />
      {e && (
        <div className="kpis">
          <div className="kpi">
            <span className="kpi-label">Sold</span>
            <div className="kpi-value num">
              {e.sold}
              <small style={{ fontSize: 16, color: 'var(--muted)' }}>/{e.capacity}</small>
            </div>
            <div className="kpi-sub">
              {e.held > 0 ? `${e.held} held while paying` : `${e.remaining} left`}
            </div>
          </div>
          <div className="kpi">
            <span className="kpi-label">Inside now</span>
            <div className="kpi-value num">{e.inside}</div>
            <div className="kpi-sub">Entry scanned, exit not yet</div>
          </div>
          <div className="kpi">
            <span className="kpi-label">Gross</span>
            <div className="kpi-value num">{formatINR(e.sales.grossPaise)}</div>
            <div className="kpi-sub">
              {e.pricePaise === 0 && e.tiers.length <= 1
                ? 'Free event'
                : `${e.tiers.length > 1 ? 'From ' : ''}${formatINR(e.pricePaise)} per ticket`}
              {e.sales.cashPaise > 0 && `, ${formatINR(e.sales.cashPaise)} in cash`}
              {e.sales.chargesPaise > 0 && `, ${formatINR(e.sales.chargesPaise)} platform charges`}
            </div>
          </div>
          <div className="kpi">
            <span className="kpi-label">{owner ? 'Commission' : 'Your share'}</span>
            <div className="kpi-value num">
              {formatINR(owner ? e.sales.platformFeePaise : e.sales.organiserSharePaise)}
            </div>
            <div className="kpi-sub">{bpsToPercent(e.commissionBps)}% commission on this event</div>
          </div>
        </div>
      )}
      {e && !locked && <SeatingEditor event={e} onSaved={() => event.reload()} />}
      <div className="split">
        <div className="card">
          <div className="card-head">
            <h2>Bookings</h2>
            <span className="hint">{e ? `${e.sales.paidBookings} paid` : ''}</span>
          </div>
          {bookings.data && (
            <>
              <BookingsTable bookings={bookings.data.bookings} onChanged={reloadAll} />
              {bookings.data.bookings.length === 0 && (
                <Empty title="No bookings yet">Share the booking link to start selling.</Empty>
              )}
              <Pager info={bookings.data} onPage={setPage} />
            </>
          )}
        </div>
        <div className="card qr-card">
          <b>Booking link</b>
          <div className="qr-box">
            <QrImage value={link} size={168} label="Booking link QR" />
          </div>
          <div className="url">{link}</div>
          <div className="form-actions">
            <Button
              size="sm"
              onClick={() =>
                void navigator.clipboard?.writeText(link).then(() => toast('Link copied'))
              }
            >
              <Icon name="copy" />
              Copy
            </Button>
            <Link className="btn sm" to={`/e/${id}`}>
              Open page
            </Link>
          </div>
          {e?.status !== 'PUBLISHED' && (
            <span className="cell-sub">Only live events accept bookings.</span>
          )}
        </div>
      </div>
      {e && <EventGate eventId={id} />}
      {owner && <EventHistory eventId={id} />}
      {editing && e && (
        <EventForm
          event={e}
          onClose={() => setEditing(false)}
          onSubmit={async (input) => {
            await api.events.update(id, input);
            toast('Event updated');
            setEditing(false);
            event.reload();
          }}
        />
      )}
      {confirmCancel && (
        <Modal
          title={mustAsk ? 'Ask to cancel this event?' : 'Cancel this event?'}
          onClose={() => setConfirmCancel(false)}
        >
          <p className="sub">
            {mustAsk
              ? 'Tickets are already sold, so the platform owner decides. If they approve, sales stop, all tickets become void and every buyer is refunded.'
              : 'Sales stop, all tickets become void and every paid booking is refunded. This cannot be undone.'}
          </p>
          <div className="row">
            <Button onClick={() => setConfirmCancel(false)}>Keep event</Button>
            <Button
              variant="danger"
              busy={busy}
              onClick={() => void (mustAsk ? requestCancel(true) : setStatus('CANCELLED'))}
            >
              {mustAsk ? 'Send request' : 'Cancel event'}
            </Button>
          </div>
        </Modal>
      )}
    </>
  );
}
