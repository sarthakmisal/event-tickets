import type {
  EventGateDto,
  OrganiserDetailDto,
  PayoutRates,
  PayoutRequestPage,
  PayRequestInput,
  PersonDto,
  RequestPayoutInput,
  ScanPage,
  BalancePage,
  BookingDto,
  BookingPage,
  CashSaleInput,
  CreatePayoutInput,
  EventChangeDto,
  EventOptionDto,
  EventPageDto,
  MessagePage,
  PayoutPage,
  SiteInfoDto,
  ConfirmPaymentInput,
  CreateBookingInput,
  CreatedBookingDto,
  CreateEventInput,
  CreateOrganiserInput,
  CreateStaffInput,
  DashboardDto,
  EventDto,
  GateEventDto,
  LoginInput,
  MessageDto,
  OrganiserDto,
  PublicBookingDto,
  PublicEventDto,
  ScanInput,
  ScanLogDto,
  ScanResultDto,
  TicketViewDto,
  UpdateEventInput,
  UpdateOrganiserInput,
  UserDto,
  WhatsAppStatusDto,
  SeatMapDto,
  MediaDto,
  UpdateSeatingInput,
} from '@et/shared';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly field?: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface StaffCode {
  code: string;
  phone: string;
  expiresAt: string;
}

export interface MockPayment {
  providerOrderId: string;
  providerPaymentId: string;
  signature: string;
}

/**
 * Everything the UI needs from a backend. Two implementations: `http` (the real API) and
 * `memory` (the in-browser demo that enforces the same business rules without a database).
 */
export interface Api {
  auth: {
    login(input: LoginInput): Promise<UserDto>;
    logout(): Promise<void>;
    me(): Promise<UserDto | null>;
    changePassword(currentPassword: string, newPassword: string): Promise<void>;
    /** Emails a link; the answer is the same whether or not the account exists. */
    forgot(email: string): Promise<void>;
    reset(token: string, newPassword: string): Promise<void>;
    /** Gate staff: the code from their organiser and a new password. */
    staffReset(input: { phone: string; code: string; newPassword: string }): Promise<void>;
  };
  dashboard: { get(): Promise<DashboardDto> };
  organisers: {
    list(): Promise<OrganiserDto[]>;
    detail(id: string): Promise<OrganiserDetailDto>;
    create(input: CreateOrganiserInput): Promise<OrganiserDto>;
    update(id: string, input: UpdateOrganiserInput): Promise<OrganiserDto>;
  };
  events: {
    /** `organiserId`: owner only. */
    list(page?: number, organiserId?: string): Promise<EventPageDto>;
    /** Who scanned at this event. */
    gate(id: string): Promise<EventGateDto>;
    scans(id: string, page?: number, staffId?: string): Promise<ScanPage>;
    /** Every event's name, for filters. */
    options(): Promise<EventOptionDto[]>;
    /** Owner only. */
    history(id: string): Promise<EventChangeDto[]>;
    get(id: string): Promise<EventDto>;
    create(input: CreateEventInput): Promise<EventDto>;
    update(id: string, input: UpdateEventInput): Promise<EventDto>;
    /** The organiser asks the owner to cancel an event with sold tickets (false: withdraw / turn down). */
    requestCancel(id: string, requested: boolean): Promise<EventDto>;
    saveSeating(id: string, input: UpdateSeatingInput): Promise<EventDto>;
  };
  /** Poster/banner uploads (already resized in the browser). */
  media: { upload(file: Blob): Promise<MediaDto> };
  bookings: {
    list(filter: { eventId?: string; search?: string; page?: number }): Promise<BookingPage>;
    get(id: string): Promise<BookingDto>;
    /** Organiser: tickets sold in person. */
    sellForCash(eventId: string, input: CashSaleInput): Promise<BookingDto>;
    cancelCash(id: string): Promise<BookingDto>;
    /** Address of the Excel file. */
    guestListUrl(eventId: string): string;
  };
  payouts: {
    balances(page?: number): Promise<BalancePage>;
    list(page?: number): Promise<PayoutPage>;
    create(input: CreatePayoutInput): Promise<void>;
    void(id: string): Promise<void>;
    rates(): Promise<PayoutRates>;
    setRates(rates: PayoutRates): Promise<PayoutRates>;
    requests(page?: number): Promise<PayoutRequestPage>;
    request(input: RequestPayoutInput): Promise<void>;
    withdraw(id: string): Promise<void>;
    decline(id: string, reason: string): Promise<void>;
    pay(id: string, input: PayRequestInput): Promise<void>;
  };
  /** Logins with their gate activity. The owner gets everyone, an organiser their own gate staff. */
  staff: {
    list(): Promise<PersonDto[]>;
    create(input: CreateStaffInput): Promise<UserDto>;
    setActive(id: string, active: boolean): Promise<UserDto>;
    /** Owner only. */
    setPassword(id: string, password: string): Promise<void>;
    /** A code the organiser tells their gate staff. Shown once. */
    resetCode(id: string): Promise<StaffCode>;
  };
  messages: { list(page?: number): Promise<MessagePage>; resend(id: string): Promise<MessageDto> };
  /** Link a WhatsApp number by scanning a QR (the owner's number for the platform, an organiser's own). */
  whatsapp: {
    status(): Promise<WhatsAppStatusDto>;
    connect(): Promise<WhatsAppStatusDto>;
    disconnect(): Promise<WhatsAppStatusDto>;
    sendTest(phone: string): Promise<void>;
    /** Owner: send a restricted organiser's waiting messages from the platform number. */
    releaseHold(organiserId: string): Promise<WhatsAppStatusDto>;
  };
  gate: {
    events(): Promise<GateEventDto[]>;
    scan(input: ScanInput): Promise<ScanResultDto>;
    recent(eventId: string): Promise<ScanLogDto[]>;
  };
  public: {
    site(): Promise<SiteInfoDto>;
    emailTickets(id: string, token: string, email: string): Promise<PublicBookingDto>;
    events(): Promise<PublicEventDto[]>;
    event(id: string): Promise<PublicEventDto>;
    /** Live seat availability for seated events. */
    seats(id: string): Promise<SeatMapDto>;
    book(eventId: string, input: CreateBookingInput): Promise<CreatedBookingDto>;
    booking(id: string, token: string): Promise<PublicBookingDto>;
    confirm(id: string, token: string, input: ConfirmPaymentInput): Promise<PublicBookingDto>;
    /** Re-checks an open payment with the provider (server-throttled) and returns the booking. */
    refresh(id: string, token: string): Promise<PublicBookingDto>;
    /** Customer went back without paying: releases the seats unless money already arrived. */
    cancel(id: string, token: string): Promise<PublicBookingDto>;
    ticket(code: string): Promise<TicketViewDto>;
    /** Development checkout only (mock payment provider). */
    mockPay(orderId: string, outcome?: 'captured' | 'failed'): Promise<MockPayment>;
  };
}
