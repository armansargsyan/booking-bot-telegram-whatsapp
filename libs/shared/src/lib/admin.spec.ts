import { describe, expect, it } from 'vitest';
import {
  completeBookingBody,
  createDayOffBody,
  createServiceBody,
  createStaffBody,
  dateRangeQuery,
  idParam,
  updateServiceBody,
  weekdayParam,
  workingDayBody,
} from './admin';

const ok = (
  schema: { safeParse: (v: unknown) => { success: boolean } },
  v: unknown,
) => schema.safeParse(v).success;

describe('admin request schemas', () => {
  it('date ranges: valid, ordered, at most 62 days, no extra keys', () => {
    expect(ok(dateRangeQuery, { from: '2026-12-01', to: '2026-12-07' })).toBe(
      true,
    );
    expect(ok(dateRangeQuery, { from: '2026-12-01', to: '2026-12-01' })).toBe(
      true,
    );
    expect(ok(dateRangeQuery, { from: '2026-12-07', to: '2026-12-01' })).toBe(
      false,
    );
    expect(ok(dateRangeQuery, { from: '2026-12-01', to: '2027-02-01' })).toBe(
      false,
    );
    expect(ok(dateRangeQuery, { from: '2026-02-30', to: '2026-03-01' })).toBe(
      false,
    );
    expect(
      ok(dateRangeQuery, { from: '2026-12-01', to: '2026-12-02', x: 1 }),
    ).toBe(false);
  });

  it('complete: done or no_show only', () => {
    expect(ok(completeBookingBody, { status: 'done' })).toBe(true);
    expect(ok(completeBookingBody, { status: 'no_show' })).toBe(true);
    expect(ok(completeBookingBody, { status: 'cancelled' })).toBe(false);
  });

  it('services: create needs every field; update needs at least one; strict', () => {
    const service = {
      name: 'Haircut',
      durationMin: 45,
      price: 6000,
      active: true,
      order: 1,
    };
    expect(ok(createServiceBody, service)).toBe(true);
    expect(ok(createServiceBody, { ...service, durationMin: 2 })).toBe(false);
    expect(ok(createServiceBody, { ...service, price: 99.5 })).toBe(false);
    expect(ok(createServiceBody, { ...service, name: '   ' })).toBe(false);
    expect(ok(createServiceBody, { ...service, id: 'x' })).toBe(false);
    expect(ok(updateServiceBody, { price: 6500 })).toBe(true);
    expect(ok(updateServiceBody, {})).toBe(false);
  });

  it('staff: service ids must be document ids', () => {
    const staff = {
      name: 'Aram',
      serviceIds: ['haircut'],
      active: true,
      order: 1,
    };
    expect(ok(createStaffBody, staff)).toBe(true);
    expect(ok(createStaffBody, { ...staff, serviceIds: ['../x'] })).toBe(false);
  });

  it('working day: valid intervals only', () => {
    expect(ok(workingDayBody, { intervals: [] })).toBe(true);
    expect(
      ok(workingDayBody, { intervals: [{ start: '10:00', end: '14:00' }] }),
    ).toBe(true);
    expect(
      ok(workingDayBody, { intervals: [{ start: '14:00', end: '10:00' }] }),
    ).toBe(false);
    expect(
      ok(workingDayBody, { intervals: [{ start: '10:00', end: '24:00' }] }),
    ).toBe(false);
  });

  it('days off, ids and weekdays', () => {
    expect(
      createDayOffBody.parse({ date: '2026-12-31', staffId: null }),
    ).toEqual({
      date: '2026-12-31',
      staffId: null,
      reason: '',
    });
    expect(ok(createDayOffBody, { date: '2026-12-31', staffId: 'a/b' })).toBe(
      false,
    );
    expect(ok(idParam, 'abc_1')).toBe(true);
    expect(ok(idParam, '..')).toBe(false);
    expect(weekdayParam.parse('3')).toBe(3);
    expect(ok(weekdayParam, '8')).toBe(false);
    for (const bad of ['0x2', ' 2', '2.0', '12', '']) {
      expect(ok(weekdayParam, bad), bad).toBe(false);
    }
  });
});
