import { TestBed } from '@angular/core/testing';
import { AuthClient } from './auth-client';
import { AuthService } from './auth.service';
import { FakeAuthClient, OWNER, STRANGER } from './testing/fake-auth-client';

describe('AuthService', () => {
  let fake: FakeAuthClient;
  let auth: AuthService;

  beforeEach(() => {
    fake = new FakeAuthClient();
    TestBed.configureTestingModule({
      providers: [{ provide: AuthClient, useValue: fake }],
    });
    auth = TestBed.inject(AuthService);
  });

  it('is loading until the persisted session is restored', async () => {
    expect(auth.status()).toBe('loading');
    expect(auth.user()).toBeNull();

    const restored = auth.whenRestored();
    fake.restore(OWNER);

    await expect(restored).resolves.toEqual(OWNER);
    expect(auth.status()).toBe('signed-in');
    expect(auth.user()).toEqual(OWNER);
  });

  it('follows the client: sign-out and claim changes', () => {
    fake.restore(STRANGER);
    expect(auth.user()?.isOwner).toBe(false);

    fake.emit({ ...STRANGER, isOwner: true });
    expect(auth.user()?.isOwner).toBe(true);

    fake.emit(null);
    expect(auth.status()).toBe('signed-out');
  });

  it('signs in with Google and exposes the user right away', async () => {
    fake.restore(null);

    await auth.signInWithGoogle();

    expect(fake.calls.signIn).toBe(1);
    expect(auth.status()).toBe('signed-in');
    expect(auth.user()).toEqual(OWNER);
  });

  it('signs out', async () => {
    fake.restore(OWNER);

    await auth.signOut();

    expect(fake.calls.signOut).toBe(1);
    expect(auth.status()).toBe('signed-out');
    await expect(auth.idToken()).resolves.toBeNull();
  });

  it('force-refreshes the token to re-read the claims', async () => {
    fake.restore(OWNER);

    await auth.refreshClaims();

    expect(fake.calls.forceRefresh).toBe(1);
  });
});
