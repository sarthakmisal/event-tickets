import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { bpsToPercent } from '@et/shared';
import { Icon } from '../../components/Icon';
import { EventStatusPill } from '../../components/status';
import { Button, Empty, LoadState, PageHead, Pager, Pill, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { fmtDate, fmtDateTime, formatINR } from '../../lib/format';
import { errorMessage, useQuery } from '../../lib/hooks';
import { PeopleTable } from '../team/PeopleTable';
import { CommissionForm } from './OrganisersPage';

/** Owner only: one organiser from top to bottom. */
export function OrganiserDetailPage() {
  const { id = '' } = useParams();
  const toast = useToast();
  const detail = useQuery(() => api.organisers.detail(id), [id], 20_000);
  const [page, setPage] = useState(1);
  const events = useQuery(() => api.events.list(page, id), [id, page], 20_000);
  const [editing, setEditing] = useState(false);
  const d = detail.data;
  const o = d?.organiser;

  async function toggle() {
    if (!o) return;
    try {
      await api.organisers.update(o.id, { active: !o.active });
      toast(o.active ? `${o.name} disabled` : `${o.name} enabled`);
      detail.reload();
    } catch (e) {
      toast(errorMessage(e), 'bad');
    }
  }

  return (
    <>
      <PageHead
        back={
          <Link className="back" to="/admin/organisers">
            <Icon name="back" />
            Organisers
          </Link>
        }
        title={o?.name ?? 'Organiser'}
        sub={o ? `${o.phone}, ${o.email}. Since ${fmtDate(o.createdAt)}` : undefined}
      >
        {o && (
          <div className="form-actions">
            <Pill tone={o.active ? 'good' : 'bad'}>{o.active ? 'Active' : 'Disabled'}</Pill>
            <Button size="sm" onClick={() => setEditing(true)}>
              Commission {bpsToPercent(o.commissionBps)}%
            </Button>
            <Button size="sm" onClick={() => void toggle()}>
              {o.active ? 'Disable' : 'Enable'}
            </Button>
          </div>
        )}
      </PageHead>
      <LoadState loading={detail.loading && !d} error={detail.error} onRetry={detail.reload} />
      {d && (
        <>
          <div className="kpis">
            <div className="kpi">
              <span className="kpi-label">Sales</span>
              <div className="kpi-value num">{formatINR(d.sales.grossPaise)}</div>
              <div className="kpi-sub">
                {d.sales.cashPaise > 0
                  ? `${formatINR(d.sales.cashPaise)} of it in cash`
                  : `${d.sales.paidBookings} bookings`}
              </div>
            </div>
            <div className="kpi">
              <span className="kpi-label">Tickets sold</span>
              <div className="kpi-value num">{d.ticketsSold}</div>
              <div className="kpi-sub">{o?.eventCount} events</div>
            </div>
            <div className="kpi">
              <span className="kpi-label">Your commission</span>
              <div className="kpi-value num">{formatINR(d.sales.platformFeePaise)}</div>
              <div className="kpi-sub">
                {d.sales.chargesPaise > 0
                  ? `${formatINR(d.sales.chargesPaise)} platform charges stay with them`
                  : 'On ticket prices'}
              </div>
            </div>
            <div className="kpi">
              <span className="kpi-label">{d.duePaise < 0 ? 'They owe you' : 'You owe them'}</span>
              <div className="kpi-value num">{formatINR(Math.abs(d.duePaise))}</div>
              <div className="kpi-sub">
                <Link className="link" to="/admin/payouts">
                  Open payouts
                </Link>
              </div>
            </div>
          </div>
          <div className="card">
            <div className="card-head">
              <h2>Events</h2>
            </div>
            {events.data && (
              <>
                <div className="tbl stack-tbl wide">
                  {events.data.events.length > 0 && (
                    <table>
                      <thead>
                        <tr>
                          <th>Event</th>
                          <th>When</th>
                          <th>Sold</th>
                          <th>Inside now</th>
                          <th>Sales</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {events.data.events.map((e) => (
                          <tr key={e.id}>
                            <td className="full">
                              <Link className="ev-name" to={`/admin/events/${e.id}`}>
                                {e.title}
                              </Link>
                              <span className="cell-sub">{e.venue}</span>
                            </td>
                            <td data-label="When">{fmtDateTime(e.startsAt)}</td>
                            <td data-label="Sold" className="num">
                              {e.sold}/{e.capacity}
                            </td>
                            <td data-label="Inside now" className="num">
                              {e.inside}
                            </td>
                            <td data-label="Sales" className="num">
                              {formatINR(e.sales.grossPaise)}
                            </td>
                            <td data-label="Status">
                              <EventStatusPill event={e} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
                {events.data.total === 0 && <Empty title="No events yet" />}
                <Pager info={events.data} onPage={setPage} />
              </>
            )}
          </div>
          <div className="card">
            <div className="card-head">
              <h2>Logins and gate staff</h2>
              <span className="hint">Open an event to see who scanned there</span>
            </div>
            <PeopleTable people={d.people} onChanged={detail.reload} />
          </div>
        </>
      )}
      {editing && o && (
        <CommissionForm
          organiser={o}
          onClose={() => setEditing(false)}
          onDone={() => {
            setEditing(false);
            toast('Commission updated');
            detail.reload();
          }}
        />
      )}
    </>
  );
}
