import type {
  EventGateDto,
  OrganiserDetailDto,
  PayoutRates,
  PayoutRequestPage,
  PersonDto,
  ScanPage,
  BalancePage,
  BookingDto,
  BookingPage,
  EventChangeDto,
  EventOptionDto,
  EventPageDto,
  MessagePage,
  PayoutPage,
  SiteInfoDto,
  CreatedBookingDto,
  DashboardDto,
  EventDto,
  GateEventDto,
  MessageDto,
  OrganiserDto,
  PublicBookingDto,
  PublicEventDto,
  ScanLogDto,
  ScanResultDto,
  TicketViewDto,
  UserDto,
  WhatsAppStatusDto,
  SeatMapDto,
  MediaDto,
} from '@et/shared';
import { ApiError } from './types';
import type { Api, MockPayment, StaffCode } from './types';

type ErrorBody = { error?: { code: string; message: string; field?: string } };

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  const raw = body instanceof Blob;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: {
        'X-Requested-With': 'fetch',
        ...(body !== undefined && { 'Content-Type': raw ? body.type : 'application/json' }),
      },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError('NETWORK', 'Cannot reach the server. Check your connection.', undefined, 0);
  }
  const data = (await res.json().catch(() => null)) as (T & ErrorBody) | null;
  if (!res.ok) {
    const e = data?.error;
    throw new ApiError(
      e?.code ?? 'INTERNAL',
      e?.message ?? 'Something went wrong',
      e?.field,
      res.status,
    );
  }
  return data as T;
}

const get = <T>(url: string) => request<T>('GET', url);
const post = <T>(url: string, body: unknown = {}) => request<T>('POST', url, body);
const patch = <T>(url: string, body: unknown) => request<T>('PATCH', url, body);
const put = <T>(url: string, body: unknown) => request<T>('PUT', url, body);
const del = <T>(url: string) => request<T>('DELETE', url);
/** "?page=2&search=asha", leaving out what is not set. */
const query = (params: Record<string, string | number | undefined>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, String(v));
  return q.size ? `?${q.toString()}` : '';
};
const token = (t: string) => `t=${encodeURIComponent(t)}`;

