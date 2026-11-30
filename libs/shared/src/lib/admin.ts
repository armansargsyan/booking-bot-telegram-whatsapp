/**
 * Contracts of the admin REST API (`/api/admin/*`): response shapes and the
 * zod schemas that validate every request at the boundary. Shared by the api
 * and the admin app. Instants travel as ISO strings.
 */
import { z } from 'zod';
import {
  BOOKING_SOURCES,
  BOOKING_STATUSES,
  type BookingSource,
  type BookingStatus,
  type Channel,
  isLocalDate,
  isValidDayIntervals,
  type LocalDate,
  type TimeInterval,
  type Weekday,
  WEEKDAYS,
} from './booking';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/, 'must be a document id');
const localDate = z.string().refine(isLocalDate, 'must be a date (YYYY-MM-DD)');
const name = z.string().trim().min(1, 'is required').max(60, 'is too long');

/** The longest range one request may ask for (calendar, stats). */
export const MAX_RANGE_DAYS = 62;

const dayNumber = (date: string) =>
  Date.parse(`${date}T00:00:00Z`) / 86_400_000;

/** `?from=YYYY-MM-DD&to=YYYY-MM-DD`, inclusive, at most MAX_RANGE_DAYS days. */
export const dateRangeQuery = z
  .object({ from: localDate, to: localDate })
  .strict()
  .refine((q) => q.from <= q.to, {
    message: 'from must not be after to',
    path: ['to'],
  })
  .refine((q) => dayNumber(q.to) - dayNumber(q.from) < MAX_RANGE_DAYS, {
    message: `at most ${MAX_RANGE_DAYS} days`,
    path: ['to'],
  });
export type DateRangeQuery = z.infer<typeof dateRangeQuery>;

// ── Responses ───────────────────────────────────────────────────────────────

/** `GET /api/admin/me` */
export interface AdminMe {
  uid: string;
  email: string | null;
  businessId: string;
}

export interface AdminBooking {
  id: string;
  serviceId: string;
  staffId: string;
  customer: { id: string; name: string; channel: Channel | null };
  startAt: string;
  endAt: string;
  date: LocalDate;
  status: BookingStatus;
  source: BookingSource;
  price: number;
  cancelledBy: 'customer' | 'owner' | null;
}

export interface AdminService {
  id: string;
  name: string;
  durationMin: number;
  price: number;
  active: boolean;
  order: number;
}

export interface AdminStaff {
  id: string;
  name: string;
  serviceIds: string[];
  active: boolean;
  order: number;
}

/** Weekday (1 = Monday) → working intervals; `[]` is a day off. */
export type AdminWorkingWeek = Record<
  (typeof WEEKDAYS)[number],
  TimeInterval[]
>;

export interface AdminDayOff {
  id: string;
  date: LocalDate;
  staffId: string | null;
  reason: string;
}

export interface AdminStats {
  from: LocalDate;
  to: LocalDate;
  totals: {
    bookings: number;
    confirmed: number;
    done: number;
    cancelled: number;
    noShow: number;
  };
  /** Shares of all bookings in the range, 0–1 (0 when there are none). */
  cancellationRate: number;
  noShowRate: number;
  perDay: {
    date: LocalDate;
    total: number;
    cancelled: number;
    noShow: number;
  }[];
  /** Business-local start hour (0–23) → visits (confirmed or done), busiest first. */
  busiestHours: { hour: number; count: number }[];
  /** Visits (confirmed or done) per barber. */
  perStaff: { staffId: string; count: number }[];
}

// ── Requests ────────────────────────────────────────────────────────────────

export const completeBookingBody = z
  .object({ status: z.enum(['done', 'no_show']) })
  .strict();
export type CompleteBookingBody = z.infer<typeof completeBookingBody>;

const serviceFields = {
  name,
  durationMin: z.number().int().min(5).max(480),
  price: z.number().int().min(0).max(10_000_000),
  active: z.boolean(),
  order: z.number().int().min(0).max(1000),
};
export const createServiceBody = z.object(serviceFields).strict();
export const updateServiceBody = z
  .object(serviceFields)
  .partial()
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, 'nothing to update');
export type CreateServiceBody = z.infer<typeof createServiceBody>;
export type UpdateServiceBody = z.infer<typeof updateServiceBody>;

const staffFields = {
  name,
  serviceIds: z.array(id).max(50),
  active: z.boolean(),
  order: z.number().int().min(0).max(1000),
};
export const createStaffBody = z.object(staffFields).strict();
export const updateStaffBody = z
  .object(staffFields)
  .partial()
  .strict()
  .refine((patch) => Object.keys(patch).length > 0, 'nothing to update');
export type CreateStaffBody = z.infer<typeof createStaffBody>;
export type UpdateStaffBody = z.infer<typeof updateStaffBody>;

const interval = z.object({ start: z.string(), end: z.string() }).strict();
export const workingDayBody = z
  .object({ intervals: z.array(interval).max(6) })
  .strict()
  .refine((b) => isValidDayIntervals(b.intervals), {
    message:
      'intervals must be HH:mm, start before end, sorted and not overlapping',
    path: ['intervals'],
  });
export type WorkingDayBody = z.infer<typeof workingDayBody>;

/** A weekday path segment: exactly one digit 1–7 (1 = Monday). */
export const weekdayParam = z
  .string()
  .regex(/^[1-7]$/, 'must be 1–7')
  .transform((value) => Number(value) as Weekday);

export const idParam = id;

export const createDayOffBody = z
  .object({
    date: localDate,
    staffId: id.nullable(),
    reason: z.string().trim().max(200).default(''),
  })
  .strict();
export type CreateDayOffBody = z.infer<typeof createDayOffBody>;

/** Runtime lists for the admin's filters. */
export const ADMIN_BOOKING_STATUSES = BOOKING_STATUSES;
export const ADMIN_BOOKING_SOURCES = BOOKING_SOURCES;
