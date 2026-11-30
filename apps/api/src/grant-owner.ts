// Entry of dist/apps/api/grant-owner.js: `npx nx grant-owner api -- <email>`
// (see admin/grant-owner-job.ts).
import { type App, deleteApp, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { runGrantOwner } from './admin/grant-owner-job';
import { paths } from './firebase/firestore-paths';

let app: App | undefined;
try {
  process.exitCode = await runGrantOwner(process.argv.slice(2), process.env, {
    connect: (projectId) => {
      app = initializeApp({ projectId });
      const auth = getAuth(app);
      const db = getFirestore(app);
      return {
        getUserByEmail: (email) => auth.getUserByEmail(email),
        setCustomUserClaims: (uid, claims) =>
          auth.setCustomUserClaims(uid, claims),
        businessExists: async (id) =>
          (await db.doc(paths.business(id)).get()).exists,
      };
    },
    log: (message) => console.log(message),
    error: (message) => console.error(message),
  });
} catch (error) {
  console.error(
    `grant-owner failed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
} finally {
  if (app) await deleteApp(app);
}
