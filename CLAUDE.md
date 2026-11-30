# Booking bot (Telegram + WhatsApp, Angular admin)

Nx monorepo (npm, integrated layout — tsconfig path aliases, no npm workspaces).

## Project

An AI booking bot for small businesses. Customers book, reschedule and cancel appointments in a chat (Telegram first, WhatsApp second) using buttons or free text ("can I get a haircut tomorrow after 6?"), and get a reminder 2 hours before their visit. The business owner manages bookings, services, staff, working hours and stats in an Angular admin panel.

- Demo business: **Fade & Co Barbershop** — fictional, in Yerevan. Never present it as a real business.
- Timezone: **Asia/Yerevan** (UTC+4, no DST). Store instants in UTC; do all calendar math (days, working hours, slots, "tomorrow") in Asia/Yerevan. Never rely on the server's local timezone.
- Portfolio project: public repo, so keep it clean, tested and free of secrets.

## Architecture

- **apps/api** holds a **channel-agnostic booking engine** (availability, bookings, conversation state machine). Channels plug in through one `MessagingAdapter` interface (receive updates → normalized inbound messages; send channel-neutral replies: text + options). **Telegram and WhatsApp are adapters**; the engine never imports a channel SDK.
- The **AI** layer only turns free text into a booking intent; the engine validates it against real availability. The LLM never writes bookings.
- Data lives in **Firestore** — the data model, availability algorithm, state machine, reminders and webhook security are in **docs/PLAN.md**. Read it before working on any backend or bot issue, and update it when a decision changes.
- **apps/admin** talks **only to the REST API** (`/api/...`), never to Firestore directly.

## Stack

- **admin** (`apps/admin`): Angular 22 — standalone, signals, zoneless (no `zone.js`), esbuild (`@angular/build`), Tailwind v4 via PostCSS, spartan/ui (brain + helm), Vitest.
- **api** (`apps/api`): NestJS 11, native ES modules (`"type": "module"`, webpack ESM output), Vitest (SWC transform for decorator metadata). Global prefix `/api`, port `PORT` (default 3000). Serves the bot webhooks, the reminders endpoint and the admin REST API.
- **shared** (`libs/shared`, `@booking-bot/shared`): types/DTOs used by both apps. Framework-free — no Angular or Nest imports.
- **ui** (`libs/ui/*`, `@spartan-ng/helm/*`): spartan helm primitives, generated and owned by us.
- In use: Firebase Auth (Google, for the admin), Firestore, grammY (Telegram), OpenAI (structured outputs, `apps/api/src/ai`). Planned (each arrives with its issue): WhatsApp Cloud API, Cloud Run, Firebase Hosting, Cloud Scheduler. Keys live in `.env` (see `.env.example`).

## Structure

```
apps/admin/        Angular admin panel (proxy.conf.json → /api → localhost:3000)
apps/api/          NestJS app (booking engine, adapters, REST API)
libs/shared/       shared types/DTOs
libs/ui/<name>/    spartan helm components (+ libs/ui/utils)
components.json    spartan CLI config
docs/PLAN.md       architecture plan
firebase.json      Firestore (rules, indexes), Hosting (admin build), emulators
firestore.rules    deny-all: only the api (Admin SDK) touches data
```

Module boundaries are enforced by ESLint tags: `scope:admin` → admin + shared, `scope:api` → api + shared, `scope:shared` → shared only. The ui libs are tagged `scope:admin`. Never import across apps — move shared contracts to `libs/shared`.

## Commands

Always run tasks through Nx (`npx nx …`), not the underlying tools.

```sh
npm start                        # serve api + admin (admin:serve depends on api:serve)
npx nx serve api                 # api only
npx nx build <project>           # admin | api
npx nx test <project>            # admin | api | shared (all Vitest)
npx nx test-firestore api        # *.firestore.spec.ts against the Firestore emulator (Java 21+); CI runs it
npx nx lint <project>
npx nx affected -t lint test build
npx nx format:write              # Prettier
npm run emulators                # Firebase Auth :9099 + Firestore :8080 (UI :4000), data kept in .emulator-data/; needs Java 21+
npm run emulators:reset          # wipe the saved emulator data
npx nx seed-demo api             # reset the demo barbershop (emulator if FIRESTORE_EMULATOR_HOST is set; -- --confirm for the real project)
npm run bot:dev                  # the real bot locally: Firestore emulator + demo seed + polling (no public URL)
npx nx telegram-webhook api -- set https://<api-host> | info | delete
npx nx grant-owner api -- <email> # make a user the owner of BUSINESS_ID (Auth emulator if FIREBASE_AUTH_EMULATOR_HOST is set; --confirm for real)
npx nx eval-intents api          # live free-text eval against OpenAI (needs OPENAI_API_KEY; not in CI)
npx nx g @spartan-ng/cli:ui <primitive>   # add a spartan component to libs/ui
npx nx g @nx/angular:component …          # prefer Nx generators for scaffolding
```

