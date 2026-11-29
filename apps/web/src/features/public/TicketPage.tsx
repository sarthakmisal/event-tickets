import { Link, useParams } from 'react-router-dom';
import { Icon } from '../../components/Icon';
import { TicketStatePill } from '../../components/status';
import { QrImage } from '../../components/ui';
import { api } from '../../lib/api';
import { ticketLink } from '../../lib/config';
import { useQuery } from '../../lib/hooks';
import { Poster } from '../site/Poster';
import { SiteLayout } from '../site/SiteLayout';
import { showDay, showTime } from '../site/when';

/** A single ticket (the link inside the QR): large QR for the gate, and where to go. */
export function TicketPage() {
  const { code = '' } = useParams();
  const data = useQuery(() => api.public.ticket(code), [code], 5000);
  const v = data.data;
  return (
    <SiteLayout bare>
      <div className="site-wrap tkp">
        {!v ? (
          data.error ? (
            <div className="site-empty">
              <h2>Ticket not found</h2>
              <p>Check the code, or open the link from your WhatsApp message.</p>
              <Link to="/" className="cta">
                See shows
              </Link>
            </div>
          ) : (
            <div className="ev-skeleton" aria-busy="true" />
          )
        ) : (
          <article className="tkp-card">
            <div className="tkp-top">
              <Poster
                event={{
                  id: v.ticket.code,
                  title: v.eventTitle,
                  category: 'Other',
                  posterUrl: v.posterUrl,
                }}
                className="tkp-poster"
              />
              <div>
                <h1>{v.eventTitle}</h1>
                <p>
                  <Icon name="calendar" /> {showDay(v.startsAt)}, {showTime(v.startsAt)}
                </p>
                <p>
                  <Icon name="pin" /> {v.venue}
                </p>
              </div>
            </div>
            <div className="tkp-cut" aria-hidden="true" />
            <div className="tkp-bottom">
              <b className="tkp-name">{v.ticket.attendeeName}</b>
              <p className="tkp-seat">
                {v.ticket.tierName ?? 'General'}
                {v.ticket.seatLabel ? `, seat ${v.ticket.seatLabel}` : ''}
              </p>
              <div className="tkp-qr">
                <QrImage value={ticketLink(v.ticket.code)} size={220} label="Ticket QR" />
              </div>
              <code>{v.ticket.code}</code>
              {v.ticket.state !== 'ISSUED' && <TicketStatePill state={v.ticket.state} />}
            </div>
          </article>
        )}
      </div>
    </SiteLayout>
  );
}
