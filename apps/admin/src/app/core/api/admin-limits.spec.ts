// The spec may import zod-backed values from the shared lib: specs are not
// part of the bundle. It pins the admin's mirrored limits to the real schemas.
import {
  createDayOffBody,
  createServiceBody,
  createStaffBody,
  MAX_RANGE_DAYS,
  workingDayBody,
} from '@booking-bot/shared';
import { ADMIN_LIMITS, isTimeOfDay, minutesOfDay } from './admin-limits';

const service = {
  name: 'Haircut',
  durationMin: 30,
  price: 8000,
  active: true,
  order: 0,
};
const staff = { name: 'Aram', serviceIds: [], active: true, order: 0 };
const ok = (
  schema: { safeParse(v: unknown): { success: boolean } },
  v: unknown,
) => schema.safeParse(v).success;

describe('ADMIN_LIMITS', () => {
  it('match the api schemas for services', () => {
    const L = ADMIN_LIMITS;
    expect(
      ok(createServiceBody, { ...service, name: 'x'.repeat(L.nameMax) }),
    ).toBe(true);
    expect(
      ok(createServiceBody, { ...service, name: 'x'.repeat(L.nameMax + 1) }),
    ).toBe(false);
    expect(
      ok(createServiceBody, { ...service, durationMin: L.durationMin }),
    ).toBe(true);
    expect(
      ok(createServiceBody, { ...service, durationMin: L.durationMin - 1 }),
    ).toBe(false);
    expect(
      ok(createServiceBody, { ...service, durationMin: L.durationMax }),
    ).toBe(true);
    expect(
      ok(createServiceBody, { ...service, durationMin: L.durationMax + 1 }),
    ).toBe(false);
    expect(ok(createServiceBody, { ...service, price: 0 })).toBe(true);
    expect(ok(createServiceBody, { ...service, price: L.priceMax })).toBe(true);
    expect(ok(createServiceBody, { ...service, price: L.priceMax + 1 })).toBe(
      false,
    );
    expect(ok(createServiceBody, { ...service, order: L.orderMax })).toBe(true);
    expect(ok(createServiceBody, { ...service, order: L.orderMax + 1 })).toBe(
      false,
    );
  });

  it('match the api schemas for staff, hours and days off', () => {
    const L = ADMIN_LIMITS;
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);
    expect(
      ok(createStaffBody, { ...staff, serviceIds: ids(L.staffServicesMax) }),
    ).toBe(true);
    expect(
      ok(createStaffBody, {
        ...staff,
        serviceIds: ids(L.staffServicesMax + 1),
      }),
    ).toBe(false);

    const hours = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        start: `${String(i * 2).padStart(2, '0')}:00`,
        end: `${String(i * 2 + 1).padStart(2, '0')}:00`,
      }));
    expect(ok(workingDayBody, { intervals: hours(L.intervalsMax) })).toBe(true);
    expect(ok(workingDayBody, { intervals: hours(L.intervalsMax + 1) })).toBe(
      false,
    );

    const dayOff = { date: '2026-12-01', staffId: null };
    expect(
      ok(createDayOffBody, {
        ...dayOff,
        reason: 'x'.repeat(L.dayOffReasonMax),
      }),
    ).toBe(true);
    expect(
      ok(createDayOffBody, {
        ...dayOff,
        reason: 'x'.repeat(L.dayOffReasonMax + 1),
      }),
    ).toBe(false);

    expect(L.rangeDays).toBe(MAX_RANGE_DAYS);
  });

  it('reads HH:mm times as the api does', () => {
    expect(isTimeOfDay('09:30')).toBe(true);
    expect(isTimeOfDay('23:59')).toBe(true);
    expect(isTimeOfDay('24:00')).toBe(false);
    expect(isTimeOfDay('9:30')).toBe(false);
    expect(isTimeOfDay('')).toBe(false);
    expect(minutesOfDay('10:15')).toBe(615);
  });
});
