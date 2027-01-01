import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ticketShareText } from '@et/shared';
import type { BookingDto } from '@et/shared';
import { useUser } from '../../app/auth';
import { BookingStatusPill, paymentNote, TicketStatePill } from '../../components/status';
import { Button, Modal, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { bookingLink } from '../../lib/config';
import { fmtDateTime, formatINR, whatsappLink } from '../../lib/format';
import { errorMessage } from '../../lib/hooks';

/** Bookings with what is needed when a buyer lost their tickets: WhatsApp, link and print. */
export function BookingsTable({
  bookings,
  showEvent = false,
  onChanged,
}: {
  bookings: BookingDto[];
  showEvent?: boolean;
  onChanged: () => void;
}) {
  const toast = useToast();
  const user = useUser();
  const [cancelling, setCancelling] = useState<BookingDto | null>(null);
  const [busy, setBusy] = useState(false);

  async function cancelCash(b: BookingDto) {
    setBusy(true);
    try {
      await api.bookings.cancelCash(b.id);
      toast('Cash sale cancelled');
      onChanged();
    } catch (e) {
      toast(errorMessage(e), 'bad');
    } finally {
      setBusy(false);
      setCancelling(null);
    }
  }

  return (
    <div className="tbl stack-tbl wide">
      <table>
        <thead>
          <tr>
            <th>Customer</th>
            <th>Tickets</th>
            <th>Amount</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {bookings.map((b) => {
            const link = bookingLink(b.id, b.accessToken);
            const note = paymentNote(b);
            return (
              <tr key={b.id}>
                <td className="full">
                  <b>{b.customerName}</b>
                  <span className="cell-sub">{b.customerPhone ?? 'No number'}</span>
                  <span className="cell-sub">{fmtDateTime(b.createdAt)}</span>
                  {showEvent && <span className="cell-sub">{b.eventTitle}</span>}
                </td>
                <td className="full">
                  {b.tickets.length === 0 && <span className="num">{b.quantity}</span>}
                  {b.tickets.map((t) => (
                    <div key={t.id} className="tkline">
                      <code className="vchip">{t.code}</code>
                      <span className="cell-sub">{t.seatLabel ?? t.tierName}</span>
                      {t.state !== 'ISSUED' && <TicketStatePill state={t.state} />}
                    </div>
                  ))}
                </td>
                <td data-label="Amount" className="num">
                  {b.amountPaise === 0 ? 'Free' : formatINR(b.amountPaise)}
                  {b.source === 'CASH' && <span className="cell-sub">Cash</span>}
                </td>
                <td data-label="Status">
                  <BookingStatusPill status={b.status} />
                  {note && (
                    <span
                      className="cell-sub"
                      style={note.tone === 'bad' ? { color: 'var(--bad)' } : undefined}
                    >
                      {note.text}
                    </span>
                  )}
                </td>
                <td className="r full">
                  {b.status === 'PAID' && (
                    <div className="row-actions">
                      {b.customerPhone && (
                        <a
                          className="btn sm"
                          href={whatsappLink(
                            b.customerPhone,
                            ticketShareText(b.customerName, b.eventTitle, link),
                          )}
                          target="_blank"
                          rel="noreferrer"
                        >
                          WhatsApp
                        </a>
                      )}
                      <Button
                        size="sm"
                        onClick={() =>
                          void navigator.clipboard?.writeText(link).then(() => toast('Link copied'))
                        }
                      >
                        Copy link
                      </Button>
                      <Link className="btn sm" to={`/admin/bookings/${b.id}/print`} target="_blank">
                        Print
                      </Link>
                      {b.source === 'CASH' &&
                        user.role === 'ORGANISER' &&
                        b.tickets.every((t) => t.state === 'ISSUED') && (
                          <Button size="sm" variant="danger" onClick={() => setCancelling(b)}>
                            Cancel sale
                          </Button>
                        )}
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {cancelling && (
        <Modal title="Cancel this cash sale?" onClose={() => setCancelling(null)}>
          <p className="sub">
            The tickets of {cancelling.customerName} stop working and go back on sale. Return{' '}
            {formatINR(cancelling.amountPaise)} to the buyer yourself.
          </p>
          <div className="row">
            <Button onClick={() => setCancelling(null)}>Keep sale</Button>
            <Button variant="danger" busy={busy} onClick={() => void cancelCash(cancelling)}>
              Cancel sale
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
