/** The signed-in Google user, as the admin app sees it. */
export interface AuthUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  /**
   * The ID token carries the owner claims (`role: 'owner'` + `businessId`).
   * A hint for the UI only: the api checks the claims on every request.
   */
  isOwner: boolean;
  /** The claims couldn't be read (e.g. offline): access is unknown, not denied. */
  claimsUnknown?: boolean;
}

/** Thrown by `signInWithGoogle` when the Firebase web config is missing. */
export const AUTH_NOT_CONFIGURED = 'app/auth-not-configured';

/**
 * The identity provider behind an injectable token, so the app never touches
 * the Firebase SDK directly and specs swap in `FakeAuthClient` (no SDK, no
 * network). `FirebaseAuthClient` is the real one.
 */
export abstract class AuthClient {
  /** False when the Firebase web config is missing (sign-in can't work). */
  abstract readonly configured: boolean;

  /**
   * Calls `listener` with the current user (or null) once the persisted
   * session is restored, then on every sign-in, sign-out and token refresh.
   * Returns an unsubscribe function.
   */
  abstract onUserChanged(listener: (user: AuthUser | null) => void): () => void;

  /** Google sign-in in a popup. Rejects with an error carrying a `code`. */
  abstract signInWithGoogle(): Promise<AuthUser>;

  abstract signOut(): Promise<void>;

  /**
   * The current user's ID token (refreshed when expired), or null when
   * signed out. `forceRefresh` fetches fresh claims, e.g. after the owner
   * role was granted.
   */
  abstract getIdToken(forceRefresh?: boolean): Promise<string | null>;
}

/** A user-facing message for a failed sign-in; null when the user gave up. */
export function signInErrorMessage(error: unknown): string | null {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String(error.code)
      : '';
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
    case 'auth/user-cancelled':
      return null;
    case 'auth/popup-blocked':
      return 'The sign-in pop-up was blocked. Allow pop-ups for this site and try again.';
    case 'auth/network-request-failed':
      return 'Network error. Check your connection and try again.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized for sign-in in the Firebase project.';
    case AUTH_NOT_CONFIGURED:
      return 'Sign-in is not configured for this build.';
    default:
      return 'Sign-in failed. Please try again.';
  }
}
