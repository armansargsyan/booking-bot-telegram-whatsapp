import { describe, expect, it } from 'vitest';
import {
  BOOKING_STATUSES,
  isValidDayIntervals,
  WEEKDAYS,
} from '@booking-bot/shared';
import { rulesOf } from '../availability/availability.service';
import { staffSlots } from '../availability/slots';
import { assertValidBusiness } from '../business/business.repository';
import { buildDemoData } from './demo-data';

// Monday 2026-11-30, 09:00 in Yerevan; a Sunday evening; and 00:30 on
// Tuesday 1 Dec in Yerevan, when it is still Monday in UTC.
const MONDAY = new Date('2026-11-30T05:00:00Z');
const SUNDAY = new Date('2026-12-06T17:00:00Z');
const AFTER_MIDNIGHT = new Date('2026-11-30T20:30:00Z');

describe('demo data', () => {
  for (const now of [MONDAY, SUNDAY, AFTER_MIDNIGHT]) {
    describe(`at ${now.toISOString()}`, () => {
      const data = buildDemoData(now);

      it('has a valid business, 4 services and 3 barbers with different services', () => {
        expect(() => assertValidBusiness(data.business)).not.toThrow();
        expect(
          data.services.map((s) => [s.name, s.durationMin, s.price]),
        ).toEqual([
          ['Haircut', 45, 6000],
          ['Beard trim', 30, 4000],
          ['Haircut + beard', 75, 9000],
          ['Kids cut', 30, 4500],
        ]);
        expect(data.staff).toHaveLength(3);
        const offered = data.staff.map((s) =>
          [...s.serviceIds].sort().join(','),
        );
        expect(new Set(offered).size).toBe(3);
        const serviceIds = new Set(data.services.map((s) => s.id));
        for (const member of data.staff) {
          expect(member.serviceIds.every((id) => serviceIds.has(id))).toBe(
            true,
          );
        }
      });

      it('gives every barber valid hours, closed on Sundays, and one day off', () => {
        for (const member of data.staff) {
          const week = data.hours.get(member.id);
          expect(week).toBeDefined();
          for (const day of WEEKDAYS) {
            expect(isValidDayIntervals(week?.[day] ?? [])).toBe(true);
          }
          expect(week?.[7]).toEqual([]);
        }
        expect(data.daysOff).toHaveLength(1);
        expect(data.daysOff[0].staffId).toBe('davit');
      });

      it('has every booking status, and two fake customers', () => {
        expect(new Set(data.bookings.map((b) => b.status))).toEqual(
          new Set(BOOKING_STATUSES),
        );
        expect(data.customers.map((c) => c.id)).toEqual([
          'telegram_9000000000001',
          'whatsapp_37400000001',
        ]);
        for (const booking of data.bookings) {
          expect(data.customers.some((c) => c.id === booking.customerId)).toBe(
            true,
          );
        }
      });

      it('puts confirmed bookings in the future and past ones in the past', () => {
        for (const booking of data.bookings) {
          if (
            booking.status === 'confirmed' ||
            booking.status === 'cancelled'
          ) {
            expect(booking.startAt > now, booking.id).toBe(true);
          } else {
            expect(booking.endAt < now, booking.id).toBe(true);
          }
        }
      });

      it('each confirmed booking is a real, free slot of its barber (on their day, not on the day off)', () => {
        const rules = {
          ...rulesOf(data.business),
          horizonDays: 30,
          minLeadMin: 0,
        };
        const confirmed = data.bookings.filter((b) => b.status === 'confirmed');
        for (const booking of confirmed) {
          const week = data.hours.get(booking.staffId);
          const weekday =
            new Date(`${booking.date}T12:00:00Z`).getUTCDay() || 7;
          const others = confirmed.filter(
            (b) => b.staffId === booking.staffId && b.id !== booking.id,
          );
          const service = data.services.find((s) => s.id === booking.serviceId);
          const free = staffSlots(
            rules,
            { date: booking.date, durationMin: service?.durationMin ?? 0, now },
            {
              staffId: booking.staffId,
              order: 1,
              intervals: week?.[weekday as 1] ?? [],
              busy: others,
            },
          );
          expect(
            free.some((s) => s.startAt.getTime() === booking.startAt.getTime()),
            booking.id,
          ).toBe(true);
          expect(
            data.daysOff.some(
              (d) => d.date === booking.date && d.staffId === booking.staffId,
            ),
          ).toBe(false);
          expect(booking.slotLockIds.length).toBeGreaterThan(0);
        }
      });

      it('timestamps are plausible: booked before now and before the visit', () => {
        for (const booking of data.bookings) {
          expect(booking.createdAt <= now, booking.id).toBe(true);
          expect(booking.createdAt < booking.startAt, booking.id).toBe(true);
          expect(booking.updatedAt >= booking.createdAt, booking.id).toBe(true);
          expect(booking.updatedAt <= now, booking.id).toBe(true);
        }
        for (const customer of data.customers) {
          expect(customer.createdAt < now).toBe(true);
          expect(customer.lastSeenAt <= now).toBe(true);
          for (const booking of data.bookings.filter(
            (b) => b.customerId === customer.id,
          )) {
            expect(customer.lastSeenAt >= booking.createdAt, booking.id).toBe(
              true,
            );
          }
        }
      });

      it('is deterministic for the same moment', () => {
        expect(buildDemoData(now)).toEqual(data);
      });
    });
  }
});