export function createHttpApi(): Api {
  return {
    auth: {
      login: async (input) => (await post<{ user: UserDto }>('/api/auth/login', input)).user,
      logout: async () => {
        await post('/api/auth/logout');
      },
      changePassword: async (currentPassword, newPassword) => {
        await post('/api/auth/password', { currentPassword, newPassword });
      },
      forgot: async (email) => {
        await post('/api/auth/forgot', { email });
      },
      reset: async (t, newPassword) => {
        await post('/api/auth/reset', { token: t, newPassword });
      },
      staffReset: async (input) => {
        await post('/api/auth/staff-reset', input);
      },
      me: async () => {
        try {
          return (await get<{ user: UserDto }>('/api/auth/me')).user;
        } catch (e) {
          if (e instanceof ApiError && e.status === 401) return null;
          throw e;
        }
      },
    },
    payouts: {
      balances: (page) => get<BalancePage>(`/api/payouts/balances${query({ page })}`),
      list: (page) => get<PayoutPage>(`/api/payouts${query({ page })}`),
      create: async (i) => {
        await post('/api/payouts', i);
      },
      void: async (id) => {
        await post(`/api/payouts/${id}/void`);
      },
      rates: async () => (await get<{ rates: PayoutRates }>('/api/payouts/settings')).rates,
      setRates: async (rates) =>
        (await put<{ rates: PayoutRates }>('/api/payouts/settings', rates)).rates,
      requests: (page) => get<PayoutRequestPage>(`/api/payouts/requests${query({ page })}`),
      request: async (i) => {
        await post('/api/payouts/requests', i);
      },
      withdraw: async (id) => {
        await post(`/api/payouts/requests/${id}/withdraw`);
      },
      decline: async (id, reason) => {
        await post(`/api/payouts/requests/${id}/decline`, { reason });
      },
      pay: async (id, i) => {
        await post(`/api/payouts/requests/${id}/pay`, i);
      },
    },
    dashboard: {
      get: async () => (await get<{ dashboard: DashboardDto }>('/api/dashboard')).dashboard,
    },
    organisers: {
      list: async () => (await get<{ organisers: OrganiserDto[] }>('/api/organisers')).organisers,
      detail: (id) => get<OrganiserDetailDto>(`/api/organisers/${id}`),
      create: async (i) =>
        (await post<{ organiser: OrganiserDto }>('/api/organisers', i)).organiser,
      update: async (id, i) =>
        (await patch<{ organiser: OrganiserDto }>(`/api/organisers/${id}`, i)).organiser,
    },
    events: {
      list: (page, organiserId) => get<EventPageDto>(`/api/events${query({ page, organiserId })}`),
      gate: async (id) => (await get<{ gate: EventGateDto }>(`/api/events/${id}/gate`)).gate,
      scans: (id, page, staffId) =>
        get<ScanPage>(`/api/events/${id}/scans${query({ page, staffId })}`),
      options: async () => (await get<{ events: EventOptionDto[] }>('/api/events/options')).events,
      history: async (id) =>
        (await get<{ history: EventChangeDto[] }>(`/api/events/${id}/history`)).history,
      get: async (id) => (await get<{ event: EventDto }>(`/api/events/${id}`)).event,
      create: async (i) => (await post<{ event: EventDto }>('/api/events', i)).event,
      update: async (id, i) => (await patch<{ event: EventDto }>(`/api/events/${id}`, i)).event,
      requestCancel: async (id, requested) => {
        const url = `/api/events/${id}/cancel-request`;
        return (await (requested ? post : del)<{ event: EventDto }>(url)).event;
      },
      saveSeating: async (id, i) =>
        (await put<{ event: EventDto }>(`/api/events/${id}/seating`, i)).event,
    },
    media: {
      upload: async (file) => (await post<{ media: MediaDto }>('/api/media', file)).media,
    },
    bookings: {
      list: ({ eventId, search, page }) =>
        get<BookingPage>(`/api/bookings${query({ eventId, search, page })}`),
      get: async (id) => (await get<{ booking: BookingDto }>(`/api/bookings/${id}`)).booking,
      sellForCash: async (eventId, i) =>
        (await post<{ booking: BookingDto }>(`/api/bookings/cash/${eventId}`, i)).booking,
      cancelCash: async (id) =>
        (await post<{ booking: BookingDto }>(`/api/bookings/${id}/cancel-cash`)).booking,
      guestListUrl: (eventId) => `/api/bookings/guest-list/${eventId}`,
    },
    staff: {
      list: async () => (await get<{ staff: PersonDto[] }>('/api/staff')).staff,
      create: async (i) => (await post<{ staff: UserDto }>('/api/staff', i)).staff,
      resetCode: (id) => post<StaffCode>(`/api/staff/${id}/reset-code`),
      setPassword: async (id, password) => {
        await post(`/api/staff/${id}/password`, { password });
      },
      setActive: async (id, active) =>
        (await patch<{ staff: UserDto }>(`/api/staff/${id}`, { active })).staff,
    },
    messages: {
      list: (page) => get<MessagePage>(`/api/messages${query({ page })}`),
      resend: async (id) =>
        (await post<{ message: MessageDto }>(`/api/messages/${id}/resend`)).message,
    },
    whatsapp: {
      status: async () => (await get<{ whatsapp: WhatsAppStatusDto }>('/api/whatsapp')).whatsapp,
      connect: async () =>
        (await post<{ whatsapp: WhatsAppStatusDto }>('/api/whatsapp/connect')).whatsapp,
      disconnect: async () =>
        (await post<{ whatsapp: WhatsAppStatusDto }>('/api/whatsapp/disconnect')).whatsapp,
      sendTest: async (phone) => {
        await post('/api/whatsapp/test', { phone });
      },
      releaseHold: async (id) =>
        (await post<{ whatsapp: WhatsAppStatusDto }>(`/api/whatsapp/holds/${id}/release`)).whatsapp,
    },
    gate: {
      events: async () => (await get<{ events: GateEventDto[] }>('/api/gate/events')).events,
      scan: async (i) => (await post<{ result: ScanResultDto }>('/api/gate/scan', i)).result,
      recent: async (id) =>
        (await get<{ scans: ScanLogDto[] }>(`/api/gate/events/${id}/scans`)).scans,
    },
    public: {
      site: async () => (await get<{ site: SiteInfoDto }>('/api/public/site')).site,
      emailTickets: (id, t, email) =>
        post<PublicBookingDto>(`/api/public/bookings/${id}/email?${token(t)}`, { email }),
      events: async () => (await get<{ events: PublicEventDto[] }>('/api/public/events')).events,
      event: async (id) => (await get<{ event: PublicEventDto }>(`/api/public/events/${id}`)).event,
      book: (eventId, i) => post<CreatedBookingDto>(`/api/public/events/${eventId}/bookings`, i),
      booking: (id, t) => get<PublicBookingDto>(`/api/public/bookings/${id}?${token(t)}`),
      confirm: (id, t, i) =>
        post<PublicBookingDto>(`/api/public/bookings/${id}/confirm?${token(t)}`, i),
      seats: (id) => get<SeatMapDto>(`/api/public/events/${id}/seats`),
      refresh: (id, t) => post<PublicBookingDto>(`/api/public/bookings/${id}/refresh?${token(t)}`),
      cancel: (id, t) => post<PublicBookingDto>(`/api/public/bookings/${id}/cancel?${token(t)}`),
      ticket: (code) => get<TicketViewDto>(`/api/public/tickets/${encodeURIComponent(code)}`),
      mockPay: (orderId, outcome = 'captured') =>
        post<MockPayment>('/api/public/dev/mock-pay', { orderId, outcome }),
    },
  };
}
