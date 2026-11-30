import {
  intervalError,
  nextInterval,
  sameIntervals,
  sortIntervals,
} from './working-hours';

const i = (start: string, end: string) => ({ start, end });

describe('intervalError', () => {
  it('accepts sorted, touching and unsorted intervals that do not overlap', () => {
    const day = [i('14:00', '19:00'), i('10:00', '14:00')];
    expect(intervalError(day, 0)).toBeNull();
    expect(intervalError(day, 1)).toBeNull();
  });

  it('needs both times', () => {
    expect(intervalError([i('', '19:00')], 0)).toBe('Enter a start time.');
    expect(intervalError([i('10:00', '')], 0)).toBe('Enter an end time.');
  });

  it('rejects an end before or at the start', () => {
    expect(intervalError([i('18:00', '10:00')], 0)).toBe(
      'The end must be after the start.',
    );
    expect(intervalError([i('10:00', '10:00')], 0)).toBe(
      'The end must be after the start.',
    );
  });

  it('names the interval an overlap is with', () => {
    const day = [i('10:00', '14:00'), i('13:00', '19:00')];
    expect(intervalError(day, 0)).toBe('Overlaps 13:00–19:00.');
    expect(intervalError(day, 1)).toBe('Overlaps 10:00–14:00.');
  });

  it('ignores invalid neighbours when looking for overlaps', () => {
    const day = [i('10:00', '14:00'), i('12:00', '11:00')];
    expect(intervalError(day, 0)).toBeNull();
  });
});

describe('interval helpers', () => {
  it('sorts by start time and copies', () => {
    const day = [i('14:00', '19:00'), i('09:00', '13:00')];
    const sorted = sortIntervals(day);
    expect(sorted).toEqual([i('09:00', '13:00'), i('14:00', '19:00')]);
    expect(sorted[0]).not.toBe(day[1]);
  });

  it('compares by value', () => {
    expect(sameIntervals([i('10:00', '19:00')], [i('10:00', '19:00')])).toBe(
      true,
    );
    expect(sameIntervals([i('10:00', '19:00')], [i('10:00', '18:00')])).toBe(
      false,
    );
    expect(sameIntervals([], [i('10:00', '18:00')])).toBe(false);
  });

  it('suggests the next interval', () => {
    expect(nextInterval([])).toEqual(i('10:00', '19:00'));
    expect(nextInterval([i('10:00', '14:00')])).toEqual(i('14:00', '15:00'));
    expect(nextInterval([i('10:00', '23:30')])).toEqual(i('23:30', '23:59'));
    expect(nextInterval([i('10:00', '23:59')])).toBeNull();
  });
});
