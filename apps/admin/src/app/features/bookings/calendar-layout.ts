import type {
  AdminBooking,
  AdminService,
  AdminStaff,
  BookingSource,
  BookingStatus,
  Channel,
  LocalDate,
} from '@booking-bot/shared';
import {
  businessDateOf,
  businessMinutesOf,
  businessTimeOf,
} from '../../core/time/business-time';

/**
 * Pure layout of the bookings calendar: which columns there are, where each
 * booking sits in the day grid, and how statuses look. All times are
 * business-local (Asia/Yerevan).
 */

/** The day grid shows at least these hours; bookings outside widen it. */
export const DEFAULT_DAY_START_HOUR = 9;
export const DEFAULT_DAY_END_HOUR = 21;
/** Height of one hour in the day grid, in px. */
export const HOUR_HEIGHT_PX = 80;

export interface StatusMeta {
  label: string;
  /** Booking block in the calendar (theme tokens only). */
  block: string;
  /** Small dot in front of the status label. */
  dot: string;
}

/** Legend order. */
export const STATUS_ORDER = [
  'confirmed',
  'done',
  'no_show',
  'cancelled',
] as const satisfies readonly BookingStatus[];

/** Status colors come from the `--status-*` theme tokens (styles.css). */
export const STATUS_META: Record<BookingStatus, StatusMeta> = {
  confirmed: {
    label: 'Confirmed',
    block: 'border-status-confirmed bg-status-confirmed/15',
    dot: 'bg-status-confirmed',
  },
  done: {
    label: 'Done',
    block: 'border-status-done bg-status-done/15',
    dot: 'bg-status-done',
  },
  no_show: {
    label: 'No-show',
    block: 'border-status-no-show bg-status-no-show/15',
    dot: 'bg-status-no-show',
  },
  cancelled: {
    label: 'Cancelled',
    block:
      'border-status-cancelled bg-status-cancelled/10 text-muted-foreground',
    dot: 'bg-status-cancelled',
  },
};

const CHANNEL_LABELS: Record<Channel, string> = {
  telegram: 'Telegram',
  whatsapp: 'WhatsApp',
};

const SOURCE_LABELS: Record<BookingSource, string> = {
  ...CHANNEL_LABELS,
  admin: 'Admin panel',
};

export function channelLabel(channel: Channel | null): string {
  return channel ? CHANNEL_LABELS[channel] : 'Unknown';
}

export function sourceLabel(source: BookingSource): string {
  return SOURCE_LABELS[source];
}

/** A booking with its business-local times and names resolved. */
export interface CalendarBooking {
  booking: AdminBooking;
  start: string;
  end: string;
  serviceName: string;
  staffName: string;
}

/** Line height of a day-view block's text, in px (Tailwind `leading-4`). */
const BLOCK_LINE_PX = 16;

/**
 * How many text lines fit in a day-view block of `heightMin` minutes, and its
 * vertical padding: 3 lines (time, customer, service) for longer visits; 2
 * ("10:00 Anna", service) for 30 minutes; 1 for the shortest. Without this a
 * 30-minute block (38 px) clipped its third line over the next booking.
 */
export function blockFit(heightMin: number): {
  lines: 1 | 2 | 3;
  padPx: number;
} {
  const px = (heightMin * HOUR_HEIGHT_PX) / 60 - 2;
  if (px >= 3 * BLOCK_LINE_PX + 8) return { lines: 3, padPx: 4 };
  if (px >= 2 * BLOCK_LINE_PX + 4) return { lines: 2, padPx: 2 };
  return { lines: 1, padPx: 0 };
}

/** A booking placed in a day column: minutes from the grid's top. */
export interface PlacedBooking extends CalendarBooking {
  top: number;
  height: number;
  /** Side-by-side position among bookings that overlap it (cancelled ones). */
  lane: number;
  lanes: number;
}

export interface DayColumn {
  staffId: string;
  name: string;
  /** Not taking bookings any more (shown only because it has some here). */
  inactive: boolean;
  bookings: PlacedBooking[];
}

export interface DayGrid {
  startHour: number;
  endHour: number;
  hours: number[];
  columns: DayColumn[];
}

export interface WeekDay {
  date: LocalDate;
  bookings: CalendarBooking[];
}

export interface Directory {
  staff: readonly AdminStaff[];
  services: readonly AdminService[];
}

