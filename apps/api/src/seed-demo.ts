// Entry of dist/apps/api/seed-demo.js (built with the api): resets the demo
// barbershop. Locally: `npx nx seed-demo api` (see demo/seed-job.ts).
import { type App, deleteApp, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { runSeedJob } from './demo/seed-job';

let app: App | undefined;
try {
  process.exitCode = await runSeedJob(process.argv.slice(2), process.env, {
    connect: (projectId) => {
      app = initializeApp({ projectId });
      return getFirestore(app);
    },
    log: (message) => console.log(message),
    error: (message) => console.error(message),
    now: () => new Date(),
  });
} catch (error) {
  // E.g. "written during the reset", or missing credentials: one clear line.
  console.error(
    `Seeding failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
} finally {
  // Close gRPC handles so the process ends now.
  if (app) await deleteApp(app);
}
