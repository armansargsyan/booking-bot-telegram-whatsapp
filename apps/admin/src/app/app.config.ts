import {
  ApplicationConfig,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { OVERLAY_DEFAULT_CONFIG } from '@angular/cdk/overlay';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { firebaseConfig } from '../environments/firebase-config.generated';
import { appRoutes } from './app.routes';
import { AuthClient } from './core/auth/auth-client';
import { authInterceptor } from './core/auth/auth.interceptor';
import { FirebaseAuthClient } from './core/auth/firebase-auth-client';
import { FIREBASE_CONFIG } from './core/auth/firebase-config';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(appRoutes, withComponentInputBinding()),
    provideHttpClient(withInterceptors([authInterceptor])),
    // Generated from env vars at build time (`npx nx firebase-config admin`).
    { provide: FIREBASE_CONFIG, useValue: firebaseConfig },
    { provide: AuthClient, useClass: FirebaseAuthClient },
    // What `provideSpartanHlm()` provides (overlays stay out of the popover top
    // layer), imported from the cdk directly: the `@spartan-ng/helm/utils`
    // barrel would pull `cn` and brain core into the initial bundle.
    { provide: OVERLAY_DEFAULT_CONFIG, useValue: { usePopover: false } },
  ],
};
