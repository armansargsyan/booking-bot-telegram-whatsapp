import {
  computed,
  DestroyRef,
  inject,
  Injectable,
  signal,
} from '@angular/core';
import { AuthClient, type AuthUser } from './auth-client';

export type AuthStatus = 'loading' | 'signed-in' | 'signed-out';

/** The auth state as signals, on top of the injectable `AuthClient`. */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly client = inject(AuthClient);

  /** undefined until the persisted session is restored. */
  private readonly state = signal<AuthUser | null | undefined>(undefined);
  readonly user = computed(() => this.state() ?? null);
  readonly status = computed<AuthStatus>(() => {
    const user = this.state();
    if (user === undefined) return 'loading';
    return user ? 'signed-in' : 'signed-out';
  });
  readonly configured = this.client.configured;

  private markRestored!: () => void;
  private readonly restored = new Promise<void>((resolve) => {
    this.markRestored = resolve;
  });

  constructor() {
    const unsubscribe = this.client.onUserChanged((user) => {
      this.state.set(user);
      this.markRestored();
    });
    inject(DestroyRef).onDestroy(unsubscribe);
  }

  /** Resolves once the persisted session is known (for guards). */
  async whenRestored(): Promise<AuthUser | null> {
    await this.restored;
    return this.user();
  }

  async signInWithGoogle(): Promise<AuthUser> {
    const user = await this.client.signInWithGoogle();
    // Don't wait for the listener: the guard right after needs the user.
    this.state.set(user);
    this.markRestored();
    return user;
  }

  /** Clears the local session even if Firebase's sign-out call fails. */
  async signOut(): Promise<void> {
    try {
      await this.client.signOut();
    } finally {
      this.state.set(null);
    }
  }

  idToken(): Promise<string | null> {
    return this.client.getIdToken();
  }

  /** Re-reads the claims (e.g. right after the owner role was granted). */
  async refreshClaims(): Promise<void> {
    await this.client.getIdToken(true);
  }
}
