import { Link, useParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { useQuery } from '../../lib/hooks';
import { Pass } from '../site/Pass';
import { SiteLayout } from '../site/SiteLayout';
import { toneStyle, useHue } from '../site/tone';

/** A single ticket (the link inside the QR): the pass, large, ready for the gate. */
export function TicketPage() {
  const { code = '' } = useParams();
  const data = useQuery(() => api.public.ticket(code), [code], 15_000);
  const v = data.data;
  const hue = useHue(v?.eventId ?? code, v?.posterUrl ?? null);
  return (
    <SiteLayout bare>
      <div className="tkp" style={toneStyle(hue)}>
        <div className="bk-glow" aria-hidden="true" />
        <div className="site-wrap tkp-in">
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
            <Pass
              ticket={v.ticket}
              event={{
                id: v.eventId,
                category: v.category,
                title: v.eventTitle,
                venue: v.venue,
                startsAt: v.startsAt,
                posterUrl: v.posterUrl,
              }}
              hue={hue}
              actions="save"
            />
          )}
        </div>
      </div>
    </SiteLayout>
  );
}