export function toCalendarBooking(
  booking: AdminBooking,
  directory: Directory,
): CalendarBooking {
  return {
    booking,
    start: businessTimeOf(booking.startAt),
    end: businessTimeOf(booking.endAt),
    serviceName:
      directory.services.find((s) => s.id === booking.serviceId)?.name ??
      'Unknown service',
    staffName:
      directory.staff.find((s) => s.id === booking.staffId)?.name ??
      'Unknown barber',
  };
}

const byStart = (a: AdminBooking, b: AdminBooking) =>
  a.startAt.localeCompare(b.startAt);

/**
 * The day view of `date`: one column per active barber (in their order),
 * plus inactive or unknown barbers who still have bookings that day.
 */
export function dayGrid(
  date: LocalDate,
  bookings: readonly AdminBooking[],
  directory: Directory,
): DayGrid {
  const ofDay = bookings.filter((b) => b.date === date).sort(byStart);
  const minutes = ofDay.map((b) => span(b, date));

  const startHour = Math.min(
    DEFAULT_DAY_START_HOUR,
    ...minutes.map((m) => Math.floor(m.start / 60)),
  );
  const endHour = Math.max(
    DEFAULT_DAY_END_HOUR,
    ...minutes.map((m) => Math.ceil(m.end / 60)),
  );

  const staff = [...directory.staff].sort(
    (a, b) => a.order - b.order || a.name.localeCompare(b.name),
  );
  const withBookings = new Set(ofDay.map((b) => b.staffId));
  const columns: DayColumn[] = staff
    .filter((s) => s.active || withBookings.has(s.id))
    .map((s) => ({
      staffId: s.id,
      name: s.name,
      inactive: !s.active,
      bookings: [],
    }));
  for (const staffId of withBookings) {
    if (!columns.some((c) => c.staffId === staffId)) {
      columns.push({
        staffId,
        name: 'Unknown barber',
        inactive: true,
        bookings: [],
      });
    }
  }

  for (const column of columns) {
    const own = ofDay.filter((b) => b.staffId === column.staffId);
    const lanes = assignLanes(own.map((b) => span(b, date)));
    column.bookings = own.map((booking, i) => {
      const { start, end } = span(booking, date);
      return {
        ...toCalendarBooking(booking, directory),
        top: start - startHour * 60,
        height: Math.max(end - start, 15),
        ...lanes[i],
      };
    });
  }

  return {
    startHour,
    endHour,
    hours: Array.from({ length: endHour - startHour }, (_, i) => startHour + i),
    columns,
  };
}

/** The week view: each day's bookings in time order. */
export function weekDays(
  days: readonly LocalDate[],
  bookings: readonly AdminBooking[],
  directory: Directory,
): WeekDay[] {
  const sorted = [...bookings].sort(byStart);
  return days.map((date) => ({
    date,
    bookings: sorted
      .filter((b) => b.date === date)
      .map((b) => toCalendarBooking(b, directory)),
  }));
}

/**
 * Business-local minutes of a booking within `date`; a booking that runs
 * past midnight is cut at the end of the day.
 */
function span(
  booking: AdminBooking,
  date: LocalDate,
): { start: number; end: number } {
  const start = businessMinutesOf(booking.startAt);
  const end =
    businessDateOf(booking.endAt) === date
      ? businessMinutesOf(booking.endAt)
      : 24 * 60;
  return { start, end: Math.max(end, start) };
}

/**
 * Puts overlapping intervals (sorted by start) side by side: each gets a lane
 * and the lane count of its overlap cluster. A confirmed booking can overlap
 * a cancelled one that freed the same slot.
 */
export function assignLanes(
  intervals: readonly { start: number; end: number }[],
): { lane: number; lanes: number }[] {
  const result: { lane: number; lanes: number }[] = [];
  let cluster: number[] = [];
  let laneEnds: number[] = [];
  let clusterEnd = -Infinity;

  const closeCluster = () => {
    for (const i of cluster) result[i].lanes = laneEnds.length;
    cluster = [];
    laneEnds = [];
  };

  intervals.forEach(({ start, end }, i) => {
    if (start >= clusterEnd) closeCluster();
    let lane = laneEnds.findIndex((laneEnd) => laneEnd <= start);
    if (lane === -1) lane = laneEnds.push(end) - 1;
    else laneEnds[lane] = end;
    result[i] = { lane, lanes: 1 };
    cluster.push(i);
    clusterEnd = Math.max(clusterEnd, end);
  });
  closeCluster();
  return result;
}
