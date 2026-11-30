import { TestBed } from '@angular/core/testing';
import type { FirebaseWebConfig } from './firebase-config';
import { FIREBASE_CONFIG } from './firebase-config';
import {
  emulatorOnlyInDevMode,
  FIREBASE_SDK,
  FirebaseAuthClient,
  type FirebaseSdk,
} from './firebase-auth-client';
import type { AuthUser } from './auth-client';

const REAL: FirebaseWebConfig = {
  apiKey: 'test-api-key',
  authDomain: 'demo.example.com',
  projectId: 'demo-project',
  appId: 'test-app-id',
  authEmulatorHost: '',
};

type Claims = Record<string, unknown>;

/** A tiny stand-in for the Firebase SDK: no network, records what it was asked. */
function fakeSdk() {
  const calls = {
    initializeApp: 0,
    connectAuthEmulator: [] as string[],
    options: {} as Record<string, unknown>,
  };
  let tokenListener: ((user: unknown) => void) | undefined;
  let claims: Claims | Error = {};
  const auth = {
    currentUser: null as { getIdToken: () => Promise<string> } | null,
    authStateReady: async () => undefined,
  };
  const sdk = {
    app: {
      initializeApp: (options: Record<string, unknown>) => {
        calls.initializeApp++;
        calls.options = options;
        return {};
      },
    },
    auth: {
      initializeAuth: () => auth,
      indexedDBLocalPersistence: {},
      browserLocalPersistence: {},
      browserPopupRedirectResolver: {},
      connectAuthEmulator: (_auth: unknown, url: string) => {
        calls.connectAuthEmulator.push(url);
      },
      onIdTokenChanged: (_auth: unknown, listener: (u: unknown) => void) => {
        tokenListener = listener;
        return () => (tokenListener = undefined);
      },
      getIdTokenResult: async () => {
        if (claims instanceof Error) throw claims;
        return { claims };
      },
    },
  } as unknown as FirebaseSdk;
  return {
    sdk,
    calls,
    auth,
    setClaims: (next: Claims | Error) => (claims = next),
    emit: (user: unknown) => tokenListener?.(user),
  };
}

const USER = { uid: 'u1', email: 'owner@example.com', displayName: 'Owner' };
const flush = () => new Promise((resolve) => setTimeout(resolve));

describe('FirebaseAuthClient', () => {
  function setup(
    config: FirebaseWebConfig = REAL,
    load?: () => Promise<FirebaseSdk>,
  ) {
    const fake = fakeSdk();
    TestBed.configureTestingModule({
      providers: [
        FirebaseAuthClient,
        { provide: FIREBASE_CONFIG, useValue: config },
        { provide: FIREBASE_SDK, useValue: load ?? (async () => fake.sdk) },
      ],
    });
    return { client: TestBed.inject(FirebaseAuthClient), fake };
  }

  async function userFrom(
    client: FirebaseAuthClient,
    emit: () => void,
  ): Promise<AuthUser | null | undefined> {
    let seen: AuthUser | null | undefined;
    client.onUserChanged((user) => (seen = user));
    await flush();
    emit();
    await flush();
    return seen;
  }

  it('maps the owner claims (role owner + businessId) to isOwner', async () => {
    const { client, fake } = setup();
    fake.setClaims({ role: 'owner', businessId: 'fade-and-co' });
    expect(await userFrom(client, () => fake.emit(USER))).toEqual({
      ...USER,
      isOwner: true,
    });
  });

  it('is not an owner without a businessId or with another role', async () => {
    for (const claims of [
      { role: 'owner' },
      { role: 'staff', businessId: 'x' },
    ]) {
      TestBed.resetTestingModule();
      const { client, fake } = setup();
      fake.setClaims(claims);
      expect((await userFrom(client, () => fake.emit(USER)))?.isOwner).toBe(
        false,
      );
    }
  });

  it('unreadable claims mean "unknown", not "no access"', async () => {
    const { client, fake } = setup();
    fake.setClaims(new Error('offline'));
    expect(await userFrom(client, () => fake.emit(USER))).toMatchObject({
      isOwner: false,
      claimsUnknown: true,
    });
  });

  it('reports signed out when Firebase does', async () => {
    const { client, fake } = setup();
    expect(await userFrom(client, () => fake.emit(null))).toBeNull();
  });

  it('without config: signed out, no SDK loaded, sign-in refused', async () => {
    const load = vi.fn();
    const { client } = setup({ ...REAL, apiKey: '' }, load);
    expect(client.configured).toBe(false);
    const seen: (AuthUser | null)[] = [];
    client.onUserChanged((user) => seen.push(user));
    expect(seen).toEqual([null]);
    await expect(client.signInWithGoogle()).rejects.toMatchObject({
      code: 'app/auth-not-configured',
    });
    expect(await client.getIdToken()).toBeNull();
    expect(load).not.toHaveBeenCalled();
  });

  it('connects to the Auth emulator when its host is set (dev mode)', async () => {
    const { client, fake } = setup({
      ...REAL,
      apiKey: '',
      authDomain: '',
      authEmulatorHost: '127.0.0.1:9099',
    });
    expect(client.configured).toBe(true);
    await client.getIdToken();
    expect(fake.calls.connectAuthEmulator).toEqual(['http://127.0.0.1:9099']);
    // signInWithPopup asserts an authDomain even with the emulator.
    expect(fake.calls.options).toMatchObject({
      authDomain: 'demo-project.firebaseapp.com',
      projectId: 'demo-project',
    });
  });

  it('a production build ignores the emulator host', () => {
    const config = { ...REAL, authEmulatorHost: '127.0.0.1:9099' };
    expect(emulatorOnlyInDevMode(config, false).authEmulatorHost).toBe('');
    expect(emulatorOnlyInDevMode(config, true)).toBe(config);
  });

  it('retries loading the SDK after a failed chunk load', async () => {
    const fake = fakeSdk();
    const load = vi
      .fn<() => Promise<FirebaseSdk>>()
      .mockRejectedValueOnce(new Error('ChunkLoadError'))
      .mockResolvedValue(fake.sdk);
    const { client } = setup(REAL, load);
    await expect(client.getIdToken()).rejects.toThrow('ChunkLoadError');
    expect(await client.getIdToken()).toBeNull(); // loaded now; no user
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('starts listening once a later load succeeds after a failed one', async () => {
    const fake = fakeSdk();
    const load = vi
      .fn<() => Promise<FirebaseSdk>>()
      .mockRejectedValueOnce(new Error('ChunkLoadError'))
      .mockResolvedValue(fake.sdk);
    const { client } = setup(REAL, load);
    const seen: (AuthUser | null)[] = [];
    client.onUserChanged((user) => seen.push(user));
    await flush();
    expect(seen).toEqual([null]); // shown as signed out meanwhile

    await client.getIdToken(); // e.g. the sign-in button loads the SDK
    fake.setClaims({ role: 'owner', businessId: 'fade-and-co' });
    fake.emit(USER);
    await flush();
    expect(seen.at(-1)).toEqual({ ...USER, isOwner: true });
  });

  it('returns the current user’s token', async () => {
    const { client, fake } = setup();
    fake.auth.currentUser = { getIdToken: async () => 'id-token' };
    expect(await client.getIdToken()).toBe('id-token');
  });
});
