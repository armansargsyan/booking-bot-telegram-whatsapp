import type { Provider } from '@nestjs/common';
import OpenAI from 'openai';
import {
  AppConfigService,
  type OpenAiConfig,
} from '../config/app-config.service';
import {
  buildInstructions,
  INTENT_JSON_SCHEMA,
  type IntentContext,
} from './intent';

/**
 * Turns one (already sanitised) customer message into the raw structured
 * output of a language model. Behind an interface so tests and the CI eval
 * use recorded responses; the result is validated by `parseIntent`.
 */
export abstract class IntentExtractor {
  /** False when no model is configured: free text then gets the buttons. */
  abstract readonly enabled: boolean;
  /**
   * The model's JSON output (unvalidated). Should stop when `signal` aborts;
   * the caller enforces its timeout either way.
   */
  abstract extract(
    message: string,
    context: IntentContext,
    signal: AbortSignal,
  ): Promise<unknown>;
}

/** No OPENAI_API_KEY: free text isn't understood. */
export class DisabledIntentExtractor extends IntentExtractor {
  readonly enabled = false;

  extract(): Promise<unknown> {
    return Promise.reject(new Error('free text is not configured'));
  }
}

/** The bits of the OpenAI client used here (tests pass a fake). */
export type ResponsesApi = Pick<OpenAI['responses'], 'create'>;

/**
 * Reasoning models (gpt-5…, o-series) think briefly: this is classification.
 * The `-chat` variants take no reasoning options.
 */
const isReasoningModel = (model: string) =>
  /^(gpt-5|o\d)/.test(model) && !model.includes('chat');

/**
 * OpenAI's Responses API with structured outputs (strict JSON schema). The
 * conversation isn't stored at OpenAI (`store: false`), only the business's
 * service and barber names go with the message, and no retries: a slow
 * answer falls back to the buttons instead.
 */
export class OpenAiIntentExtractor extends IntentExtractor {
  readonly enabled = true;
  private api: ResponsesApi | null;

  /** `api`: tests only; production builds the client from the key. */
  constructor(
    private readonly config: OpenAiConfig,
    api?: ResponsesApi,
  ) {
    super();
    this.api = api ?? null;
  }

  private get responses(): ResponsesApi {
    this.api ??= new OpenAI({
      apiKey: this.config.apiKey,
      maxRetries: 0,
    }).responses;
    return this.api;
  }

  async extract(
    message: string,
    context: IntentContext,
    signal: AbortSignal,
  ): Promise<unknown> {
    const response = await this.responses.create(
      {
        model: this.config.model,
        instructions: buildInstructions(context),
        input: [{ role: 'user', content: message }],
        text: {
          format: {
            type: 'json_schema',
            name: 'booking_intent',
            strict: true,
            schema: INTENT_JSON_SCHEMA as unknown as Record<string, unknown>,
          },
        },
        ...(isReasoningModel(this.config.model)
          ? { reasoning: { effort: 'low' as const } }
          : {}),
        max_output_tokens: 2000,
        store: false,
      },
      { signal, maxRetries: 0 },
    );
    if (response.status !== 'completed') {
      throw new IntentOutputError(`response ${response.status ?? 'unknown'}`);
    }
    try {
      return JSON.parse(response.output_text) as unknown;
    } catch {
      // A refusal or truncated output: not JSON.
      throw new IntentOutputError('output is not JSON');
    }
  }
}

/** The model answered, but not with usable JSON. */
export class IntentOutputError extends Error {
  override readonly name = 'IntentOutputError';
}

/** Nest provider: OpenAI when OPENAI_API_KEY is set, otherwise disabled. */
export const intentExtractorProvider: Provider = {
  provide: IntentExtractor,
  inject: [AppConfigService],
  useFactory: (config: AppConfigService): IntentExtractor => {
    const openai = config.openai;
    return openai
      ? new OpenAiIntentExtractor(openai)
      : new DisabledIntentExtractor();
  },
};
