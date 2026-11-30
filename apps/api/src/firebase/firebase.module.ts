import {
  Global,
  Inject,
  Module,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { deleteApp, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { AppConfigService } from '../config/app-config.service';
import { FIREBASE_APP, FIREBASE_AUTH, FIRESTORE } from './firebase.tokens';

/**
 * Firebase Admin SDK. Credentials come from Application Default Credentials
 * (Cloud Run's service account, or GOOGLE_APPLICATION_CREDENTIALS locally);
 * the SDK talks to the emulators when FIRESTORE_EMULATOR_HOST /
 * FIREBASE_AUTH_EMULATOR_HOST are set. Repositories inject `FIRESTORE`, and
 * tests replace them (or it) with fakes.
 */
@Global()
@Module({
  providers: [
    {
      provide: FIREBASE_APP,
      inject: [AppConfigService],
      // A named app, so building the module twice (e2e tests) doesn't clash
      // with an existing default app.
      useFactory: (config: AppConfigService): App =>
        initializeApp(
          { projectId: config.firebase.projectId },
          `api-${Date.now()}-${Math.random().toString(36).slice(2)}`,
        ),
    },
    {
      provide: FIRESTORE,
      inject: [FIREBASE_APP],
      useFactory: (app: App) => getFirestore(app),
    },
    {
      provide: FIREBASE_AUTH,
      inject: [FIREBASE_APP],
      useFactory: (app: App) => getAuth(app),
    },
  ],
  exports: [FIRESTORE, FIREBASE_AUTH],
})
export class FirebaseModule implements OnApplicationShutdown {
  constructor(@Inject(FIREBASE_APP) private readonly app: App) {}

  /** Closes Firestore connections (with `app.enableShutdownHooks()`). */
  async onApplicationShutdown(): Promise<void> {
    await deleteApp(this.app);
  }
}
