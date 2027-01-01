import { useState } from 'react';
import { MESSAGE_STATUSES } from '@et/shared';
import { MessageStatusPill } from '../../components/status';
import { Button, Empty, LoadState, PageHead, Pager, useToast } from '../../components/ui';
import { api } from '../../lib/api';
import { fmtDateTime, fmtPhone, whatsappLink } from '../../lib/format';
import { errorMessage, useQuery } from '../../lib/hooks';
import { WhatsAppCard } from './WhatsAppCard';

export function MessagesPage() {
  const toast = useToast();
  const [page, setPage] = useState(1);
  const messages = useQuery(() => api.messages.list(page), [page], 15_000);

  async function resend(id: string) {
    try {
      await api.messages.resend(id);
      toast('Queued to send again');
      messages.reload();
    } catch (e) {
      toast(errorMessage(e), 'bad');
    }
  }

  return (
    <>
      <PageHead
        title="WhatsApp messages"
        sub="Tickets go out after payment when the buyer agreed. “Not requested” means the buyer has not asked for WhatsApp; their tickets are on the booking page."
      />
      <WhatsAppCard />
      <div className="seg" style={{ alignSelf: 'flex-start' }}>
        {MESSAGE_STATUSES.filter((s) => s !== 'SENDING').map((s) => (
          <button key={s} type="button" aria-pressed="false" style={{ cursor: 'default' }}>
            {s === 'AWAITING' ? 'Not requested' : s.charAt(0) + s.slice(1).toLowerCase()}
            <span className="ct">{messages.data?.counts[s] ?? 0}</span>
          </button>
        ))}
      </div>
      <div className="card">
        <LoadState
          loading={messages.loading && !messages.data}
          error={messages.error}
          onRetry={messages.reload}
        />
        {messages.data && (
          <div className="tbl stack-tbl">
            <table>
              <thead>
                <tr>
                  <th>To</th>
                  <th>Message</th>
                  <th>Status</th>
                  <th>When</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {messages.data.messages.map((m) => (
                  <tr key={m.id}>
                    <td data-label="To" className="num">
                      {fmtPhone(m.toPhone)}
                    </td>
                    <td className="full" style={{ maxWidth: 380 }}>
                      <span
                        style={{
                          display: 'block',
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {m.body.split('\n')[0]}
                      </span>
                      {m.lastError && (
                        <span className="cell-sub" style={{ color: 'var(--bad)' }}>
                          {m.lastError}, attempt {m.attempts}
                        </span>
                      )}
                    </td>
                    <td data-label="Status">
                      <MessageStatusPill status={m.status} />
                    </td>
                    <td data-label="When">{fmtDateTime(m.sentAt ?? m.createdAt)}</td>
                    <td className="r">
                      <div className="row-actions">
                        {m.status !== 'AWAITING' && (
                          <a
                            className="btn sm"
                            href={whatsappLink(m.toPhone, m.body)}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Open in WhatsApp
                          </a>
                        )}
                        {(m.status === 'FAILED' || m.status === 'SENT') && (
                          <Button size="sm" onClick={() => void resend(m.id)}>
                            Resend
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {messages.data.messages.length === 0 && (
              <Empty title="No messages yet">They appear when a booking is confirmed.</Empty>
            )}
            <Pager info={messages.data} onPage={setPage} />
          </div>
        )}
      </div>
    </>
  );
}