## How to work on a task

The work is a board of GitHub issues in milestones **M1 Telegram MVP → M2 Admin panel → M3 AI + WhatsApp → M4 Ship**, numbered in work order. Each issue has an estimate in the title, acceptance criteria and a "Blocked by #x" line.

1. **Find the next task:** the lowest-numbered open issue in the current milestone (the earliest one with open issues) whose "Blocked by" issues are all closed, skipping `manual` issues.
   ```sh
   gh issue list --milestone "M1 Telegram MVP" --state open --json number,title,labels
   gh issue view <n>                       # read the body, check each "Blocked by #x"
   gh issue view <x> --json state -q .state
   ```
   If the next task is blocked only by an open `manual` issue, stop and tell Arman (see Manual steps).
2. **Branch** from an up-to-date main: `git switch main && git pull && git switch -c feat/<n>-<short-slug>`.
3. **Plan first** (read the issue, docs/PLAN.md and the code; list the files and tests you'll touch), **then implement, with tests**. Meet every acceptance criterion; tick them in the PR description.
4. **Run `/review-fix`** (fixes all findings, nits included), make sure `npx nx affected -t lint test build` and `npx nx format:check` pass, then commit, push and open a PR whose body contains `Closes #<n>`. Do this without asking. **Merging needs Arman's OK** for each PR, and CI must be green. `main` is protected: no direct pushes, no force-pushes.
5. **Move the issue on the "Portfolio" project board** (user project #3, owner armansargsyan): **In Progress** when you start, **Done** when the PR is merged.
   ```sh
   ITEM=$(gh project item-list 3 --owner armansargsyan --limit 200 --format json \
     | jq -r '.items[] | select(.content.repository=="armansargsyan/booking-bot-telegram-whatsapp" and .content.number==<n>) | .id')
   gh project item-edit --project-id PVT_kwHOA1OMiM4BtIDi --id "$ITEM" \
     --field-id PVTSSF_lAHOA1OMiM4BtIDizhrS-4c --single-select-option-id <option>
   # options: Todo f75ad846 · In Progress 47fc9ee4 · Done 98236657
   ```

If a task needs a decision that the issue and docs/PLAN.md don't settle, make the sensible choice, note it in the PR, and update docs/PLAN.md.

## Manual steps

Issues labeled **`manual`** are for Arman (console sign-ups, tokens, recordings). **Never try to do them**, and never ask for secrets to be pasted into the chat. When a manual issue blocks the next task, say so: which issue, what it unblocks, and what Arman has to do. Non-manual issues can also contain console-only steps marked for Arman; do the code part and list those steps for him.

## Angular conventions

- Standalone components only; no NgModules. Don't set `standalone: true` (it's the default).
- `ChangeDetectionStrategy.OnPush` on every component. App is zoneless — state must flow through signals (or `async` pipe); never rely on zone-triggered change detection, `setTimeout` hacks, or `ChangeDetectorRef.detectChanges()`.
- Signals for state: `signal`, `computed`, `linkedSignal`, `effect` (sparingly — prefer `computed`). Component APIs use `input()`, `output()`, `model()`, `viewChild()` — not decorators.
- `inject()` over constructor injection. HTTP via `httpResource` / `resource` for reads, `HttpClient` for mutations.
- Built-in control flow (`@if`, `@for` with `track`, `@switch`, `@defer`); no `*ngIf`/`*ngFor`.
- Lazy-load feature routes with `loadComponent` / `loadChildren`.
- Styling: Tailwind utilities + spartan theme tokens (`bg-background`, `text-muted-foreground`, …). No per-component CSS files unless unavoidable. Use helm components (`hlmBtn`, …) before building custom UI; check the spartan MCP for APIs.
- Show times in Asia/Yerevan regardless of the viewer's browser timezone.
- Selector prefix `app-` (components) / `app` camelCase (directives).

## NestJS conventions

- One feature module per domain (`apps/api/src/<feature>/{*.module,*.controller,*.service}.ts`), e.g. `business`, `bookings` (reads), `availability` (slots + `BookingService`, the only writer of bookings), `customers`, `conversation`, `telegram`, `whatsapp`, `ai`, `reminders`, `admin`. Controllers stay thin; logic lives in services.
- Request/response shapes are defined in `libs/shared` and used as controller return types.
- Validate all input at the boundary (DTO + validation pipe). Never trust client data — chat messages, button payloads and LLM output included.
- Config/secrets only through `AppConfigService` (`apps/api/src/config`): every env var is declared and validated in `env.schema.ts` (zod) at startup, and optional channels return `null` when unset. Never read `process.env` elsewhere (exceptions: Nx tooling such as `NX_READY_SIGNAL_SOCKET` in `main.ts`, and script entry points like `seed-demo.ts` that hand `process.env` straight to schema validation), never hard-code keys, never log them, never return them in responses.
- External providers (Firebase Admin, Telegram, WhatsApp, OpenAI) go behind an injectable service interface so they are swappable and mockable in tests. Channels implement `MessagingAdapter`.
- Bookings are created/changed only through `BookingService`, whose Firestore transactions re-check availability: slot locks, the barber's overlapping bookings, days off, and that the barber is active and offers the service (no double booking; the one documented gap, working-hours edits racing a booking, is in docs/PLAN.md). Webhook and reminder handlers must be idempotent (retries happen).
- Read the time from the injected `Clock` (`common/clock.ts`), never `new Date()` in domain code; tests use `FixedClock`.
- Throw Nest `HttpException` subclasses; don't leak stack traces or provider errors to clients or chat users.

## Auth, roles and webhooks

- Every route requires a Firebase ID token (`Authorization: Bearer …`) via the global `FirebaseAuthGuard` (`apps/api/src/auth`, tokens checked for revocation behind the mockable `IdentityProvider`). Read the caller with `@CurrentUser()`.
- Admin routes (`/api/admin/*`, `AdminController`) also use `OwnerGuard`: custom claims `role: 'owner'` and `businessId`, set server-side only with `npx nx grant-owner api -- <email>`, never from client input. All admin data is scoped to the `businessId` in the claims; a business id in the request is never used.
- Validate every body/query/param with a strict zod schema from `libs/shared` (`admin.ts`) through `ZodValidationPipe`. Domain errors become HTTP in the global `DomainExceptionFilter` (404 / 400 / 409); anything else is a generic 500.
- Opt out with `@Public()` only for health and machine endpoints, and those verify their own credentials:
  - Telegram webhook: `X-Telegram-Bot-Api-Secret-Token` must equal `TELEGRAM_WEBHOOK_SECRET` (constant-time compare).
  - WhatsApp webhook: GET verification with `WHATSAPP_VERIFY_TOKEN`; every POST verified by `X-Hub-Signature-256` (HMAC-SHA256 of the **raw** body with `WHATSAPP_APP_SECRET`).
  - Reminders endpoint: only Cloud Scheduler (OIDC token check, see docs/PLAN.md).
- Reject unverified requests before parsing or acting on them.

## Testing

- Co-locate specs (`*.spec.ts`). admin: Vitest + `TestBed` (use `provideHttpClientTesting()`, `TestBed.tick()` / `fixture.whenStable()` — no zone helpers like `fakeAsync`). api: Vitest + `@nestjs/testing`; shared: plain Vitest. In api/shared, import `describe`/`it`/`expect`/`vi` from `vitest` (no globals).
- Mock external services (Firebase, Telegram, WhatsApp, OpenAI) — tests must not hit the network. In-memory fakes of the repositories, a fake `BookingService` and a fake chat adapter live in `apps/api/src/testing/fakes.ts`; drive conversations through `FakeAdapter` + `chat()`. Firestore behaviour (queries, transactions, rules) is tested in `*.firestore.spec.ts` against the emulator (skipped unless `FIRESTORE_EMULATOR_HOST` is set; `npx nx test-firestore api`). Use a fixed clock for anything time-dependent and cover Asia/Yerevan day boundaries.

## Before finishing any task

1. `npx nx affected -t lint test build` (or the specific projects you touched) — all must pass.
2. `npx nx format:check`.
3. Report failures honestly; don't claim done with red checks.

Before finishing a task, run /review-fix.

## Secrets — never commit them

- Never commit `.env`, API keys, bot tokens, service-account JSON, or `*.pem`. Only `.env.example` (empty values) is tracked.
- Never commit the Telegram bot token or webhook secret, WhatsApp tokens/app secret/verify token, or the OpenAI key.
- Never paste real keys into code, tests, fixtures, docs, or commit messages. New env vars → add an empty entry to `.env.example`.
- Firebase web config is public by design, but still load it from env/build config, not literals.
- Before committing, check `git diff --staged` for anything that looks like a credential.
