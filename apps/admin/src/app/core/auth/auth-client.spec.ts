import { AUTH_NOT_CONFIGURED, signInErrorMessage } from './auth-client';
import {
  isFirebaseConfigured,
  type FirebaseWebConfig,
} from './firebase-config';
import { authError } from './testing/fake-auth-client';

describe('signInErrorMessage', () => {
  it.each(['auth/popup-closed-by-user', 'auth/cancelled-popup-request'])(
    'stays quiet when the user gives up (%s)',
    (code) => expect(signInErrorMessage(authError(code))).toBeNull(),
  );

  it('explains a blocked pop-up', () => {
    expect(signInErrorMessage(authError('auth/popup-blocked'))).toContain(
      'pop-up was blocked',
    );
  });

  it('explains a missing config', () => {
    expect(signInErrorMessage(authError(AUTH_NOT_CONFIGURED))).toContain(
      'not configured',
    );
  });

  it('falls back to a generic message without leaking details', () => {
    expect(signInErrorMessage(new Error('internal stack'))).toBe(
      'Sign-in failed. Please try again.',
    );
    expect(signInErrorMessage('weird')).toBe(
      'Sign-in failed. Please try again.',
    );
  });
});

describe('isFirebaseConfigured', () => {
  const empty: FirebaseWebConfig = {
    apiKey: '',
    authDomain: '',
    projectId: '',
    appId: '',
    authEmulatorHost: '',
  };

  it('needs api key, auth domain and project id for the real Firebase', () => {
    expect(isFirebaseConfigured(empty)).toBe(false);
    expect(
      isFirebaseConfigured({ ...empty, apiKey: 'k', projectId: 'p' }),
    ).toBe(false);
    expect(
      isFirebaseConfigured({
        ...empty,
        apiKey: 'k',
        authDomain: 'p.firebaseapp.com',
        projectId: 'p',
      }),
    ).toBe(true);
  });

  it('needs only a project id with the emulator', () => {
    expect(
      isFirebaseConfigured({ ...empty, authEmulatorHost: '127.0.0.1:9099' }),
    ).toBe(false);
    expect(
      isFirebaseConfigured({
        ...empty,
        projectId: 'p',
        authEmulatorHost: '127.0.0.1:9099',
      }),
    ).toBe(true);
  });
});
