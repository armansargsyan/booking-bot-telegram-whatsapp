import { z } from 'zod';
import { envSchema } from '../config/env.schema';

/** What the job needs from Firebase (mockable). */
export interface OwnerClaimsTarget {
  getUserByEmail(
    email: string,
  ): Promise<{ uid: string; customClaims?: Record<string, unknown> }>;
  setCustomUserClaims(
    uid: string,
    claims: Record<string, unknown>,
  ): Promise<void>;
  /** Whether `businesses/{id}` exists in Firestore. */
  businessExists(businessId: string): Promise<boolean>;
}

export interface GrantOwnerDeps {
  connect: (projectId: string) => OwnerClaimsTarget;
  log: (message: string) => void;
  error: (message: string) => void;
}

export const USAGE = 'Usage: npx nx grant-owner api -- <email> [--confirm]';

const envForJob = envSchema.pick({
  FIREBASE_PROJECT_ID: true,
  FIREBASE_AUTH_EMULATOR_HOST: true,
  BUSINESS_ID: true,
});
const email = z.email();

/**
 * Makes a Firebase user the owner of BUSINESS_ID: custom claims
 * `{ role: 'owner', businessId }`, set server-side (the only way roles are
 * ever granted). The Auth emulator by default; a real project only with
 * `--confirm`, which is also needed to move an owner to another business.
 * Returns the exit code.
 */
export async function runGrantOwner(
  args: string[],
  env: Record<string, string | undefined>,
  deps: GrantOwnerDeps,
): Promise<number> {
  const confirm = args.includes('--confirm');
  const rest = args.filter((a) => a !== '--confirm');
  if (rest.length !== 1 || !email.safeParse(rest[0]).success) {
    deps.error(USAGE);
    return 1;
  }
  const parsed = envForJob.safeParse(
    Object.fromEntries(Object.entries(env).filter(([, v]) => v !== '')),
  );
  if (!parsed.success) {
    deps.error(
      `${USAGE}\nInvalid environment: ${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}`,
    );
    return 1;
  }
  const { FIREBASE_PROJECT_ID: projectId, BUSINESS_ID: businessId } =
    parsed.data;
  const emulated = parsed.data.FIREBASE_AUTH_EMULATOR_HOST !== undefined;
  if (!emulated && !confirm) {
    deps.error(
      `This changes a user in the real project "${projectId}" (FIREBASE_AUTH_EMULATOR_HOST is not set). Re-run with --confirm.`,
    );
    return 1;
  }

  const target = deps.connect(projectId);
  if (!(await target.businessExists(businessId))) {
    deps.error(
      `Business "${businessId}" doesn't exist in ${projectId}. Seed it first (npx nx seed-demo api).`,
    );
    return 1;
  }
  let user;
  try {
    user = await target.getUserByEmail(rest[0]);
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== 'auth/user-not-found') {
      throw error; // credentials, project, network: not "no such user".
    }
    deps.error(
      'No user with that email. They must sign in to the admin once first.',
    );
    return 1;
  }
  const previous = user.customClaims?.['businessId'];
  if (typeof previous === 'string' && previous !== businessId) {
    if (!confirm) {
      deps.error(
        `That user is already the owner of "${previous}". Re-run with --confirm to make them the owner of "${businessId}" instead.`,
      );
      return 1;
    }
    deps.log(`Replacing their ownership of "${previous}".`);
  }
  await target.setCustomUserClaims(user.uid, {
    ...(user.customClaims ?? {}),
    role: 'owner',
    businessId,
  });
  deps.log(
    `${rest[0]} is now an owner of ${businessId}${emulated ? ' (emulator)' : ''}. ` +
      'They need to sign out and in again for the new role to apply.',
  );
  return 0;
}
