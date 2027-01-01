import { z } from 'zod';
import {
  CHARGE_MODES,
  EVENT_CATEGORIES,
  MAX_CHARGE_PAISE,
  MAX_COMMISSION_BPS,
  MAX_SEATS_PER_LAYOUT,
  MAX_TICKETS_PER_BOOKING,
  MAX_TIERS,
  PAYOUT_DIRECTIONS,
  PAYOUT_METHODS,
  PAYOUT_SPEEDS,
  SCAN_MODES,
  SEATING_MODES,
} from './constants';
import { expandLayout } from './seating';

/** Indian mobile number; accepts +91 / 0 prefixes and spaces, normalises to 10 digits. */
export const phoneSchema = z
  .string()
  .transform((v) => v.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, ''))
  .refine((v) => /^[6-9]\d{9}$/.test(v), 'Enter a valid 10-digit mobile number');

const name = z.string().trim().min(2, 'Too short').max(80, 'Too long');
const email = z.string().trim().toLowerCase().email('Enter a valid email');
const password = z.string().min(8, 'At least 8 characters').max(128);
const isoDate = z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid date');

export const loginSchema = z.object({
  login: z.string().trim().min(3).max(120),
  password: z.string().min(1).max(128),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: password,
});

export const createOrganiserSchema = z.object({
  name,
  phone: phoneSchema,
  email,
  password,
  commissionBps: z.number().int().min(0).max(MAX_COMMISSION_BPS),
});

export const updateOrganiserSchema = z
  .object({ commissionBps: z.number().int().min(0).max(MAX_COMMISSION_BPS), active: z.boolean() })
  .partial();

const pricePaise = z.number().int().min(0).max(10_000_000);

/** Presentation details shown on the public site; all optional with sensible defaults. */
const eventDetails = {
  category: z.enum(EVENT_CATEGORIES).default('Other'),
  language: z.string().trim().max(60).default(''),
  city: z.string().trim().max(60).default(''),
  durationMinutes: z
    .number()
    .int()
    .min(5)
    .max(24 * 60)
    .nullable()
    .default(null),
  ageLimit: z.string().trim().max(20).default(''),
  posterId: z.string().uuid().nullable().default(null),
  bannerId: z.string().uuid().nullable().default(null),
};

/** Added by the organiser on top of each paid ticket. */
export const chargeSchema = z
  .object({ mode: z.enum(CHARGE_MODES), value: z.number().int().min(0) })
  .transform((c) => (c.mode === 'NONE' || c.value === 0 ? { mode: 'NONE' as const, value: 0 } : c))
  .refine((c) => c.mode !== 'FIXED' || c.value <= MAX_CHARGE_PAISE, {
    message: `At most ₹${MAX_CHARGE_PAISE / 100} per ticket`,
  })
  .refine((c) => c.mode !== 'PERCENT' || c.value <= MAX_COMMISSION_BPS, {
    message: `At most ${MAX_COMMISSION_BPS / 100}%`,
  });

const eventFields = {
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().max(5000).default(''),
  venue: z.string().trim().min(2).max(160),
  startsAt: isoDate,
  endsAt: isoDate.nullable().default(null),
  /** First ticket type ("General") created with the event; change types later in Seating. */
  pricePaise,
  capacity: z.number().int().min(1).max(100_000),
  charge: chargeSchema.default({ mode: 'NONE', value: 0 }),
  ...eventDetails,
};

export const createEventSchema = z
  .object(eventFields)
  .refine((e) => e.endsAt === null || Date.parse(e.endsAt) > Date.parse(e.startsAt), {
    message: 'End must be after start',
    path: ['endsAt'],
  });

export const updateEventSchema = z
  .object({
    ...eventFields,
    status: z.enum(['DRAFT', 'PUBLISHED', 'CANCELLED']),
    /** Owner only: shown in the home page spotlight. */
    featured: z.boolean(),
  })
  .partial();

const tierSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1, 'Name the ticket type').max(40),
  pricePaise,
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Pick a colour'),
  /** GENERAL seating: how many tickets of this type exist. Ignored for SEATED. */
  capacity: z.number().int().min(0).max(100_000).nullable().default(null),
});

const label = z
  .string()
  .trim()
  .min(1)
  .max(4)
  .regex(/^[A-Za-z0-9]+$/, 'Letters/numbers only');

