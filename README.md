# Booking bot for Telegram and WhatsApp

An appointment booking bot for small businesses, with an Angular admin panel. Customers book, reschedule and cancel in a chat, with buttons or free text ("can I get a haircut tomorrow after 6?"), and get a reminder 2 hours before their visit (on WhatsApp, outside Meta's 24-hour window, only with an approved message template). The owner manages bookings, services, staff, working hours and days off, and sees stats, in the admin panel.

The demo business is **Fade & Co Barbershop**, a **fictional** barbershop in Yerevan: its address, phone, barbers and customers are made up.

**Status:** the app is built (Telegram and WhatsApp adapters, AI free text, reminders, the admin panel, deploy config). The demo is not deployed yet; the runbook is [docs/DEPLOY.md](docs/DEPLOY.md).

<!--
  TODO(Arman): a GIF of a booking in Telegram goes here, recorded from the
  deployed bot (see #21), saved as docs/media/telegram-booking.gif:
  <p align="center"><img src="docs/media/telegram-booking.gif" width="320" alt="Booking a haircut in Telegram"></p>
-->

## Try the bot

<a href="https://t.me/FadeAndCoBot"><img src="docs/media/try-the-bot-qr.png" width="160" align="right" alt="QR code for t.me/FadeAndCoBot"></a>

Telegram: **[t.me/FadeAndCoBot](https://t.me/FadeAndCoBot)** (or scan the code). The bot answers once the demo is deployed. Press **Book an appointment**, or type something like "haircut with Aram on Friday after 5" (free text needs the OpenAI key configured; otherwise the bot uses buttons only).

The admin panel is for the business owner only (Google sign-in plus an owner role), so it isn't public; the screenshots below are from the real app running against the Firebase emulators. Besides the seeded demo (below), they show about 500 extra generated bookings for fictional "(demo)" customers over the last 30 days and the coming week, written to the emulator only for the screenshots, so the calendar and stats look like a busy month.

Privacy policy of the demo: [booking-bot-demo-as.web.app/privacy.html](https://booking-bot-demo-as.web.app/privacy.html).

## Screenshots

| Bookings calendar (week)                                                  | Bookings calendar (dark)                                                             |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| ![Bookings calendar, week view](docs/media/admin-calendar-week-light.png) | ![Bookings calendar, week view, dark theme](docs/media/admin-calendar-week-dark.png) |
| **Services**                                                              | **Stats (dark)**                                                                     |
| ![Services list](docs/media/admin-services-light.png)                     | ![Stats page, dark theme](docs/media/admin-stats-dark.png)                           |

<details>
<summary>Full stats page and the phone layout</summary>

<img src="docs/media/admin-stats-light.png" width="640" alt="Stats page: totals, bookings per day, busiest hours, visits by barber"> <img src="docs/media/admin-stats-phone-dark.png" width="240" alt="Stats page on a phone, dark theme">

</details>

## Architecture

```mermaid
flowchart LR
  TG["Telegram"]
  WA["WhatsApp Cloud API"]
  SCH["Cloud Scheduler"]
  ADM["Admin panel<br/>(Angular, Firebase Hosting)"]
  TA["TelegramAdapter"]
  WAA["WhatsAppAdapter"]
  RM["Reminders"]
  AC["Admin REST API"]
  CE["ConversationEngine<br/>(state machine)"]
  IE["IntentExtractor"]
  AV["AvailabilityService"]
  BS["BookingService<br/>(transactions, slot locks)"]
  OAI["OpenAI<br/>(structured outputs)"]
  FS[("Firestore")]

  TG -- "webhook + secret header" --> TA
  WA -- "webhook + HMAC signature" --> WAA
  SCH -- "OIDC token" --> RM
  ADM -- "Firebase ID token + owner claims" --> AC
  TA --> CE
  WAA --> CE
  CE -- "free text" --> IE --> OAI
  CE --> AV
  CE --> BS
  RM -- "claim" --> BS
  RM -. "send via the customer's channel" .-> TA
  RM -.-> WAA
  AC --> AV
  AC --> BS
  AV --> FS
  BS --> FS
  classDef api stroke-width:2px
  class TA,WAA,RM,AC,CE,IE,AV,BS api
```

Repository reads and writes (conversations, customers, webhook dedupe) are left out of the diagram. The boxes with a thick border are the NestJS api, deployed as one Cloud Run service; the admin is a static build on Firebase Hosting, which forwards `/api/**` to it.

- **One engine, many channels.** The booking engine never imports a channel SDK. Telegram and WhatsApp are adapters behind one [`MessagingAdapter`](apps/api/src/conversation/messaging.ts) interface: they turn updates into normalized inbound messages and render channel-neutral replies (text + options) as inline keyboards, reply buttons or lists.
- **The AI only reads intent.** Free text becomes a structured booking intent; the engine checks it against real availability and shows buttons. The model never writes a booking.
- **The admin talks only to the REST API**, never to Firestore. Firestore rules deny all client access; only the api (Admin SDK) reads and writes.

The full design (data model, availability algorithm, state machine, reminders, webhook security, deployment) is in [docs/PLAN.md](docs/PLAN.md).

## Interesting parts

**No double booking.** [`BookingService`](apps/api/src/availability/booking.service.ts) is the only writer of bookings. A booking holds one [slot lock](apps/api/src/availability/slot-locks.ts) document per slot-grid cell it covers (`slotStepMin`, 15 minutes in the demo), at the id `{staffId}_{epochMinute}`, so two overlapping bookings always share a cell. Every booking and reschedule runs in a Firestore transaction that re-reads those locks, the barber's bookings that day and the days off, and re-checks that the barber is still active and offers the service. Racing transactions read the same lock document, so Firestore commits only one: an emulator spec races five bookings for one slot and expects exactly one winner ([booking.service.firestore.spec.ts](apps/api/src/availability/booking.service.firestore.spec.ts)). The one known gap (a working-hours edit racing a booking) is documented in [PLAN.md](docs/PLAN.md#availability-algorithm).

**Time zones.** Instants are stored in UTC; all calendar math (days, working hours, slots, "tomorrow") happens in Asia/Yerevan with Luxon, never in the server's zone. Wall times become instants by setting the local hour and minute, so the slot grid also stays right on DST days (the specs check Europe/Berlin across a change). Specs cover the Yerevan day boundary, e.g. a reminder sent at 23:30 says "tomorrow" for a 01:00 visit even though both are the same UTC day ([slots.spec.ts](apps/api/src/availability/slots.spec.ts), [reminders.service.spec.ts](apps/api/src/reminders/reminders.service.spec.ts)). The admin shows Yerevan time whatever the browser's zone. "Now" comes from an injected `Clock`, so tests use a fixed one.

**AI with a fallback.** With `OPENAI_API_KEY` set, a free-text message is sanitised, cut to 500 characters and sent to OpenAI with a strict JSON schema ([`intent.ts`](apps/api/src/ai/intent.ts)); the customer's text is framed as untrusted data. The output is validated with zod, and [`FreeTextPlanner`](apps/api/src/conversation/free-text.ts) matches it against active services, barbers and free slots, then moves to a normal menu step. Booking still needs a slot button and the ✅ Confirm step. A timeout (8 s), an error or unusable output falls back to "please use the buttons", and a per-customer daily limit (Firestore, shared by all instances) caps model calls. Without a key the bot works with buttons only. 15 eval messages (English, Russian, Armenian in Latin letters, typos, a prompt injection) run in CI from recorded answers, and live against the real model with `npx nx eval-intents api`.

**Webhook security.** The machine endpoints reject unverified requests before their body is parsed: the checks are Express middleware registered ahead of the JSON parser ([`configure-app.ts`](apps/api/src/app/configure-app.ts)).

- Telegram: `X-Telegram-Bot-Api-Secret-Token` must equal `TELEGRAM_WEBHOOK_SECRET` (constant-time compare).
- WhatsApp: `X-Hub-Signature-256`, an HMAC-SHA256 of the **raw** body with the app secret, checked in constant time before the JSON is parsed ([`signature.ts`](apps/api/src/whatsapp/signature.ts)).
- Reminders: only Cloud Scheduler, by its OIDC token (signature, audience, issuer, service-account email).

Every other route (except the health check) needs a Firebase ID token (checked for revocation by a global guard); admin routes also need `role: 'owner'` and `businessId` custom claims, set only by a server-side script, and all their data is scoped to the claim's business.

**Idempotency.** Telegram and WhatsApp retry deliveries, so each update or message id is claimed once in Firestore (`processedUpdates`, with a TTL) before it is handled. Reminders are claimed in a transaction (`reminderSentAt`) before sending, so overlapping or retried scheduler runs don't send the same reminder twice; a failed send releases the claim. A double tap on "Confirm" books once: conversation saves are compare-and-set.

## Tech stack

Nx 24 monorepo (npm) · **api:** NestJS 11 (native ES modules), Firestore via the Firebase Admin SDK, grammY, WhatsApp Cloud API over `fetch`, OpenAI Responses API, Luxon, zod · **admin:** Angular 22 (standalone, signals, zoneless), Tailwind v4, spartan/ui, Firebase Auth (Google) · **tests:** Vitest everywhere, Firestore emulator specs · **infra:** Cloud Run, Firebase Hosting, Cloud Scheduler, Secret Manager, GitHub Actions with Workload Identity Federation.

## Project structure

```
apps/api/          NestJS: booking engine, Telegram/WhatsApp adapters, AI, reminders, admin REST API
apps/admin/        Angular admin panel (talks only to /api)
libs/shared/       types, DTOs and zod schemas used by both apps (framework-free)
libs/ui/           spartan/ui helm components
docs/PLAN.md       architecture plan
docs/DEPLOY.md     production deploy runbook
firestore.rules    deny-all: only the api (Admin SDK) touches data
```

Module boundaries are enforced with ESLint tags: the admin and the api can import `libs/shared`, never each other.

## Running locally

### Prerequisites

- **Node 24+** (`engines` in `package.json`) and npm
- **Java 21+** for the Firebase emulators
- The Firebase CLI is run through `npx` (pinned `firebase-tools@14`); install it globally only to deploy.

```sh
npm ci
cp .env.example .env
```

### Environment variables

[`.env.example`](.env.example) lists every variable with comments; the api validates them at startup (`apps/api/src/config/env.schema.ts`) and refuses to boot on invalid values. For local work:

| What                        | Variables                                                                                                                                                                         |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Always (api)                | `FIREBASE_PROJECT_ID`                                                                                                                                                             |
| Emulators                   | `FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099`, `FIRESTORE_EMULATOR_HOST=127.0.0.1:8080`                                                                                            |
| Admin sign-in (real)        | `FIREBASE_WEB_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_APP_ID` (with the Auth emulator, only the project id is needed)                                                         |
| Telegram (optional locally) | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET` (both or neither; required in production)                                                                                         |
| WhatsApp (optional)         | `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET` (all or none); `WHATSAPP_REMINDER_TEMPLATE` for reminders outside the 24-hour window |
| Free text (optional)        | `OPENAI_API_KEY`, `OPENAI_MODEL`                                                                                                                                                  |
| Reminders                   | `SCHEDULER_AUDIENCE`, `SCHEDULER_SERVICE_ACCOUNT`: required in production, leave unset locally                                                                                    |

Never commit `.env`; only `.env.example` (empty values) is tracked.

### Emulators and demo data

```sh
npm run emulators            # Auth :9099, Firestore :8080, UI :4000; data kept in .emulator-data/
npm run emulators:reset      # start from an empty emulator next time
npx nx seed-demo api         # reset the demo barbershop in the emulator
```

To point the api at the emulators, set the two emulator hosts in `.env` and set `FIREBASE_PROJECT_ID` to the project in `.firebaserc` (`npm run emulators` runs in single-project mode with it). The seed writes Fade & Co (fictional): 4 services, 3 barbers with their hours and a day off, 2 fake customers and sample bookings around today. It replaces only `businesses/fade-and-co`; against a real project it refuses unless you pass `-- --confirm`.

### api and admin

```sh
npm start                    # api on :3000, admin on :4200 (proxies /api to the api)
```

Sign in to the admin once with Google (with the Auth emulator, any made-up account in the emulator's popup); you'll see "No access". Make that user the owner, then press "Check again":

```sh
npx nx grant-owner api -- you@example.com            # Auth emulator (FIREBASE_AUTH_EMULATOR_HOST set)
npx nx grant-owner api -- you@example.com --confirm  # the real project
```

### The Telegram bot locally

With `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` in `.env` (from BotFather):

```sh
npm run bot:dev              # Firestore emulator + demo seed + long polling; Ctrl-C to stop
```

It uses its own temporary Firestore emulator (project `demo-booking-bot`, not saved and not the one the admin uses with `npm run emulators`), so stop `npm run emulators` first: both use port 8080. Polling needs no public URL, and it only runs while no webhook is set (`npx nx telegram-webhook api -- info`). In production the bot uses the webhook: `npx nx telegram-webhook api -- set https://<api-host>`.

### Tests and checks

```sh
npx nx run-many -t lint test build    # everything (Vitest for admin, api and shared)
npx nx test api                       # one project: admin | api | shared
npx nx test-firestore api             # *.firestore.spec.ts against the Firestore emulator (Java 21+)
npx nx eval-intents api               # live free-text evals against OpenAI (needs OPENAI_API_KEY; not in CI)
npx nx format:check
```

Tests never call external services (the Firestore specs use the local emulator): Firebase, Telegram, WhatsApp and OpenAI sit behind injectable interfaces with in-memory fakes.

### Deploying

The api runs on Cloud Run, the admin on Firebase Hosting (which rewrites `/api/**` to the api), reminders on Cloud Scheduler, and secrets in Secret Manager. A GitHub Actions workflow (switched on by a repository variable) deploys `main` after CI passes, through Workload Identity Federation (no JSON keys). The console and cloud steps are in **[docs/DEPLOY.md](docs/DEPLOY.md)**.

## How it was built

The work was planned as GitHub issues in four milestones (M1 Telegram MVP → M2 Admin panel → M3 AI + WhatsApp → M4 Ship), each with acceptance criteria and an estimate, and done in order: one branch and one pull request per issue, reviewed and merged only with CI green (format, lint, tests, build and the Firestore emulator specs). `main` is protected.

## License

[MIT](LICENSE)
