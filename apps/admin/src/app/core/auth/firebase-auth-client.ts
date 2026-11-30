import { inject, Injectable } from '@angular/core';
import type { Auth, User } from 'firebase/auth';
import { AUTH_NOT_CONFIGURED, AuthClient, type AuthUser } from './auth-client';
import { FIREBASE_CONFIG, isFirebaseConfigured } from './firebase-config';

type AuthSdk = typeof import('firebase/auth');

/** Firebase Auth accepts any api key in the emulator, but needs one. */
const EMULATOR_API_KEY = 'emulator-api-key';

/**
 * `AuthClient` on the Firebase JS SDK. The only file that touches Firebase.
 * The SDK is loaded with a dynamic import, so it stays out of the initial
 * bundle and specs (which provide `FakeAuthClient`) never load it.
 */
@Injectable()
export class FirebaseAuthClient extends AuthClient {
  private readonly config = inject(FIREBASE_CONFIG);
  readonly configured = isFirebaseConfigured(this.config);
  private loaded?: Promise<{ auth: Auth; sdk: AuthSdk }>;

  onUserChanged(listener: (user: AuthUser | null) => void): () => void {
    if (!this.configured) {
      listener(null);
      return () => undefined;
    }
    let active = true;
    let latest = 0;
    let unsubscribe: (() => void) | undefined;
    this.load().then(
      ({ auth, sdk }) => {
        if (!active) return;
        unsubscribe = sdk.onIdTokenChanged(auth, (user) => {
          // Reading the claims is async: deliver only the newest change.
          const seq = ++latest;
          void this.toAuthUser(sdk, user).then((mapped) => {
            if (active && seq === latest) listener(mapped);
          });
        });
      },
      () => {
        if (active) listener(null);
      },
    );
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

  private load(): Promise<{ auth: Auth; sdk: AuthSdk }> {
    this.loaded ??= (async () => {
      const [{ initializeApp }, sdk] = await Promise.all([
        import('firebase/app'),
        import('firebase/auth'),
      ]);
      const { apiKey, authDomain, projectId, appId, authEmulatorHost } =
        this.config;
      const app = initializeApp({
        apiKey: apiKey || (authEmulatorHost ? EMULATOR_API_KEY : undefined),
        authDomain: authDomain || undefined,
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
      return { auth, sdk };
    })();
    return this.loaded;
  }

  private async toAuthUser(
    sdk: AuthSdk,
    user: User | null,
  ): Promise<AuthUser | null> {
    if (!user) return null;
    let isOwner = false;
    try {
      const { claims } = await sdk.getIdTokenResult(user);
      isOwner =
        claims['role'] === 'owner' && typeof claims['businessId'] === 'string';
    } catch {
      // Token unreadable (e.g. offline): treat as no access until a retry.
    }
    return {
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      isOwner,
    };
  }
}