export const seatLayoutSchema = z
  .object({
    stage: z.string().trim().max(40).optional(),
    sections: z
      .array(
        z.object({
          id: z.string().regex(/^[a-z0-9-]{1,24}$/, 'Section id: lowercase letters, digits, -'),
          name: z.string().trim().min(1).max(40),
          rows: z
            .array(
              z.object({
                label,
                seats: z.number().int().min(1).max(150),
                tierId: z.string().uuid(),
                start: z.number().int().min(0).max(999).optional(),
                gapsAfter: z.array(z.number().int().min(1).max(150)).max(10).optional(),
                offset: z.number().int().min(0).max(100).optional(),
                reverse: z.boolean().optional(),
              }),
            )
            .min(1, 'Add at least one row')
            .max(80),
        }),
      )
      .min(1, 'Add at least one section')
      .max(20),
    blocked: z.array(z.string().max(40)).max(MAX_SEATS_PER_LAYOUT).default([]),
  })
  .refine((l) => expandLayout(l).seats.length <= MAX_SEATS_PER_LAYOUT, {
    message: `At most ${MAX_SEATS_PER_LAYOUT} seats`,
  });

export const updateSeatingSchema = z
  .object({
    mode: z.enum(SEATING_MODES),
    tiers: z.array(tierSchema).min(1, 'Add a ticket type').max(MAX_TIERS),
    layout: seatLayoutSchema.nullable().default(null),
  })
  .superRefine((s, ctx) => {
    if (s.mode === 'SEATED' && !s.layout) {
      ctx.addIssue({ code: 'custom', message: 'Design the seat layout', path: ['layout'] });
    }
    if (s.mode === 'GENERAL') {
      s.tiers.forEach((t, i) => {
        if (t.capacity === null)
          ctx.addIssue({
            code: 'custom',
            message: 'How many tickets?',
            path: ['tiers', i, 'capacity'],
          });
      });
    }
    const ids = s.tiers.map((t) => t.id);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: 'custom', message: 'Duplicate ticket type', path: ['tiers'] });
    }
  });

export const createStaffSchema = z.object({
  name,
  phone: phoneSchema,
  email: email.nullable().default(null),
  password,
});

/**
 * One of: `seats` (seated events: the seat keys picked on the map), `items` (ticket types and counts),
 * or `quantity` (events with a single ticket type).
 */
const ticketChoice = {
  quantity: z.number().int().min(1).max(MAX_TICKETS_PER_BOOKING).optional(),
  items: z
    .array(
      z.object({
        tierId: z.string().uuid(),
        quantity: z.number().int().min(1).max(MAX_TICKETS_PER_BOOKING),
      }),
    )
    .min(1)
    .max(MAX_TIERS)
    .optional(),
  seats: z.array(z.string().min(3).max(40)).min(1).max(MAX_TICKETS_PER_BOOKING).optional(),
};

export interface TicketChoice {
  quantity?: number;
  items?: { tierId: string; quantity: number }[];
  seats?: string[];
}

function checkChoice(b: TicketChoice, ctx: z.RefinementCtx) {
  const given = [b.quantity, b.items, b.seats].filter((v) => v !== undefined).length;
  if (given !== 1) {
    ctx.addIssue({ code: 'custom', message: 'Choose your tickets', path: ['quantity'] });
    return;
  }
  if (requestedCount(b) > MAX_TICKETS_PER_BOOKING) {
    ctx.addIssue({
      code: 'custom',
      message: `At most ${MAX_TICKETS_PER_BOOKING} tickets per booking`,
      path: ['quantity'],
    });
  }
  if (b.seats && new Set(b.seats).size !== b.seats.length) {
    ctx.addIssue({ code: 'custom', message: 'A seat was picked twice', path: ['seats'] });
  }
}

export const createBookingSchema = z
  .object({
    customerName: name,
    customerPhone: phoneSchema,
    ...ticketChoice,
    attendeeNames: z.array(z.string().trim().max(80)).max(MAX_TICKETS_PER_BOOKING).default([]),
    /** The buyer ticked "send my tickets on WhatsApp". Without it nothing is sent unasked. */
    whatsappConsent: z.boolean().default(false),
  })
  .superRefine((b, ctx) => {
    checkChoice(b, ctx);
    if (b.attendeeNames.length > requestedCount(b)) {
      ctx.addIssue({
        code: 'custom',
        message: 'More attendee names than tickets',
        path: ['attendeeNames'],
      });
    }
  });

