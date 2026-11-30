// Entry of dist/apps/api/eval-intents.js: `npx nx eval-intents api`. The live
// free-text eval: sends the 15 eval messages to the real model (costs a few
// cents) and prints a pass/fail table. Never part of `nx test` or CI.
import { OpenAiIntentExtractor } from './ai/intent-extractor';
import { formatTable, runIntentEvals } from './ai/evals/run-evals';
import { errorName } from './common/error-name';
import { envSchema } from './config/env.schema';

const env = envSchema
  .pick({ OPENAI_API_KEY: true, OPENAI_MODEL: true })
  .required({ OPENAI_API_KEY: true })
  .safeParse(
    Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== '')),
  );

if (!env.success) {
  console.error(
    'The live eval needs a valid OPENAI_API_KEY (e.g. in .env); not run. The recorded-answer eval runs in `npx nx test api`.',
  );
  process.exitCode = 1;
} else {
  const model = env.data.OPENAI_MODEL;
  const extractor = new OpenAiIntentExtractor({
    apiKey: env.data.OPENAI_API_KEY,
    model,
  });
  try {
    console.log(`Free-text evals against ${model}:\n`);
    const rows = await runIntentEvals(extractor);
    console.log(formatTable(rows));
    process.exitCode = rows.every((row) => row.pass) ? 0 : 1;
  } catch (error) {
    // Never print the error object: it could carry request details.
    console.error(`eval-intents failed: ${errorName(error)}`);
    process.exitCode = 1;
  }
}
