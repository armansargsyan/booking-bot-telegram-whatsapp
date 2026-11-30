import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppConfigService } from '../config/app-config.service';
import { ScriptedIntentExtractor } from '../testing/fakes';
import { INTENT_JSON_SCHEMA, type IntentContext } from './intent';
import {
  DisabledIntentExtractor,
  IntentExtractor,
  intentExtractorProvider,
  IntentOutputError,
  OpenAiIntentExtractor,
  type ResponsesApi,
} from './intent-extractor';
import { IntentService } from './intent.service';

const context: IntentContext = {
  today: '2026-11-30',
  weekday: 'Monday',
  time: '09:00',
  timezone: 'Asia/Yerevan',
  services: ['Haircut'],
  staff: ['Aram'],
};
const KEY = 'sk-' + 'f'.repeat(24);
const answer = {
  intent: 'book',
  service: 'Haircut',
  staff: null,
  date: null,
  timeWindow: null,
};

function fakeApi(response: Record<string, unknown>) {
  const create = vi.fn().mockResolvedValue(response);
  return { api: { create } as unknown as ResponsesApi, create };
}

describe('OpenAiIntentExtractor', () => {
  it('asks for strict structured output with the message as the only user input', async () => {
    const { api, create } = fakeApi({
      status: 'completed',
      output_text: JSON.stringify(answer),
    });
    const extractor = new OpenAiIntentExtractor(
      { apiKey: KEY, model: 'gpt-5.4-mini' },
      api,
    );
    const signal = new AbortController().signal;

    expect(
      await extractor.extract('a haircut please', context, signal),
    ).toEqual(answer);

    const [body, options] = create.mock.calls[0];
    expect(body).toMatchObject({
      model: 'gpt-5.4-mini',
      input: [{ role: 'user', content: 'a haircut please' }],
      text: {
        format: {
          type: 'json_schema',
          name: 'booking_intent',
          strict: true,
          schema: INTENT_JSON_SCHEMA,
        },
      },
      reasoning: { effort: 'low' },
      store: false,
    });
    expect(body.instructions).toContain('Today is Monday, 2026-11-30');
    expect(body.instructions).not.toContain('a haircut please');
    expect(JSON.stringify(body)).not.toContain(KEY);
    expect(options).toEqual({ signal, maxRetries: 0 });
  });

  it.each(['gpt-4.1-mini', 'gpt-5.1-chat-latest'])(
    'sends no reasoning options to %s',
    async (model) => {
      const { api, create } = fakeApi({
        status: 'completed',
        output_text: JSON.stringify(answer),
      });
      await new OpenAiIntentExtractor({ apiKey: KEY, model }, api).extract(
        'hi',
        context,
        new AbortController().signal,
      );
      expect(create.mock.calls[0][0]).not.toHaveProperty('reasoning');
    },
  );

  it('fails on an incomplete response or output that is not JSON', async () => {
    const signal = new AbortController().signal;
    const config = { apiKey: KEY, model: 'gpt-5.4-mini' };
    await expect(
      new OpenAiIntentExtractor(
        config,
        fakeApi({ status: 'incomplete', output_text: '{"intent":' }).api,
      ).extract('hi', context, signal),
    ).rejects.toBeInstanceOf(IntentOutputError);
    await expect(
      new OpenAiIntentExtractor(
        config,
        fakeApi({ status: 'completed', output_text: "I can't help" }).api,
      ).extract('hi', context, signal),
    ).rejects.toBeInstanceOf(IntentOutputError);
  });
});

describe('intentExtractorProvider', () => {
  const build = (openai: AppConfigService['openai']) =>
    (
      intentExtractorProvider as {
        useFactory: (config: AppConfigService) => IntentExtractor;
      }
    ).useFactory({ openai } as AppConfigService);

  it('uses OpenAI only when a key is configured', () => {
    expect(build({ apiKey: KEY, model: 'gpt-5.4-mini' })).toBeInstanceOf(
      OpenAiIntentExtractor,
    );
    const disabled = build(null);
    expect(disabled).toBeInstanceOf(DisabledIntentExtractor);
    expect(disabled.enabled).toBe(false);
  });
});

describe('IntentService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs failures without the message or the error text', async () => {
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const service = new IntentService(
      new ScriptedIntentExtractor(() =>
        Promise.reject(new Error(`bad key ${KEY}`)),
      ),
    );
    const result = await service.read('my secret message', {
      business: { timezone: 'Asia/Yerevan' },
      now: new Date('2026-11-30T05:00:00Z'),
      serviceNames: [],
      staffNames: [],
    });
    expect(result).toEqual({ kind: 'failed', reason: 'error', error: 'Error' });
    expect(warn).toHaveBeenCalledWith('free-text intent failed: error (Error)');
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain('my secret message');
    expect(logged).not.toContain(KEY);
  });
});
