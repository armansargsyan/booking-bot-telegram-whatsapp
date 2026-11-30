import { describe, expect, it, vi } from 'vitest';
import { runGrantOwner } from './grant-owner-job';

function deps(
  user: { uid: string; customClaims?: Record<string, unknown> } | null = {
    uid: 'u1',
  },
  {
    exists = true,
    lookupError,
  }: { exists?: boolean; lookupError?: Error } = {},
) {
  const target = {
    getUserByEmail: vi.fn(async () => {
      if (lookupError) throw lookupError;
      if (!user)
        throw Object.assign(new Error('no user'), {
          code: 'auth/user-not-found',
        });
      return user;
    }),
    setCustomUserClaims: vi.fn(async () => undefined),
    businessExists: vi.fn(async () => exists),
  };
  return { target, connect: vi.fn(() => target), log: vi.fn(), error: vi.fn() };
}
const emu = {
  FIREBASE_PROJECT_ID: 'demo-x',
  FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
};

describe('runGrantOwner', () => {
  it('sets role and business claims, keeping other claims', async () => {
    const d = deps({ uid: 'u1', customClaims: { beta: true } });
    expect(await runGrantOwner(['owner@example.com'], emu, d)).toBe(0);
    expect(d.target.setCustomUserClaims).toHaveBeenCalledWith('u1', {
      beta: true,
      role: 'owner',
      businessId: 'fade-and-co',
    });
  });

  it('uses BUSINESS_ID', async () => {
    const d = deps();
    await runGrantOwner(
      ['owner@example.com'],
      { ...emu, BUSINESS_ID: 'other-shop' },
      d,
    );
    expect(d.target.setCustomUserClaims).toHaveBeenCalledWith('u1', {
      role: 'owner',
      businessId: 'other-shop',
    });
  });

  it('needs exactly one valid email', async () => {
    for (const args of [[], ['not-an-email'], ['a@b.co', 'c@d.co']]) {
      const d = deps();
      expect(await runGrantOwner(args, emu, d)).toBe(1);
      expect(d.connect).not.toHaveBeenCalled();
    }
  });

  it('refuses a real project without --confirm', async () => {
    const d = deps();
    expect(
      await runGrantOwner(
        ['owner@example.com'],
        { FIREBASE_PROJECT_ID: 'booking-bot-demo-as' },
        d,
      ),
    ).toBe(1);
    expect(d.connect).not.toHaveBeenCalled();
    const ok = deps();
    expect(
      await runGrantOwner(
        ['owner@example.com', '--confirm'],
        { FIREBASE_PROJECT_ID: 'booking-bot-demo-as' },
        ok,
      ),
    ).toBe(0);
  });

  it('refuses a business that does not exist', async () => {
    const d = deps({ uid: 'u1' }, { exists: false });
    expect(await runGrantOwner(['owner@example.com'], emu, d)).toBe(1);
    expect(d.error.mock.calls[0][0]).toContain("doesn't exist");
    expect(d.target.setCustomUserClaims).not.toHaveBeenCalled();
  });

  it('moving an owner to another business needs --confirm', async () => {
    const owner = {
      uid: 'u1',
      customClaims: { role: 'owner', businessId: 'other-shop' },
    };
    const refused = deps(owner);
    expect(await runGrantOwner(['owner@example.com'], emu, refused)).toBe(1);
    expect(refused.target.setCustomUserClaims).not.toHaveBeenCalled();
    const moved = deps(owner);
    expect(
      await runGrantOwner(['owner@example.com', '--confirm'], emu, moved),
    ).toBe(0);
    expect(moved.log.mock.calls[0][0]).toContain(
      'Replacing their ownership of "other-shop"',
    );
  });

  it('other lookup failures are not reported as "no such user"', async () => {
    const d = deps(
      { uid: 'u1' },
      { lookupError: new Error('Could not load the default credentials') },
    );
    await expect(runGrantOwner(['owner@example.com'], emu, d)).rejects.toThrow(
      'default credentials',
    );
  });

  it('an unknown email is a clear error', async () => {
    const d = deps(null);
    expect(await runGrantOwner(['owner@example.com'], emu, d)).toBe(1);
    expect(d.error.mock.calls[0][0]).toContain('No user with that email');
    expect(d.target.setCustomUserClaims).not.toHaveBeenCalled();
  });
});
