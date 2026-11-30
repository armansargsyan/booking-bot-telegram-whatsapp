# Booking bot for Telegram and WhatsApp

An AI booking bot for small businesses, with an Angular admin panel. Customers book, reschedule and cancel appointments in chat and get reminders before their visit. The demo business is **Fade & Co Barbershop** (fictional, Yerevan).

**Status:** in progress. The work is tracked as GitHub issues, in milestones M1–M4.

## Stack

- **Nx 24** monorepo (npm, integrated layout)
- **admin:** Angular 22 (standalone, signals, zoneless, esbuild), Tailwind v4, spartan/ui
- **api:** NestJS 11 (native ES modules): bot webhooks, booking engine, admin REST API
- **libs/shared:** types and DTOs shared by both apps
- **Tests:** Vitest everywhere
- **Planned:** Firebase Auth + Firestore, Telegram (grammY), WhatsApp Cloud API, OpenAI structured outputs, Cloud Run, Firebase Hosting, Cloud Scheduler

The architecture is in [docs/PLAN.md](docs/PLAN.md).

## Run locally

Requires Node 24.

```sh
npm ci
npm start                              # api on :3000, admin on :4200 (proxies /api)
npx nx run-many -t lint test build     # all checks
```

### Admin access

The admin signs in with Google (Firebase Auth); its web config comes from the `FIREBASE_*` web keys in `.env` at build time, and with `FIREBASE_AUTH_EMULATOR_HOST` set it signs in against the Auth emulator. The admin API (`/api/admin/*`) needs a Firebase ID token with the owner role. After signing in to the admin once (you'll see "No access"), make yourself the owner:

```sh
npx nx grant-owner api -- you@example.com            # Auth emulator (FIREBASE_AUTH_EMULATOR_HOST set)
npx nx grant-owner api -- you@example.com --confirm  # the real project
```

Then press "Check again" (or sign out and in again).

### Firebase

The emulators need Java 21+ (the scripts run a pinned Firebase CLI through `npx`; install it globally and run `firebase login` only to deploy). The project is set in `.firebaserc` (`booking-bot-demo-as`), with Firestore in `europe-west1`.

```sh
npm run emulators             # Auth :9099, Firestore :8080, emulator UI :4000; data kept in .emulator-data/
npm run emulators:reset       # start from an empty emulator next time
```

### Run the Telegram bot locally

With `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` in `.env` (from BotFather) and Java 21+ for the emulator:

```sh
npm run bot:dev     # Firestore emulator + demo seed + long polling; message the bot in Telegram, Ctrl-C to stop
```

Polling needs no public URL, so it only runs while no webhook is set (`npx nx telegram-webhook api -- info`). In production the bot uses the webhook instead: `npx nx telegram-webhook api -- set https://<api-host>` registers `https://<api-host>/api/telegram/webhook` with the secret.

### Demo data

```sh
npx nx seed-demo api              # reset the demo barbershop in the emulator
npx nx seed-demo api -- --confirm # the same in the real project (FIREBASE_PROJECT_ID)
```

It writes Fade & Co Barbershop (fictional): 4 services, 3 barbers with their hours and a day off, 2 fake customers and sample bookings around today (every status). It replaces everything under `businesses/fade-and-co` and nothing else, so running it again resets the demo. Without `FIRESTORE_EMULATOR_HOST` it refuses unless you pass `--confirm`; run it inside the emulator with `npx -y firebase-tools@14 emulators:exec --only firestore "npx nx seed-demo api"`, or with `npm run emulators` running and the emulator host set in `.env`.

To point the api at the emulators, uncomment `FIREBASE_AUTH_EMULATOR_HOST` and `FIRESTORE_EMULATOR_HOST` in `.env`, and keep `FIREBASE_PROJECT_ID=booking-bot-demo-as` (the emulators run in single-project mode with the project from `.firebaserc`). Firestore rules deny all client access: only the api reads and writes, through the Admin SDK. Deploy rule or index changes with `firebase deploy --only firestore`.
