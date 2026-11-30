import type { LocalDate, TimeInterval, Weekday } from '@booking-bot/shared';

/** `businesses/{businessId}` */
export interface Business {
  id: string;
  name: string;
  /** IANA zone all calendar math uses, e.g. `Asia/Yerevan`. */
  timezone: string;
  /** ISO 4217, e.g. `AMD`. Prices are integers in this currency. */
  currency: string;
  /** Slot grid in minutes (start times are multiples of it). */
  slotStepMin: number;
  /** Earliest bookable start, in minutes from now. */
  minLeadMin: number;
  /** How many days ahead customers can book. */
  horizonDays: number;
  address: string;
  phone: string;
}

/** `businesses/{businessId}/services/{serviceId}` */
export interface Service {
  id: string;
  name: string;
  durationMin: number;
  /** Integer amount in the business currency. */
  price: number;
  active: boolean;
  /** Sort order in menus and the admin. */
  order: number;
}

/** `businesses/{businessId}/staff/{staffId}` */
export interface Staff {
  id: string;
  name: string;
  serviceIds: string[];
  active: boolean;
  order: number;
}

/**
 * `businesses/{businessId}/staff/{staffId}/workingHours/{weekday}`: the
 * intervals one barber works on that weekday. No document, or no intervals,
 * means a day off.
 */
export type WorkingWeek = Record<Weekday, TimeInterval[]>;

/** `businesses/{businessId}/daysOff/{dayOffId}` */
export interface DayOff {
  id: string;
  date: LocalDate;
  /** `null`: the whole business is closed that day. */
  staffId: string | null;
  reason: string;
}

export type NewService = Omit<Service, 'id'>;
export type NewStaff = Omit<Staff, 'id'>;
export type NewDayOff = Omit<DayOff, 'id'>;
