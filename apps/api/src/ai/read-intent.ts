import { errorName } from '../common/error-name';
import {
  type ExtractedIntent,
  type IntentContext,
  parseIntent,
  sanitizeMessage,
} from './intent';
import type { IntentExtractor } from './intent-extractor';

/** How long the customer waits for the model before getting the buttons. */
export const INTENT_TIMEOUT_MS = 8_000;

export type IntentFailure = 'timeout' | 'error' | 'invalid' | 'empty';

export type IntentResult =
  | { kind: 'intent'; intent: ExtractedIntent }
  /** Free text isn't configured (no API key). */
  | { kind: 'disabled' }
  /** `error`: what went wrong, for logs (an error class name, never a message). */
  | { kind: 'failed'; reason: IntentFailure; error?: string };

class IntentTimeoutError extends Error {
  override readonly name = 'IntentTimeoutError';
}

/**
 * Sanitises the message, asks the extractor with a hard timeout (the signal
 * aborts the request, and the race stops waiting even if it doesn't) and
 * validates the output. Never throws.
 */
export async function readIntent(
  extractor: IntentExtractor,
  text: string,
  context: IntentContext,
  timeoutMs = INTENT_TIMEOUT_MS,
): Promise<IntentResult> {
  if (!extractor.enabled) return { kind: 'disabled' };
  const message = sanitizeMessage(text);
  if (!message) return { kind: 'failed', reason: 'empty' };

  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const error = new IntentTimeoutError();
      controller.abort(error);
      reject(error);
    }, timeoutMs);
  });
  try {
    const raw = await Promise.race([
      extractor.extract(message, context, controller.signal),
      timeout,
    ]);
    const intent = parseIntent(raw);
    return intent
      ? { kind: 'intent', intent }
      : { kind: 'failed', reason: 'invalid' };
  } catch (error) {
    return controller.signal.aborted
      ? { kind: 'failed', reason: 'timeout' }
      : { kind: 'failed', reason: 'error', error: errorName(error) };
  } finally {
    clearTimeout(timer);
  }
}
