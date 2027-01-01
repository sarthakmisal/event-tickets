import { useEffect, useState } from 'react';
import { Icon } from '../../components/Icon';
import { Empty, LoadState, PageHead, Pager, Select } from '../../components/ui';
import { api } from '../../lib/api';
import { useQuery } from '../../lib/hooks';
import { BookingsTable } from './BookingsTable';

/** Every booking, searchable: the place to help a buyer who lost their tickets. */
export function BookingsPage() {
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [eventId, setEventId] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(text.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [text]);
  const events = useQuery(() => api.events.options(), []);
  const list = useQuery(
    () => api.bookings.list({ eventId, search, page }),
    [eventId, search, page],
    30_000,
  );

  return (
    <>
      <PageHead
        title="Bookings"
        sub="Buyer lost their tickets? Search their phone or name, then send them on WhatsApp or copy the link. Send only to the number on the booking."
      />
      <div className="toolbar">
        <div className="search">
          <Icon name="search" />
          <input
            type="text"
            placeholder="Phone, name or ticket code"
            aria-label="Search bookings"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <Select
          aria-label="Event"
          value={eventId}
          onChange={(e) => {
            setEventId(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All events</option>
          {events.data?.map((e) => (
            <option key={e.id} value={e.id}>
              {e.title}
            </option>
          ))}
        </Select>
        {eventId && (
          <a className="btn" href={api.bookings.guestListUrl(eventId)} download>
            <Icon name="download" />
            Guest list
          </a>
        )}
      </div>
      <div className="card">
        <LoadState loading={list.loading && !list.data} error={list.error} onRetry={list.reload} />
        {list.data && (
          <>
            <BookingsTable bookings={list.data.bookings} showEvent onChanged={list.reload} />
            {list.data.bookings.length === 0 && (
              <Empty title={search ? 'No booking matches' : 'No bookings yet'}>
                {search && 'Try the 10-digit phone number, or part of the name.'}
              </Empty>
            )}
            <Pager info={list.data} onPage={setPage} />
          </>
        )}
      </div>
    </>
  );
}
