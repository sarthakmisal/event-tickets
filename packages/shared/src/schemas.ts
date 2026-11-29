import { z } from 'zod';
import {
  EVENT_CATEGORIES,
  MAX_COMMISSION_BPS,
  MAX_SEATS_PER_LAYOUT,
  MAX_TICKETS_PER_BOOKING,
  MAX_TIERS,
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

const eventFields = {
  title: z.string().trim().min(3).max(120),
  description: z.string().trim().max(5000).default(''),
  venue: z.string().trim().min(2).max(160),
  startsAt: isoDate,
  endsAt: isoDate.nullable().default(null),
  /** First ticket type ("General") created with the event; change types later in Seating. */
  pricePaise,
  capacity: z.number().int().min(1).max(100_000),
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
export const createBookingSchema = z
  .object({
    customerName: name,
    customerPhone: phoneSchema,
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
    attendeeNames: z.array(z.string().trim().max(80)).max(MAX_TICKETS_PER_BOOKING).default([]),
  })
  .superRefine((b, ctx) => {
    const given = [b.quantity, b.items, b.seats].filter((v) => v !== undefined).length;
    if (given !== 1) {
      ctx.addIssue({ code: 'custom', message: 'Choose your tickets', path: ['quantity'] });
      return;
    }
    const total =
      b.quantity ?? b.seats?.length ?? (b.items ?? []).reduce((sum, i) => sum + i.quantity, 0);
    if (total > MAX_TICKETS_PER_BOOKING) {
      ctx.addIssue({
        code: 'custom',
        message: `At most ${MAX_TICKETS_PER_BOOKING} tickets per booking`,
        path: ['quantity'],
      });
    }
    if (b.seats && new Set(b.seats).size !== b.seats.length) {
      ctx.addIssue({ code: 'custom', message: 'A seat was picked twice', path: ['seats'] });
    }
    if (b.attendeeNames.length > total) {
      ctx.addIssue({
        code: 'custom',
        message: 'More attendee names than tickets',
        path: ['attendeeNames'],
      });
    }
  });

/** Number of tickets a booking request asks for. */
export const requestedCount = (b: CreateBookingInput): number =>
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
export type ConfirmPaymentInput = z.infer<typeof confirmPaymentSchema>;
export type ScanInput = z.infer<typeof scanSchema>;
