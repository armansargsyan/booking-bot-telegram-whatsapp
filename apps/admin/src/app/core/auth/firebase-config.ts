import { InjectionToken } from '@angular/core';

/**
 * The Firebase web config the admin needs for Auth. Public by design, but
 * generated from env vars at build time (`scripts/write-firebase-config.mjs`)
 * rather than committed. Empty strings mean unset.
 */
export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  appId: string;
  /** `host:port` of the Auth emulator; empty for the real Firebase Auth. */
  authEmulatorHost: string;
}

export const FIREBASE_CONFIG = new InjectionToken<FirebaseWebConfig>(
  'FIREBASE_CONFIG',
);

/**
 * Whether sign-in can work: the real project needs an api key, auth domain
 * and project id; the emulator only a project id (any api key is accepted).
 */
export function isFirebaseConfigured(config: FirebaseWebConfig): boolean {
  if (!config.projectId) return false;
  return (
    config.authEmulatorHost !== '' || (!!config.apiKey && !!config.authDomain)
  );
}
