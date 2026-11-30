import { inject, Injectable, InjectionToken, isDevMode } from '@angular/core';
import type { Auth, User } from 'firebase/auth';
import { AUTH_NOT_CONFIGURED, AuthClient, type AuthUser } from './auth-client';
import {
  FIREBASE_CONFIG,
  type FirebaseWebConfig,
  isFirebaseConfigured,
} from './firebase-config';

type AuthSdk = typeof import('firebase/auth');
type AppSdk = typeof import('firebase/app');
type LoadedSdk = { auth: Auth; sdk: AuthSdk };

/** The Firebase SDK modules the client uses. */
export interface FirebaseSdk {
  app: Pick<AppSdk, 'initializeApp'>;
  auth: AuthSdk;
}

/**
 * Loads the SDK with dynamic imports (a lazy chunk, out of the initial
 * bundle). A token so specs can hand the client a fake SDK.
 */
export const FIREBASE_SDK = new InjectionToken<() => Promise<FirebaseSdk>>(
  'FIREBASE_SDK',
  {
    providedIn: 'root',
    factory: () => async () => {
      const [app, auth] = await Promise.all([
        import('firebase/app'),
        import('firebase/auth'),
      ]);
      return { app, auth };
    },
  },
);

/** Firebase Auth accepts any api key in the emulator, but needs one. */
const EMULATOR_API_KEY = 'emulator-api-key';

/**
 * `AuthClient` on the Firebase JS SDK. The only file that touches Firebase.
 * The SDK is loaded with a dynamic import, so it stays out of the initial
 * bundle and specs (which provide `FakeAuthClient`) never load it.
 */
@Injectable()
export class FirebaseAuthClient extends AuthClient {
  private readonly loadSdk = inject(FIREBASE_SDK);
  private readonly config = emulatorOnlyInDevMode(inject(FIREBASE_CONFIG));
  readonly configured = isFirebaseConfigured(this.config);
  private loaded?: Promise<LoadedSdk>;
  /** Listeners whose SDK load failed, attached on the next successful load. */
  private onNextLoad: ((loaded: LoadedSdk) => void)[] = [];

  onUserChanged(listener: (user: AuthUser | null) => void): () => void {
    if (!this.configured) {
      listener(null);
      return () => undefined;
    }
    let active = true;
    let latest = 0;
    let unsubscribe: (() => void) | undefined;
    const attach = ({ auth, sdk }: LoadedSdk) => {
      if (!active) return;
      unsubscribe = sdk.onIdTokenChanged(auth, (user) => {
        // Reading the claims is async: deliver only the newest change.
        const seq = ++latest;
        void this.toAuthUser(sdk, user).then((mapped) => {
          if (active && seq === latest) listener(mapped);
        });
      });
    };
    this.load().then(attach, () => {
      if (!active) return;
      listener(null);
      // Listen as soon as a later load (e.g. the sign-in button) succeeds.
      this.onNextLoad.push(attach);
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }

  async signInWithGoogle(): Promise<AuthUser> {
    if (!this.configured) {
      throw Object.assign(new Error('Firebase web config is missing'), {
        code: AUTH_NOT_CONFIGURED,
      });
    }
    const { auth, sdk } = await this.load();
    const provider = new sdk.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const { user } = await sdk.signInWithPopup(auth, provider);
    return (await this.toAuthUser(sdk, user)) as AuthUser;
  }

  async signOut(): Promise<void> {
    if (!this.configured) return;
    const { auth, sdk } = await this.load();
    await sdk.signOut(auth);
  }

  async getIdToken(forceRefresh = false): Promise<string | null> {
    if (!this.configured) return null;
    const { auth } = await this.load();
    await auth.authStateReady();
    return auth.currentUser ? auth.currentUser.getIdToken(forceRefresh) : null;
  }

  private load(): Promise<LoadedSdk> {
    this.loaded ??= (async () => {
      const {
        app: { initializeApp },
        auth: sdk,
      } = await this.loadSdk();
      const { apiKey, authDomain, projectId, appId, authEmulatorHost } =
        this.config;
      const app = initializeApp({
        apiKey: apiKey || (authEmulatorHost ? EMULATOR_API_KEY : undefined),
        // Popups need an authDomain even against the emulator (which serves
        // the handler itself); the project's default domain does.
        authDomain:
          authDomain ||
          (authEmulatorHost ? `${projectId}.firebaseapp.com` : undefined),
        projectId,
        appId: appId || undefined,
      });
      const auth = sdk.initializeAuth(app, {
        persistence: [
          sdk.indexedDBLocalPersistence,
          sdk.browserLocalPersistence,
        ],
        popupRedirectResolver: sdk.browserPopupRedirectResolver,
      });
      if (authEmulatorHost) {
        sdk.connectAuthEmulator(auth, `http://${authEmulatorHost}`, {
          disableWarnings: true,
        });
      }
      const loaded = { auth, sdk };
      for (const attach of this.onNextLoad.splice(0)) attach(loaded);
      return loaded;
    })().catch((error: unknown) => {
      // A failed chunk load (network blip) must not stick until a reload.
      this.loaded = undefined;
      throw error;
    });
    return this.loaded;
  }

  private async toAuthUser(
    sdk: AuthSdk,
    user: User | null,
  ): Promise<AuthUser | null> {
    if (!user) return null;
    const base = {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
    };
    try {
      const { claims } = await sdk.getIdTokenResult(user);
      return {
        ...base,
        isOwner:
          claims['role'] === 'owner' &&
          typeof claims['businessId'] === 'string',
      };
    } catch {
      // Token unreadable (e.g. offline): access unknown, not denied.
      return { ...base, isOwner: false, claimsUnknown: true };
    }
  }
}

/**
 * A production build never talks to the Auth emulator, even if
 * FIREBASE_AUTH_EMULATOR_HOST was left in `.env` when it was built: the host
 * is dropped (and without real keys sign-in reports "not configured").
 */
export function emulatorOnlyInDevMode(
  config: FirebaseWebConfig,
  devMode = isDevMode(),
): FirebaseWebConfig {
  return devMode ? config : { ...config, authEmulatorHost: '' };
}
