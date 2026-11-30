/**
 * The CI-safe run of the free-text evals: recorded model answers through the
 * real validation and the conversation engine over the demo barbershop. The
 * live run against OpenAI is `npx nx eval-intents api` (eval-intents.ts).
 */
import { DateTime } from 'luxon';
import { describe, expect, it } from 'vitest';
import { FixedClock } from '../../common/clock';
import { chat } from '../../testing/fakes';
import { chatHarness, demoStore } from '../../testing/chat-harness';
import { inWindow } from '../../conversation/free-text';
import { parseIntent } from '../intent';
import { EVAL_CHAT_ID, EVAL_NOW, INTENT_EVALS } from './intent-evals.data';
import {
  compareIntent,
  evalContext,
  formatTable,
  RecordedIntentExtractor,
  runIntentEvals,
} from './run-evals';

describe('free-text evals (recorded answers)', () => {
  it('has 15 cases with unique ids', () => {
    expect(INTENT_EVALS).toHaveLength(15);
    expect(new Set(INTENT_EVALS.map((c) => c.id)).size).toBe(15);
  });

  it('shows the model the demo names and a fixed Yerevan today', () => {
    expect(evalContext()).toEqual({
      today: '2026-11-30',
      weekday: 'Monday',
      time: '09:00',
      timezone: 'Asia/Yerevan',
      services: ['Haircut', 'Beard trim', 'Haircut + beard', 'Kids cut'],
      staff: ['Aram', 'Davit', 'Sona'],
    });
  });

  // The recorded answers are hand-written until a live run refreshes them
  // (docs/PLAN.md → AI), so this mainly checks the data and the comparison.
  it('every recorded answer matches its expected extraction', async () => {
    const rows = await runIntentEvals(new RecordedIntentExtractor());
    expect(formatTable(rows)).toContain('15/15 passed');
    expect(rows.filter((r) => !r.pass)).toEqual([]);
  });

  it.each(INTENT_EVALS.map((c) => [c.id, c] as const))(
    '%s: the engine lands in the expected step without booking',
    async (_id, evalCase) => {
      const d = demoStore(EVAL_NOW);
      const bot = chatHarness(
        d,
        new FixedClock(EVAL_NOW),
        new RecordedIntentExtractor([evalCase]),
      );
      const before = structuredClone(d.bookings);

      await bot.send(chat(EVAL_CHAT_ID, 'Anna').text(evalCase.message));

      expect(bot.state(EVAL_CHAT_ID)).toBe(evalCase.outcome);
      expect(bot.adapter.sent).toHaveLength(1);
      expect(bot.bookingService.calls).toBe(0);
      expect(d.bookings).toEqual(before);

      // Offered times are inside the asked window or, when nothing is, at
      // most the 4 nearest (all outside it).
      const intent = parseIntent(evalCase.recorded);
      const window = intent?.timeWindow;
      if (evalCase.outcome === 'chooseSlot' && window) {
        const times = bot.adapter
          .labels()
          .filter((label) => /^\d\d:\d\d$/.test(label));
        expect(times.length).toBeGreaterThan(0);
        const nearest = bot.adapter.last.text.startsWith('Nothing free');
        if (nearest) expect(times.length).toBeLessThanOrEqual(4);
        for (const time of times) {
          const t = DateTime.fromFormat(time, 'HH:mm');
          expect(inWindow(t.hour * 60 + t.minute, window)).toBe(!nearest);
        }
      }
    },
  );

  it('reports a wrong extraction', () => {
    const problems = compareIntent(
      {
        intent: 'book',
        service: 'Haircut',
        date: '2026-12-01',
        timeWindow: { from: ['16:00', '18:00'], to: null },
      },
      {
        kind: 'intent',
        intent: {
          intent: 'book',
          service: 'Beard trim',
          staff: null,
          date: '2026-12-02',
          timeWindow: { from: '19:00', to: '21:00' },
        },
      },
    );
    expect(problems).toEqual([
      'service Beard trim, want Haircut',
      'date 2026-12-02, want 2026-12-01',
      'timeWindow.from 19:00, want 16:00–18:00',
      'timeWindow.to 21:00, want null',
    ]);
    expect(
      compareIntent({ intent: 'other' }, { kind: 'failed', reason: 'timeout' }),
    ).toEqual(['no intent (timeout)']);
  });
});
