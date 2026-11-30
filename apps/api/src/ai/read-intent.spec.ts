import { afterEach, describe, expect, it, vi } from 'vitest';
import { ScriptedIntentExtractor } from '../testing/fakes';
import type { IntentContext } from './intent';
import { DisabledIntentExtractor } from './intent-extractor';
import { intentContext } from './intent.service';
import { INTENT_TIMEOUT_MS, readIntent } from './read-intent';

const context = {} as IntentContext;
const answer = {
  intent: 'other',
  service: null,
  staff: null,
  date: null,
  timeWindow: null,
};

describe('readIntent', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the validated intent', async () => {
    const extractor = new ScriptedIntentExtractor(answer);
    expect(await readIntent(extractor, ' hello\u0000 ', context)).toEqual({
      kind: 'intent',
      intent: answer,
    });
    expect(extractor.calls[0].message).toBe('hello');
  });

  it('does nothing when disabled or the text is empty', async () => {
    expect(
      await readIntent(new DisabledIntentExtractor(), 'hi', context),
    ).toEqual({ kind: 'disabled' });
    const extractor = new ScriptedIntentExtractor(answer);
    expect(await readIntent(extractor, ' \n​ ', context)).toEqual({
      kind: 'failed',
      reason: 'empty',
    });
    expect(extractor.calls).toHaveLength(0);
  });

  it(`gives up after ${INTENT_TIMEOUT_MS} ms and aborts the request`, async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    // Ignores the signal on purpose: the timeout must not depend on it.
    const extractor = new ScriptedIntentExtractor(
      (_m: string, s: AbortSignal) => {
        signal = s;
        return new Promise(() => undefined);
      },
    );
    const pending = readIntent(extractor, 'hi', context);
    await vi.advanceTimersByTimeAsync(INTENT_TIMEOUT_MS - 1);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toEqual({ kind: 'failed', reason: 'timeout' });
    expect(signal?.aborted).toBe(true);
  });

  it('reports errors by class name only', async () => {
    const extractor = new ScriptedIntentExtractor(() =>
      Promise.reject(new TypeError('401 sk-secret-in-message')),
    );
    const result = await readIntent(extractor, 'hi', context);
    expect(result).toEqual({
      kind: 'failed',
      reason: 'error',
      error: 'TypeError',
    });
    expect(JSON.stringify(result)).not.toContain('sk-');
  });

  it('rejects output that is not an intent', async () => {
    for (const raw of ['{"intent":"book"}', { intent: 'hack' }, null, 42]) {
      expect(
        await readIntent(new ScriptedIntentExtractor(raw), 'hi', context),
      ).toEqual({ kind: 'failed', reason: 'invalid' });
    }
  });
});

describe('intentContext', () => {
  const request = (now: Date) => ({
    business: { timezone: 'Asia/Yerevan' },
    now,
    serviceNames: ['Haircut'],
    staffNames: ['Aram'],
  });

  it('uses the Yerevan date, not UTC, across midnight', () => {
    // 21:30 UTC on Monday is 01:30 on Tuesday in Yerevan (UTC+4).
    expect(intentContext(request(new Date('2026-11-30T21:30:00Z')))).toEqual({
      today: '2026-12-01',
      weekday: 'Tuesday',
      time: '01:30',
      timezone: 'Asia/Yerevan',
      services: ['Haircut'],
      staff: ['Aram'],
    });
    // 19:59 UTC is still Monday 23:59 there.
    const late = intentContext(request(new Date('2026-11-30T19:59:00Z')));
    expect([late.today, late.weekday, late.time]).toEqual([
      '2026-11-30',
      'Monday',
      '23:59',
    ]);
  });
});
