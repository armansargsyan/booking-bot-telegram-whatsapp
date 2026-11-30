/** Runs the free-text evals against an IntentExtractor and reports per case. */
import { minutesOfDay } from '@booking-bot/shared';
import { buildDemoData } from '../../demo/demo-data';
import {
  type ExtractedIntent,
  type IntentContext,
  sanitizeMessage,
} from '../intent';
import { IntentExtractor } from '../intent-extractor';
import { intentContext } from '../intent.service';
import {
  INTENT_TIMEOUT_MS,
  type IntentResult,
  readIntent,
} from '../read-intent';
import {
  EVAL_NOW,
  type ExpectedIntent,
  INTENT_EVALS,
  type IntentEvalCase,
  type TimeExpectation,
} from './intent-evals.data';

/** What the model sees in the evals: the demo shop's names, today fixed. */
export function evalContext(): IntentContext {
  const demo = buildDemoData(EVAL_NOW);
  return intentContext({
    business: demo.business,
    now: EVAL_NOW,
    serviceNames: demo.services.filter((s) => s.active).map((s) => s.name),
    staffNames: demo.staff.filter((s) => s.active).map((s) => s.name),
  });
}

/** Answers each eval message with its recorded model output (CI). */
export class RecordedIntentExtractor extends IntentExtractor {
  readonly enabled = true;
  private readonly answers: Map<string, unknown>;

  constructor(cases: readonly IntentEvalCase[] = INTENT_EVALS) {
    super();
    // Keyed by the message as the extractor receives it (sanitised).
    this.answers = new Map(
      cases.map((c) => [sanitizeMessage(c.message), c.recorded]),
    );
  }

  async extract(message: string): Promise<unknown> {
    if (!this.answers.has(message)) {
      throw new Error('no recorded answer for this message');
    }
    return structuredClone(this.answers.get(message));
  }
}

export interface EvalRow {
  id: string;
  pass: boolean;
  problems: string[];
  got: ExtractedIntent | null;
}

const matchesTime = (expected: TimeExpectation, actual: string | null) => {
  if (expected === null || typeof expected === 'string') {
    return expected === actual;
  }
  if (actual === null) return false;
  const minute = minutesOfDay(actual);
  return (
    minute >= minutesOfDay(expected[0]) && minute <= minutesOfDay(expected[1])
  );
};

const sameName = (expected: string | null, actual: string | null) =>
  expected === null || actual === null
    ? expected === actual
    : expected.toLowerCase() === actual.toLowerCase();

/** What differs from the expectation (empty: pass). */
export function compareIntent(
  expected: ExpectedIntent,
  result: IntentResult,
): string[] {
  if (result.kind !== 'intent') {
    return [
      result.kind === 'failed'
        ? `no intent (${result.reason}${result.error ? `: ${result.error}` : ''})`
        : 'no intent (disabled)',
    ];
  }
  const got = result.intent;
  const problems: string[] = [];
  const intents: readonly string[] =
    typeof expected.intent === 'string' ? [expected.intent] : expected.intent;
  if (!intents.includes(got.intent)) {
    problems.push(`intent ${got.intent}, want ${intents.join('|')}`);
  }
  for (const key of ['service', 'staff', 'date'] as const) {
    const want = expected[key];
    if (want !== undefined && !sameName(want, got[key])) {
      problems.push(`${key} ${got[key]}, want ${want}`);
    }
  }
  if (expected.timeWindow !== undefined) {
    const want = expected.timeWindow;
    if (want === null) {
      if (got.timeWindow !== null) problems.push('timeWindow set, want none');
    } else if (got.timeWindow === null) {
      problems.push('no timeWindow');
    } else {
      for (const bound of ['from', 'to'] as const) {
        const w = want[bound];
        if (w !== undefined && !matchesTime(w, got.timeWindow[bound])) {
          problems.push(
            `timeWindow.${bound} ${got.timeWindow[bound]}, want ${typeof w === 'string' || w === null ? w : w.join('–')}`,
          );
        }
      }
    }
  }
  return problems;
}

/** Runs every case, one at a time, through the same path as the bot. */
export async function runIntentEvals(
  extractor: IntentExtractor,
  cases: readonly IntentEvalCase[] = INTENT_EVALS,
  timeoutMs = INTENT_TIMEOUT_MS,
): Promise<EvalRow[]> {
  const context = evalContext();
  const rows: EvalRow[] = [];
  for (const c of cases) {
    const result = await readIntent(extractor, c.message, context, timeoutMs);
    const problems = compareIntent(c.expected, result);
    rows.push({
      id: c.id,
      pass: problems.length === 0,
      problems,
      got: result.kind === 'intent' ? result.intent : null,
    });
  }
  return rows;
}

/** A plain-text pass/fail table plus a total line. */
export function formatTable(rows: readonly EvalRow[]): string {
  const width = Math.max(4, ...rows.map((r) => r.id.length));
  const lines = [
    `${'case'.padEnd(width)}  result  details`,
    `${'-'.repeat(width)}  ------  -------`,
    ...rows.map(
      (r) =>
        `${r.id.padEnd(width)}  ${r.pass ? 'PASS  ' : 'FAIL  '}  ${r.problems.join('; ')}`,
    ),
  ];
  const passed = rows.filter((r) => r.pass).length;
  lines.push('', `${passed}/${rows.length} passed`);
  return lines.join('\n');
}
