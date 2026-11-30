import { Injectable } from '@angular/core';
import { AuthClient, type AuthUser } from '../auth-client';

export const OWNER: AuthUser = {
  uid: 'owner-1',
  email: 'owner@example.com',
  displayName: 'Demo Owner',
  isOwner: true,
};

export const STRANGER: AuthUser = {
  uid: 'user-2',
  email: 'someone@example.com',
  displayName: 'Someone',
  isOwner: false,
};

/**
 * In-memory `AuthClient` for specs: no Firebase SDK, no network. Starts
 * "restoring" (no user known yet) until `restore()`; `nextSignIn` decides
 * what the next Google sign-in resolves or rejects with.
 */
@Injectable()
export class FakeAuthClient extends AuthClient {
  configured = true;
  user: AuthUser | null = null;
  token = 'fake-id-token';
  nextSignIn: AuthUser | Error = OWNER;
  readonly calls = { signIn: 0, signOut: 0, forceRefresh: 0 };
  private restored = false;
  private listener?: (user: AuthUser | null) => void;

  /**
   * Ends the session restore with `user` (signed out by default). Works
   * before or after the app subscribes.
   */
  restore(user: AuthUser | null = null): void {
    this.restored = true;
    this.emit(user);
  }

  /** Simulates Firebase reporting a new user / new claims. */
  emit(user: AuthUser | null): void {
    this.user = user;
    this.listener?.(user);
  }

  onUserChanged(listener: (user: AuthUser | null) => void): () => void {
    this.listener = listener;
    if (this.restored) listener(this.user);
    return () => (this.listener = undefined);
  }

  async signInWithGoogle(): Promise<AuthUser> {
    this.calls.signIn++;
    if (this.nextSignIn instanceof Error) throw this.nextSignIn;
    this.user = this.nextSignIn;
    return this.nextSignIn;
  }

  async signOut(): Promise<void> {
    this.calls.signOut++;
    this.user = null;
  }

  async getIdToken(forceRefresh = false): Promise<string | null> {
    if (forceRefresh) this.calls.forceRefresh++;
    return this.user ? this.token : null;
  }
}

/** An error shaped like Firebase's (`code: 'auth/…'`). */
export function authError(code: string): Error {
  return Object.assign(new Error(code), { code });
}