/** Tickets the organiser sells in person. No phone is needed when the ticket is printed. */
export const cashSaleSchema = z
  .object({
    customerName: name,
    customerPhone: phoneSchema.nullable().default(null),
    ...ticketChoice,
    whatsappConsent: z.boolean().default(false),
  })
  .superRefine((b, ctx) => {
    checkChoice(b, ctx);
    if (b.whatsappConsent && !b.customerPhone) {
      ctx.addIssue({
        code: 'custom',
        message: 'Enter the WhatsApp number',
        path: ['customerPhone'],
      });
    }
  });

export const emailTicketsSchema = z.object({ email });

export const forgotPasswordSchema = z.object({ email });
export const resetPasswordSchema = z.object({
  token: z.string().min(20).max(100),
  newPassword: password,
});
export const setPasswordSchema = z.object({ password });

export const createPayoutSchema = z.object({
  eventId: z.string().uuid(),
  direction: z.enum(PAYOUT_DIRECTIONS).default('TO_ORGANISER'),
  amountPaise: z.number().int().min(1, 'Enter the amount').max(2_000_000_000),
  method: z.enum(PAYOUT_METHODS),
  reference: z.string().trim().max(60).default(''),
  /** Calendar day the money moved, YYYY-MM-DD. */
  paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick the date'),
  note: z.string().trim().max(200).default(''),
});

export const payoutSettingsSchema = z
  .object({
    sameDayBps: z.number().int().min(0).max(2000, 'At most 20%'),
    nextDayBps: z.number().int().min(0).max(2000, 'At most 20%'),
  })
  .refine((s) => s.nextDayBps <= s.sameDayBps, {
    message: 'Next day cannot cost more than same day',
    path: ['nextDayBps'],
  });

export const requestPayoutSchema = z.object({
  eventId: z.string().uuid(),
  speed: z.enum(PAYOUT_SPEEDS),
  /** Where the money should go, in the organiser's words. */
  payTo: z.string().trim().min(5, 'Enter your UPI ID or bank details').max(200),
});
export const payRequestSchema = createPayoutSchema.pick({
  method: true,
  reference: true,
  paidOn: true,
  note: true,
});
export const declineRequestSchema = z.object({
  reason: z.string().trim().min(3, 'Tell the organiser why').max(200),
});

/** Gate staff: phone, the code their organiser gave them, and the new password. */
export const staffResetSchema = z.object({
  phone: phoneSchema,
  code: z
    .string()
    .transform((v) => v.replace(/\D/g, ''))
    .refine((v) => v.length === 6, 'Enter the 6-digit code'),
  newPassword: password,
});

/** Number of tickets a booking request asks for. */
export const requestedCount = (b: TicketChoice): number =>
  b.quantity ?? b.seats?.length ?? (b.items ?? []).reduce((sum, i) => sum + i.quantity, 0);

export const confirmPaymentSchema = z.object({
  providerOrderId: z.string().min(1).max(100),
  providerPaymentId: z.string().min(1).max(100),
  signature: z.string().min(1).max(200),
});

export const scanSchema = z.object({
  code: z.string().trim().min(1).max(300),
  mode: z.enum(SCAN_MODES),
  eventId: z.string().uuid().optional(),
});

export type LoginInput = z.infer<typeof loginSchema>;
export type CreateOrganiserInput = z.infer<typeof createOrganiserSchema>;
export type UpdateOrganiserInput = z.infer<typeof updateOrganiserSchema>;
export type CreateEventInput = z.infer<typeof createEventSchema>;
export type UpdateEventInput = z.infer<typeof updateEventSchema>;
export type UpdateSeatingInput = z.infer<typeof updateSeatingSchema>;
export type TierInput = z.infer<typeof tierSchema>;
export type CreateStaffInput = z.infer<typeof createStaffSchema>;
export type CreateBookingInput = z.infer<typeof createBookingSchema>;
export type CashSaleInput = z.infer<typeof cashSaleSchema>;
export type CreatePayoutInput = z.infer<typeof createPayoutSchema>;
export type PayoutSettingsInput = z.infer<typeof payoutSettingsSchema>;
export type RequestPayoutInput = z.infer<typeof requestPayoutSchema>;
export type PayRequestInput = z.infer<typeof payRequestSchema>;
export type StaffResetInput = z.infer<typeof staffResetSchema>;
export type ConfirmPaymentInput = z.infer<typeof confirmPaymentSchema>;
export type ScanInput = z.infer<typeof scanSchema>;
