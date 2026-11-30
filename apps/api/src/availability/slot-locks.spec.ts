import { describe, expect, it } from 'vitest';
import { slotLockIds } from './slot-locks';

const at = (iso: string) => new Date(iso);
const minute = (iso: string) => Math.floor(at(iso).getTime() / 60_000);

describe('slotLockIds', () => {
  it('one id per grid cell the booking covers', () => {
    expect(
      slotLockIds(
        'aram',
        at('2026-12-01T06:00:00Z'),
        at('2026-12-01T06:45:00Z'),
        15,
      ),
    ).toEqual([
      `aram_${minute('2026-12-01T06:00:00Z')}`,
      `aram_${minute('2026-12-01T06:15:00Z')}`,
      `aram_${minute('2026-12-01T06:30:00Z')}`,
    ]);
  });

  it('a duration off the grid still covers its last partial cell', () => {
    // 50 minutes on a 15-minute grid: 4 cells (the last one partly).
    expect(
      slotLockIds(
        'aram',
        at('2026-12-01T06:00:00Z'),
        at('2026-12-01T06:50:00Z'),
        15,
      ),
    ).toHaveLength(4);
  });

  it('overlapping bookings share a cell; back-to-back ones do not', () => {
    const a = slotLockIds(
      'aram',
      at('2026-12-01T06:00:00Z'),
      at('2026-12-01T06:50:00Z'),
      15,
    );
    const overlapping = slotLockIds(
      'aram',
      at('2026-12-01T06:45:00Z'),
      at('2026-12-01T07:15:00Z'),
      15,
    );
    const next = slotLockIds(
      'aram',
      at('2026-12-01T07:00:00Z'),
      at('2026-12-01T07:30:00Z'),
      15,
    );
    expect(a.some((id) => overlapping.includes(id))).toBe(true);
    expect(a.some((id) => next.includes(id))).toBe(false);
  });

  it('locks are per barber', () => {
    const start = at('2026-12-01T06:00:00Z');
    const end = at('2026-12-01T06:30:00Z');
    const aram = slotLockIds('aram', start, end, 15);
    const davit = slotLockIds('davit', start, end, 15);
    expect(aram.some((id) => davit.includes(id))).toBe(false);
  });
});
