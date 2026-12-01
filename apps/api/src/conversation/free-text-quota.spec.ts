import { Logger } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AiUsageRepository } from '../ai/ai-usage.repository';
import { AppConfigService } from '../config/app-config.service';
import { MemoryAiUsage } from '../testing/fakes';
import { FreeTextQuota } from './free-text-quota';

const yerevan = { timezone: 'Asia/Yerevan' };
const request = (now: string, customerId = 'telegram_1') => ({
  businessId: 'fade-and-co',
  business: yerevan,
  customerId,
  now: new Date(now),
});

describe('FreeTextQuota', () => {
  let usage: MemoryAiUsage;
  let quota: FreeTextQuota;

  beforeEach(async () => {
    vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    usage = new MemoryAiUsage();
    const moduleRef = await Test.createTestingModule({
      providers: [
        FreeTextQuota,
        { provide: AiUsageRepository, useValue: usage },
        { provide: AppConfigService, useValue: { aiDailyLimit: 2 } },
      ],
    }).compile();
    quota = moduleRef.get(FreeTextQuota);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('allows AI_DAILY_LIMIT calls a business-local day', async () => {
    const at = '2026-11-30T05:00:00Z';
    expect(await quota.claim(request(at))).toBe('ok');
    expect(await quota.claim(request(at))).toBe('ok');
    expect(await quota.claim(request(at))).toBe('limit');
    expect(usage.counts.get('fade-and-co/telegram_1_2026-11-30')).toBe(2);
  });

  it('counts the Yerevan day: 20:00 UTC is already tomorrow there', async () => {
    expect(await quota.claim(request('2026-11-30T19:59:59Z'))).toBe('ok');
    expect(await quota.claim(request('2026-11-30T20:00:00Z'))).toBe('ok');
    expect([...usage.counts.keys()]).toEqual([
      'fade-and-co/telegram_1_2026-11-30',
      'fade-and-co/telegram_1_2026-12-01',
    ]);
  });

  it('fails closed on a store error or an unusable time zone, naming no one', async () => {
    usage.fail = true;
    expect(await quota.claim(request('2026-11-30T05:00:00Z'))).toBe(
      'unavailable',
    );
    usage.fail = false;
    expect(
      await quota.claim({
        ...request('2026-11-30T05:00:00Z'),
        business: { timezone: 'Mars/Olympus' },
      }),
    ).toBe('unavailable');
    expect(usage.counts.size).toBe(0);
    const lines = vi
      .mocked(Logger.prototype.warn)
      .mock.calls.map((call) => String(call[0]));
    expect(lines).toEqual([
      'free-text usage check failed (Error): buttons only',
      'free-text usage check failed (RangeError): buttons only',
    ]);
  });
});
