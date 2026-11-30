import type { Firestore } from 'firebase-admin/firestore';
import { envSchema } from '../config/env.schema';
import { DEMO_BUSINESS_ID } from './demo-data';
import { seedDemo } from './demo-seed';

export interface SeedJobDeps {
  connect: (projectId: string) => Firestore;
  log: (message: string) => void;
  error: (message: string) => void;
  now: () => Date;
}

export const USAGE = 'Usage: npx nx seed-demo api [-- --confirm]';

/** The variables the seed reads, validated like the api's (empty = unset). */
const seedEnvSchema = envSchema.pick({
  FIREBASE_PROJECT_ID: true,
  FIRESTORE_EMULATOR_HOST: true,
  BUSINESS_ID: true,
});

/**
 * `seed-demo` with its safety checks, as a testable function returning the
 * exit code. The emulator (FIRESTORE_EMULATOR_HOST set) is the default; a
 * real project (FIREBASE_PROJECT_ID) only with `--confirm`.
 */
export async function runSeedJob(
  args: string[],
  env: Record<string, string | undefined>,
  deps: SeedJobDeps,
): Promise<number> {
  const unknown = args.filter((a) => a !== '--confirm');
  if (unknown.length > 0) {
    deps.error(`Unknown option ${unknown.join(' ')}\n${USAGE}`);
    return 1;
  }
  const parsed = seedEnvSchema.safeParse(
    Object.fromEntries(Object.entries(env).filter(([, v]) => v !== '')),
  );
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    deps.error(`${USAGE}\nInvalid environment (e.g. in .env):\n${problems}`);
    return 1;
  }
  const {
    FIREBASE_PROJECT_ID: projectId,
    FIRESTORE_EMULATOR_HOST: emulatorHost,
    BUSINESS_ID: businessId,
  } = parsed.data;
  if (businessId !== DEMO_BUSINESS_ID) {
    deps.error(
      `Note: BUSINESS_ID is "${businessId}", so the bots serve that business, not the demo "${DEMO_BUSINESS_ID}".`,
    );
  }
  const emulated = emulatorHost !== undefined;
  if (!emulated && !args.includes('--confirm')) {
    deps.error(
      `This resets "${DEMO_BUSINESS_ID}" in the real project "${projectId}" ` +
        '(FIRESTORE_EMULATOR_HOST is not set). Re-run with -- --confirm.',
    );
    return 1;
  }

  const result = await seedDemo(deps.connect(projectId), deps.now());
  deps.log(
    `Seeded ${DEMO_BUSINESS_ID} in ${projectId}${emulated ? ' (emulator)' : ''}: ` +
      `${result.services} services, ${result.staff} barbers, ` +
      `${result.bookings} bookings, ${result.customers} customers.`,
  );
  return 0;
}
