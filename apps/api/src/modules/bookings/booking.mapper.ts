import type { BookingDto, BookingPaymentDto, CustomerBookingDto, TicketDto } from '@et/shared';
import type { LineRow } from '../events/tiers.repository';
import type { PaymentRow } from '../payments/payments.repository';
import type { TicketRow } from '../tickets/tickets.repository';
import type { BookingWithEvent } from './bookings.repository';

export const toTicketDto = (t: TicketRow): TicketDto => ({
  id: t.id,
  code: t.code,
  attendeeName: t.attendee_name,
  state: t.state,
  tierName: t.tier_name,
  seatLabel: t.seat_label,
});

export const toBookingPaymentDto = (p: PaymentRow): BookingPaymentDto => ({
  status: p.status,
  method: p.method,
  failureReason: p.failure_reason,
  failedAttempts: p.failed_attempts,
  refundStatus: p.refund_status,
  refundedAt: p.refunded_at?.toISOString() ?? null,
});

/** What the buyer gets. The commission split is not theirs to see, so it is never included. */
export const toCustomerBookingDto = (
  b: BookingWithEvent,
  tickets: TicketRow[],
  payment?: PaymentRow,
  lines: LineRow[] = [],
): CustomerBookingDto => ({
  id: b.id,
  eventId: b.event_id,
  eventTitle: b.event_title,
  customerName: b.customer_name,
  customerPhone: b.customer_phone,
  quantity: b.quantity,
  amountPaise: b.amount_paise,
  chargePaise: b.charge_paise,
  source: b.source,
  status: b.status,
  needsRefund: b.needs_refund,
  payment: payment ? toBookingPaymentDto(payment) : null,
  holdExpiresAt: b.hold_expires_at?.toISOString() ?? null,
  paidAt: b.paid_at?.toISOString() ?? null,
  createdAt: b.created_at.toISOString(),
  items: lines.map((l) => ({
    tierName: l.tier_name,
    seatLabel: l.seat_label,
    pricePaise: l.price_paise,
  })),
  tickets: tickets.filter((t) => t.booking_id === b.id).map(toTicketDto),
});

/** The owner's and organiser's view: the same booking plus how the money is split. */
export const toBookingDto = (...args: Parameters<typeof toCustomerBookingDto>): BookingDto => ({
  ...toCustomerBookingDto(...args),
  accessToken: args[0].access_token,
  platformFeePaise: args[0].platform_fee_paise,
  organiserSharePaise: args[0].organiser_share_paise,
});
