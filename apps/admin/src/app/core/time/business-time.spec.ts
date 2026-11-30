import {
  addDays,
  businessDateOf,
  businessMinutesOf,
  businessTimeOf,
  daysFrom,
  formatLongDate,
  formatShortDate,
  parseLocalDate,
  startOfWeek,
} from './business-time';

describe('business time (Asia/Yerevan)', () => {
  // Changes the zone of the test runner, as a browser in another zone would.
  afterEach(() => vi.unstubAllEnvs());

  it('formats a UTC instant as Yerevan wall-clock time (UTC+4)', () => {
    expect(businessTimeOf('2026-11-30T06:00:00.000Z')).toBe('10:00');
    expect(businessDateOf('2026-11-30T06:00:00.000Z')).toBe('2026-11-30');
    expect(businessMinutesOf('2026-11-30T06:15:00.000Z')).toBe(10 * 60 + 15);
  });

  it('crosses the Yerevan day boundary at 20:00 UTC, not at UTC midnight', () => {
    expect(businessDateOf('2026-11-30T19:59:00.000Z')).toBe('2026-11-30');
    expect(businessTimeOf('2026-11-30T19:59:00.000Z')).toBe('23:59');
    expect(businessDateOf('2026-11-30T20:00:00.000Z')).toBe('2026-12-01');
    expect(businessTimeOf('2026-11-30T20:00:00.000Z')).toBe('00:00');
  });

  it.each(['America/Los_Angeles', 'Pacific/Kiritimati', 'UTC'])(
    'is independent of the browser timezone (%s)',
    (zone) => {
      vi.stubEnv('TZ', zone);
      const instant = new Date('2026-11-30T21:30:00.000Z');
      // The process zone really changed (else this spec would prove nothing).
      const localHour = new Intl.DateTimeFormat('en-GB', {
        hour: '2-digit',
        hourCycle: 'h23',
      }).format(instant);
      const expectedLocal = new Intl.DateTimeFormat('en-GB', {
        hour: '2-digit',
        hourCycle: 'h23',
        timeZone: zone,
      }).format(instant);
      expect(localHour).toBe(expectedLocal);

      expect(businessTimeOf(instant)).toBe('01:30');
      expect(businessDateOf(instant)).toBe('2026-12-01');
      expect(formatShortDate('2026-12-01')).toMatch(/^Tue,? 1 Dec$/);
    },
  );

  it('does date math on calendar dates', () => {
    expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    // Monday-based weeks.
    expect(startOfWeek('2026-11-30')).toBe('2026-11-30'); // Monday
    expect(startOfWeek('2026-12-06')).toBe('2026-11-30'); // Sunday
    expect(startOfWeek('2026-12-02')).toBe('2026-11-30');
    expect(daysFrom('2026-11-30', 3)).toEqual([
      '2026-11-30',
      '2026-12-01',
      '2026-12-02',
    ]);
  });

  it('parses only real dates', () => {
    expect(parseLocalDate('2026-11-30')).toBe('2026-11-30');
    expect(parseLocalDate('2026-02-30')).toBeNull();
    expect(parseLocalDate('tomorrow')).toBeNull();
    expect(parseLocalDate(undefined)).toBeNull();
  });

  it('labels dates', () => {
    expect(formatLongDate('2026-11-30')).toBe('Monday 30 November 2026');
    expect(formatShortDate('2026-11-30')).toMatch(/^Mon,? 30 Nov$/);
  });
});
