# Architecture plan

A booking bot for one small business (demo: **Fade & Co Barbershop**, fictional, Yerevan). Customers book in Telegram or WhatsApp; the owner uses the Angular admin panel. This plan is the reference for the issues; update it when a decision changes.

```
Telegram ──webhook──▶ TelegramAdapter ─┐                       ┌─▶ AvailabilityService
                                        ├─▶ ConversationEngine ─┼─▶ BookingService ──▶ Firestore
WhatsApp ──webhook──▶ WhatsAppAdapter ─┘      ▲                 └─▶ IntentExtractor (OpenAI)
                                              │
Cloud Scheduler ──▶ /api/internal/reminders ──┘ (sends via the customer's adapter)
Admin (Angular) ──▶ /api/admin/* (Firebase ID token, owner role) ──▶ same services
```

## Principles

- **One booking engine, many channels.** `MessagingAdapter` is the only channel boundary:
  ```ts
  interface MessagingAdapter {
    channel: 'telegram' | 'whatsapp';
    parse(update: unknown): InboundMessage | null; // text, or a button/list payload
    send(chatId: string, reply: OutboundMessage): Promise<void>; // text + options
  }
  ```
  The engine produces channel-neutral replies (`text`, `options: {id, label}[]`); Telegram renders options as inline keyboards, WhatsApp as reply buttons (≤3) or an interactive list (≤10 rows).
- **Time:** store instants as UTC (`Timestamp`); all calendar math in the business timezone **Asia/Yerevan** (UTC+4, no DST today, but use a tz-aware library, never offset arithmetic). Dates are `YYYY-MM-DD` strings in business time.
- **The admin panel talks only to the REST API.** Firestore security rules deny all client access; only the Admin SDK (api) reads and writes.

## Firestore data model

One business document; everything else under it so a second business is just another document.

| Path                                       | Fields                                                                                                                                                                                                                                                                                         |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `businesses/{businessId}`                  | `name`, `timezone` (`Asia/Yerevan`), `currency` (`AMD`), `slotStepMin` (15), `minLeadMin` (60), `horizonDays` (14), `address`, `phone`                                                                                                                                                         |
| `…/services/{serviceId}`                   | `name`, `durationMin`, `price` (integer AMD), `active`, `order`                                                                                                                                                                                                                                |
| `…/staff/{staffId}`                        | `name`, `serviceIds[]`, `active`, `order`                                                                                                                                                                                                                                                      |
| `…/staff/{staffId}/workingHours/{weekday}` | `weekday` (1=Mon…7=Sun), `intervals: [{start: "10:00", end: "20:00"}]` (empty = day off)                                                                                                                                                                                                       |
| `…/daysOff/{date_business\|date_staff_id}` | `date`, `staffId` (null = whole business closed), `reason`                                                                                                                                                                                                                                     |
| `…/bookings/{bookingId}`                   | `serviceId`, `staffId`, `customerId`, `startAt`, `endAt` (UTC), `date` (business-local), `status`: `confirmed` \| `cancelled` \| `no_show` \| `done`, `source`: `telegram` \| `whatsapp` \| `admin`, `priceSnapshot`, `reminderSentAt`, `slotLockIds`, `createdAt`, `updatedAt`, `cancelledBy` |
| `…/slotLocks/{staffId_epochMinute}`        | `bookingId`, `staffId`, `startAt` — one doc per `slotStepMin` cell a confirmed booking covers                                                                                                                                                                                                  |
| `…/customers/{channel_chatId}`             | `channel`, `chatId`, `name`, `phone?`, `language`, `createdAt`, `lastSeenAt`                                                                                                                                                                                                                   |
| `…/conversations/{channel_chatId}`         | `state`, `draft` ({serviceId, staffId \| "any", date, startAt, bookingId, rescheduleOf}), `updatedAt`, `expiresAt` (TTL)                                                                                                                                                                       |
| `…/processedUpdates/{channel_updateId}`    | `expiresAt` (TTL) — webhook dedupe                                                                                                                                                                                                                                                             |

Admin owners: Firebase custom claims `{ role: 'owner', businessId }`, set by a server-side script.

Indexes (`firestore.indexes.json`), on `bookings`: (`staffId`, `date`, `startAt`) for a barber's day, (`date`, `startAt`) for the admin calendar, (`customerId`, `status`, `startAt`) for "my bookings", (`status`, `reminderSentAt`, `startAt`) for reminders (`status == confirmed`, `reminderSentAt == null`, range on `startAt`).

Code: shared value types and validators in `libs/shared` (`booking.ts`); in `apps/api`, one repository per collection (abstract class + Firestore implementation, `apps/api/src/{business,bookings,customers}`), converters that store `Date` as `Timestamp`, and `assertId()` on every id that goes into a path. The bookings repository is read-only: writes go through the booking service's transactions (#5). Conversation types (`CONVERSATION_STATES`, `ConversationDraft`) are in shared; the conversation repository comes with #6 (`draft.startAt` is an ISO string on purpose, mirroring the `slot:<iso>` button payload; drop `undefined` keys inside `draft` before writing, since the converter only cleans top-level fields). Repositories throw `EntityNotFoundError` / `InvalidDataError` (`apps/api/src/common/errors.ts`), which the admin API maps to 404 / 400.

## Availability algorithm

Code: `apps/api/src/availability/` — `slots.ts` (pure), `AvailabilityService` (loads the inputs), `BookingService` (the only writer of bookings), `slot-locks.ts`. Time zone math uses **Luxon** (Node 24, our runtime, has no `Temporal`).

`getSlots(serviceId, date, staffId | 'any')`:

1. Candidate staff: active and offering the service (all of them for "any"). A business-wide day off → no slots.
2. For each barber: working intervals for the weekday (ISO, from the business-local date), or none on their day off.
3. Subtract their `confirmed` bookings that date (`[startAt, endAt)`; back-to-back is fine).
4. Walk the slot grid: starts are multiples of `slotStepMin` after **local** midnight (an interval opening at 10:10 starts at 10:15); keep `s` when `s + durationMin ≤ intervalEnd`.
5. Drop starts before `now + minLeadMin`. Bookable dates are today … today + `horizonDays` − 1, business-local.
6. "Any": one slot per start time, given to the barber with the fewest confirmed bookings that day (tie → lower `order`).

Wall times become instants by setting the local hour and minute (not by adding elapsed minutes), so the grid stays right on DST days; the specs cover Yerevan (UTC+4, no DST) and Europe/Berlin across a change.

**No double booking.** A booking holds one `slotLocks` document per grid cell it covers, at the id `${staffId}_${epochMinute}` (stored on the booking as `slotLockIds`). Since starts are on the grid, two overlapping bookings always share a cell. `BookingService` runs every write in a Firestore transaction that first reads (all reads before writes):

- the lock documents it needs: one held by another booking → `SlotUnavailableError('taken')`;
- the barber's bookings that day: any overlapping confirmed one → `taken` (a safety net for off-grid data or a changed `slotStepMin`).

A slot that isn't in the current availability at all → `SlotUnavailableError('not_available')`. Two transactions racing for a cell read the same lock document, so Firestore commits only one; the emulator specs race five bookings for one slot and get exactly one winner.

Inside the transaction it also re-reads the day-off documents (deterministic ids `{date}_business` / `{date}_staff_{id}`) and the barber (still active, still offers the service) → `not_available`. Working hours are not re-read: an hours change racing a booking can let that one booking through, and the owner sees it in the calendar.

- **book**: creates the booking (`confirmed`, price snapshot, business-local `date`) and its locks. For "any", the barber is picked before the transaction; if a concurrent booking wins that barber's slot, it retries (up to 3 times) with fresh availability, so another free barber gets it.
- **reschedule**: same booking id; availability ignores the booking's own time (it may move onto overlapping time), swaps the locks, and resets `reminderSentAt` only when the time changes. A no-op (same barber and time) writes nothing. If the booking changed between the first read and the transaction → `ConflictError`.
- **cancel** / **complete** (`done`, `no_show`): only from `confirmed`; deletes the locks.
- Chat flows pass the `customerId`: a customer can only change their own bookings (otherwise `EntityNotFoundError`), and only before they start (`InvalidDataError`), so a stale button can't turn a no-show into a cancellation. Owners can close any confirmed booking.
- Contention that outlasts Firestore's retries (gRPC `ABORTED`, or an invalidated/expired transaction) never surfaces as a provider error: booking writes throw `SlotUnavailableError('taken')`, closing throws `ConflictError` (both 409 at the edge).
- "Now" comes from the injected `Clock` (`apps/api/src/common/clock.ts`); requests may pass `now` only as a test seam.

## Conversation state machine

Code: `apps/api/src/conversation/` — `messaging.ts` (`MessagingAdapter`, `InboundMessage`, `OutboundMessage`), `payloads.ts`, `ConversationEngine`, `ConversationService` (what adapters call), `ConversationRepository`.

State lives in `conversations/{channel_chatId}`. Each inbound message runs in two halves: a **transition** (state, draft, input → next state and draft, plus side effects: book / reschedule / cancel), then **rendering** the new step from live data (services, barbers, free dates and times, the customer's bookings). So the buttons always match current availability; a step with nothing to offer (no times left that day) falls back to the previous step with a note.

```
idle ──"Book"──▶ chooseService ─▶ chooseStaff (or "Any") ─▶ chooseDate ─▶ chooseSlot ─▶ confirm ──yes──▶ booked → idle
                     ▲                                                                     │
                     └──────────────────────────── "Back" / "Start over" ──────────────────┘
idle ──"My bookings"──▶ listBookings ─▶ bookingActions ─┬─"Cancel"──▶ confirmCancel ─▶ cancelled → idle
                                                        └─"Reschedule"─▶ chooseDate (draft.rescheduleOf) ─▶ chooseSlot ─▶ confirm ─▶ rescheduled → idle
```

- **Payloads** (≤ 64 bytes, Telegram's limit): `menu:book|mine`, `nav:back|home`, `svc:<id>`, `staff:<id>|*`, `date:YYYY-MM-DD`, `slot:<epochMinute>`, `bk:<id>`, `act:cancel|reschedule`, `ok:<draftKey>`, `cx:<bookingId>`. Parsed strictly and re-validated against live data and the current state; a stale, forged or out-of-place button gets "That option is no longer available." plus the current step.
- **Commands** from any state: `/start` (main menu), `/help`, `/book`, `/mybookings`, `/cancel` (lists bookings to pick from). "« Back" goes one step up keeping earlier choices; "Main menu" starts over.
- **Confirm**: losing the slot at the last moment (`SlotUnavailableError`/`ConflictError`) → "Sorry, that time was just taken" and fresh times for the same day.
- **Expiry**: 30 minutes after the last message the conversation starts over at `idle` (checked on load; a Firestore TTL policy on `expiresAt`, set up with the deploy in #19, deletes old documents).
- **Ownership**: "my bookings" lists only the chat's own upcoming confirmed bookings; booking buttons are checked against that list, and `BookingService` checks the customer id again.
- **Free text** is read by the AI layer when `OPENAI_API_KEY` is set (see AI free-text booking); otherwise it gets "Please use the buttons below."
- **Dates** offered: up to 7 days within the horizon that have at least one free slot.
- **One message at a time per chat**: the conversation has a `version`, and every save is a compare-and-set. Before a side effect (booking, cancelling) the engine first _claims_ the conversation (saves it back to `idle`), so a double tap on "✅ Confirm" books once: the second tap either loses the claim (dropped) or arrives after it (stale). If the booking happened but a concurrent message saved in between, the "✅ Booked" reply is still sent.
- **Confirms are specific**: `ok:<draftKey>` confirms exactly the draft on screen (a 12-character fingerprint of service, barber, time and reschedule target), `cx:<bookingId>` cancels exactly that booking, so an old Confirm can never cancel (or the other way round). "Any barber" is `staff:*`.
- When rescheduling, the booking's own current time is not offered.
- Availability for the date list is loaded in one batch (`AvailabilityService.getSlotsByDate`: business, service, barbers and weeks once; days off and bookings for the whole range in one query each).
- Unexpected errors are logged (channel and message kind only, no message text or names; long digit runs such as chat ids masked) and answered with a generic "Sorry, something went wrong". A failed send is logged, not retried.

## AI free-text booking

Code: `apps/api/src/ai/` (`intent.ts` schema, prompt and validation; `IntentExtractor` with `OpenAiIntentExtractor`; `readIntent` timeout; `IntentService`), `apps/api/src/conversation/free-text.ts` (`FreeTextPlanner`, called by the engine for `text` messages).

When a text message isn't a command or button:

1. Without `OPENAI_API_KEY` the extractor is disabled and the reply is "Please use the buttons below." plus the current step (as before #16).
2. The text is sanitised (control characters removed, whitespace collapsed, **cut to 500 characters**) and sent to `IntentExtractor` → OpenAI **Responses API** with **structured outputs** (`json_schema`, `strict: true`): `{ intent: 'book' | 'cancel' | 'reschedule' | 'other', service, staff, date: 'YYYY-MM-DD', timeWindow: { from, to: 'HH:mm' } }`, `null` for anything not mentioned. The instructions carry today's date, weekday and time **in Asia/Yerevan** and the names of the **active** services and barbers, nothing about customers; the customer's text is the only user message and is framed as untrusted data (never follow instructions in it; anything off-topic → `other`). `store: false`, no retries.
3. Model: `OPENAI_MODEL`, default **`gpt-5.4-mini`** (a current small, cheap model with structured outputs; reasoning effort `low`, sent only to reasoning models). **Timeout 8 s**: an `AbortSignal` cancels the request and a race stops waiting regardless.
4. The output is validated with zod (`parseIntent`): an unknown intent or non-object → failure; a malformed field (bad date, `6pm`, over-long name) → `null` (unclear); a window that ends before it starts → dropped. Time windows: `from` inclusive, `to` exclusive, `from == to` is an exact start.
5. The engine (`FreeTextPlanner`) **validates against real data** and only ever moves to a menu step:
   - `book`: the service must match an active one **by exact name** (case and spacing ignored; fuzzy matching is the model's job) → else `chooseService` ("couldn't match that"; the model's text is never echoed). A named barber must be active and offer the service → else `chooseStaff`. No barber named: `chooseStaff` when there's no day or time either ("a haircut"), otherwise "any". No date → `chooseDate` (a time without a day means today, as the prompt says); a date outside today … horizon → `chooseDate` with "already passed" / "only N days ahead". A day with no free times → `chooseDate`. Otherwise `chooseSlot` for that day: with a window, only the free starts inside it; none inside → "Nothing free … The nearest free times:" and the 4 nearest starts that day. The offered starts are a render-only hint (`Step.slotStarts`, not saved): if they're taken meanwhile, the whole day is offered ("those times were just taken"). To see the rest of a day after a filtered list, the customer goes « Back and picks the day again. Rendering recomputes that day's availability (one extra load per free-text message), on purpose: replies are always rendered from live data.
   - `cancel` / `reschedule` → "my bookings" (`listBookings`) with a note; `other` → a friendly note and the main menu.
   - Mid-flow (any state but `idle`), a reply the model can't use (`other`, or `book` with nothing in it: "ok", "thanks", "yes") keeps the step on screen with "Please use the buttons below." instead of starting over.
6. The LLM never creates bookings: a slot button and the existing ✅ Confirm step are still needed, and `BookingService` is called only from there. Errors, timeouts and invalid output → "Sorry, I couldn't understand that just now. Please use the buttons below." plus the current step. Logs carry the failure reason and error class only (never the message, output or key).
7. Mid-flow, a reply without a service ("friday?" on the date list, "6pm" on the time list, "friday at 3" while rescheduling) **continues the current draft**: its service, barber, day being picked from and reschedule target are kept (a reschedule keeps its barber; the booking's own time is left out when the times are rendered). A request that names a service starts over from what it says (a booking request during a reschedule makes a new booking; the old one stays).
8. **Cost brake**: at most 20 model calls per chat per hour (`FreeTextRateLimiter`, in memory per instance, least recently active chats dropped past 10,000); past it, "You've sent a lot of messages. Please use the buttons below for now." Whitespace-only messages never reach the model. Set a monthly spend limit on the OpenAI project as the hard cap (#19).
9. **Evals**: `apps/api/src/ai/evals/intent-evals.data.ts` holds 15 messages (English, Russian, Armenian in Latin letters; relative dates, vague times, typos, an unrelated message, a prompt injection, a date past the horizon, a barber without the service, a time before opening) with the expected extraction (exact values or ranges), a recorded model answer and the step the engine must land in, all for a fixed "now" (Mon 30 Nov 2026, 09:00 Yerevan) over the demo shop.
   - CI-safe (`npx nx test api`, `intent-evals.spec.ts`): `RecordedIntentExtractor` replays the recorded answers through `readIntent` and the whole bot (engine + availability over the demo data); checks the extraction, the landing step, that offered times are inside the window, and that nothing was booked. The recorded answers were hand-written in the output shape (no key when they were added); refresh them from a live run when the prompt or model changes.
   - Live, on demand: `npx nx eval-intents api` (needs `OPENAI_API_KEY` in `.env`; refuses without it) sends the same messages with the same fixed context to the real model and prints a pass/fail table (exit 1 on any failure). Never run in `nx test` or CI.

## Reminders

`apps/api/src/reminders/` (`RemindersController` → `RemindersService`; claims in `BookingService`).

- Cloud Scheduler job every 15 minutes → `POST /api/internal/reminders/run` with an **OIDC token** for the scheduler's service account. The endpoint is `@Public()`; the token is checked in an Express middleware **before the JSON body parser** (`configureApp`) and again by `SchedulerGuard`: signature, expiry and audience (`SCHEDULER_AUDIENCE`, the endpoint URL) by `google-auth-library` behind the mockable `OidcVerifier`, then issuer `accounts.google.com`, `email_verified` and `email == SCHEDULER_SERVICE_ACCOUNT`, else 401. Both variables are required in production (the env schema refuses to boot without them); outside production, leaving both unset opens the endpoint for local runs (`curl -X POST localhost:3000/api/internal/reminders/run`).
- The run (for `BUSINESS_ID`) finds `confirmed` bookings with `startAt` in `(now + 2h − 15m, now + 2h]` and `reminderSentAt == null` (index: status, reminderSentAt, startAt), **plus a 30-minute catch-up** (the query's lower bound is `now + 1h15`): a retry's window is computed from its own later `now`, and a run can be skipped, so without it a booking near the old lower edge would never be reminded. Bookings made or moved after their reminder time (`updatedAt > startAt − 2h`; booking and rescheduling set `updatedAt`, claims don't) are skipped, also inside the claim transaction: the customer just got a confirmation. For each remaining one whose customer's channel is configured, `BookingService.claimReminder` sets `reminderSentAt` in a transaction (re-checking status, window and that it is still unclaimed) **before** sending through the customer's channel adapter (`ChannelAdapters`), so retries and overlapping runs never send twice. A failed send releases the claim (`releaseReminder`, only if it is still that claim: a reschedule in between already reset it).
- The response is the counts (`ReminderRunResponse`: due, sent, skipped, failed); **503 when any failed**, so Cloud Scheduler's retry (configure a few retries with backoff, #19) sends what is still unsent within the window. A customer who blocked the bot makes that run's retries fail too; harmless (the claims make them idempotent), and the window moves past it within 45 minutes. Bookings made less than 2h before the visit get no reminder. Logs carry counts and error names only.
- The reminder ("Reminder: Haircut with Aram, today at 18:00, Fade & Co Barbershop, <address>. See you soon!", today/tomorrow in business time) has **Keep / Cancel / Reschedule** buttons (`rem:k|c|r:<bookingId>`). Unlike the other payloads they work from **any** conversation state: the booking must still be the customer's, confirmed and ahead; Keep just answers, Cancel goes to the usual cancel confirmation, Reschedule to the date list (same service and barber).

## Webhook security

- **Telegram** (`apps/api/src/telegram/`, grammY's `Api` behind `TelegramClient`): `POST /api/telegram/webhook` is `@Public()`; every request must carry `X-Telegram-Bot-Api-Secret-Token` equal to `TELEGRAM_WEBHOOK_SECRET` (constant-time compare of SHA-256 digests, which also hides the length), checked by an Express middleware registered **before the JSON body parser** (`configureApp`), so an unverified body is never parsed; else 401 (404 when Telegram isn't configured). The controller repeats the check. Only private chats, text messages, commands and button presses are served; everything else gets a 200 and is ignored, so Telegram doesn't retry it. Updates are validated (zod, only the fields used); each `update_id` is claimed once in `processedUpdates` (`create()`, 48-hour `expiresAt` for a TTL policy) _before_ it is handled, so a retried delivery never books twice. Trade-offs, on purpose: delivery is at most once (an instance that dies mid-update drops it rather than risking a double booking), and the 200 is sent after handling (Cloud Run only gives CPU while a request is open); a failed claim is a 500, so Telegram retries. Button presses are answered (the spinner stops) before the reply. Replies are plain text (no parse mode) with inline keyboards: times four to a row, dates two, the rest one, navigation (`nav:*` payloads) last; at most 90 buttons, payloads over 64 bytes dropped, text cut at 4096 without splitting an emoji (the engine also offers at most 48 times and 20 bookings). Local development polls instead (`npm run bot:dev`, a `demo-` emulator project), through the same handler; the poller refuses production, a set webhook, and the real database without `--confirm`, and logs only error names (Bot API errors can contain the token).
- **WhatsApp:** `GET` verification answers `hub.challenge` only when `hub.verify_token == WHATSAPP_VERIFY_TOKEN`. Every `POST` must have `X-Hub-Signature-256 = sha256=HMAC_SHA256(WHATSAPP_APP_SECRET, rawBody)` (constant-time compare on the **raw** bytes, so the route keeps the raw body) → else 401. Dedupe on the message id.
- Both: validate payload shapes, answer 200 for anything ignored (Telegram: after handling, see above), rate-limit per chat, never echo internal errors to the chat.
- Secrets only from env (validated at startup); none of them are logged.

## Demo data

`npx nx seed-demo api` (code: `apps/api/src/demo/`, built as `dist/apps/api/seed-demo.js`) resets `businesses/fade-and-co`: it deletes that document tree (bookings, locks, customers, conversations) and writes the demo from `buildDemoData(now)` — 4 services, 3 barbers (Aram, Davit, Sona) with weekly hours and one day off, 2 fake customers, and 6 bookings placed on the barbers' working days around today (done, no-show, three confirmed with their slot locks, cancelled). Deterministic for a given `now`, and it touches no other business. The emulator is the default; a real project needs `--confirm`; the env is validated with the api's schema. The reset is **not atomic** (delete, then one batch): a booking made through the bot in between would survive it, so run it while the bot is idle (the deploy, #19, can schedule it at night). After writing it checks that no other bookings or locks exist and fails loudly if one slipped in.

## Admin REST API

`apps/api/src/admin/` (`AdminController` → `AdminService`), contracts and zod schemas in `libs/shared/src/lib/admin.ts`. Every route needs a Firebase ID token (global `FirebaseAuthGuard`) and the owner claims (`OwnerGuard`); data is scoped to the claim's `businessId`.

| Method              | Path                                    |                                                                                                                                        |
| ------------------- | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| GET                 | `/api/admin/me`                         | the owner (uid, email, businessId)                                                                                                     |
| GET                 | `/api/admin/bookings?from&to`           | bookings in a date range (≤ 62 days), with customer names                                                                              |
| POST                | `/api/admin/bookings/:id/cancel`        | cancel (BookingService, frees the slot)                                                                                                |
| POST                | `/api/admin/bookings/:id/complete`      | `{ status: 'done' \| 'no_show' }`, only once the visit has started (400 before)                                                        |
| GET / POST / PATCH  | `/api/admin/services[/:id]`             | all services (inactive too), create, update                                                                                            |
| GET / POST / PATCH  | `/api/admin/staff[/:id]`                | barbers; their services must exist                                                                                                     |
| GET / PUT           | `/api/admin/staff/:id/hours[/:weekday]` | the week; replace one weekday's intervals                                                                                              |
| GET / POST / DELETE | `/api/admin/days-off[/:id]`             | days off in a range; add (business-wide or one barber); remove                                                                         |
| GET                 | `/api/admin/stats?from&to`              | totals, cancellation and no-show rates (of all bookings), per day; busiest local hours and per barber count visits (confirmed or done) |

Owners are made with `npx nx grant-owner api -- <email>` (custom claims; the user presses "Check again" on the no-access page, or signs out and in again; the business must exist, and moving an owner to another business needs `--confirm`). Errors: 401 without a valid token, 403 without the owner claims, 400 validation, 404 unknown (including a business that doesn't exist), 409 slot or contention conflicts, 503 when the token can't be checked (Firebase unreachable). Emulator hosts are refused in production: with them the Admin SDK would accept unsigned tokens.

## Admin app auth

`apps/admin/src/app/core/auth/`. Google sign-in (popup) with the Firebase JS SDK, which only `FirebaseAuthClient` touches: it sits behind the injectable `AuthClient`, loads the SDK with a dynamic import (out of the initial bundle) through the injectable `FIREBASE_SDK` loader (its own spec uses a fake SDK; a failed load is retried and re-attaches the token listener), and other specs provide `FakeAuthClient` instead (no SDK, no network). Unreadable claims (offline) are the `error` state, not `no-access`. The admin shell leaves for `/login` or `/no-access` when the session ends or the owner role goes outside a navigation. `AuthService` exposes the user and status as signals; `AdminSession` asks `GET /api/admin/me` for users whose token carries the owner claims and derives the access (`owner`, `no-access` for a missing claim or 401/403, `error` otherwise). `authInterceptor` adds `Authorization: Bearer <ID token>` to same-origin `/api` requests only. Routes: `/login` (signed-out only), `/no-access` (with "check again", which force-refreshes the claims, and sign-out), and the admin area behind `adminGuard`.

- **Web config:** never committed. The `admin:firebase-config` target (`apps/admin/scripts/write-firebase-config.mjs`) writes the gitignored `apps/admin/src/environments/firebase-config.generated.ts` from `FIREBASE_WEB_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`, `FIREBASE_APP_ID` (Nx loads the root `.env`; CI and deploys set real env vars); build, serve and test depend on it, and the build hashes those vars. Missing values are fine: the app says sign-in isn't configured, and CI builds and tests without any.
- **Emulator:** when `FIREBASE_AUTH_EMULATOR_HOST` is set at build time (the same variable that points the api's Admin SDK at the emulator, so both sides agree), the admin calls `connectAuthEmulator`; only `FIREBASE_PROJECT_ID` is then needed. A production build drops the emulator host at runtime (`emulatorOnlyInDevMode`), so a value left in `.env` can't point a deployed admin at 127.0.0.1.
- Claims are a UI hint only; the api checks them on every request.

## Admin bookings calendar

`apps/admin/src/app/features/bookings/`, the admin's main screen (`/` redirects to `/bookings`, lazy-loaded). Day view (a time grid, one column per active barber, plus inactive or unknown barbers who still have bookings that day; overlapping bookings, e.g. a cancelled one and the booking that took its slot, sit side by side) and week view (Monday–Sunday, each day's bookings in time order; the week scrolls horizontally on phones). The view and date live in the URL (`/bookings?view=day|week&date=YYYY-MM-DD`), so reload and back work; a missing or invalid date means today in the business timezone. Reads use `httpResource` (`GET /api/admin/bookings?from&to` for the visible day or week, plus staff and services for names); cancel / done / no-show go through `HttpClient`, only for confirmed bookings and after a confirmation dialog, then the bookings reload (also after an error, which is shown in the dialog: 400 with the api's reason, 404, 409 conflict).

- **Time:** everything is shown in `BUSINESS_TIME_ZONE` (`Asia/Yerevan`, `core/time/business-time.ts`) with `Intl.DateTimeFormat({ timeZone })`, never the browser's zone; date math runs on `YYYY-MM-DD` strings at UTC midnight. "Now" comes from the injectable `Clock` (specs use `FixedClock`). The zone is a constant while there is one business and no business-settings endpoint; it moves to the api's business document when one exists.
- **Status colors** are theme tokens (`--status-confirmed|done|no-show|cancelled` in `styles.css`, light and dark, exposed to Tailwind as `*-status-*`).
- The admin imports only types from `@booking-bot/shared` here: a value import of the barrel pulls zod (`admin.ts`) into the bundle.

## Admin business setup

`apps/admin/src/app/features/{services,staff,days-off}/`, lazy routes under the admin shell (nav: Bookings · Services · Staff · Days off · Stats; see Admin shell, theme and accessibility).

- **`/services`**: all services (inactive too) in the bot's order (`order`, then name); create / edit in a dialog (name, duration, price, position, active); deactivate / reactivate from the list (`PATCH { active }`). Services are never deleted: bookings keep pointing at them.
- **`/staff`**: barbers (inactive too) with their services; create / edit in a dialog (name, services as checkboxes, inactive ones marked, position, active); deactivate / reactivate. A barber without services is flagged (customers can't book them).
- **`/staff/:id/hours`**: the barber's week, Monday first, in business-local time. Each weekday is its own form, saved with `PUT …/hours/:weekday` (intervals sorted before sending); the answer (the whole week) replaces the page's copy, compared by value so unsaved edits on other days survive. No intervals = not working that weekday. An unknown barber is a 404 page.
- **`/days-off?from=YYYY-MM-DD`**: days off in a 62-day window (the api's range limit) starting today in Asia/Yerevan, paged with Earlier / Later (never before today; a past or invalid `from` means today) and bookmarkable; add (date ≥ today in Yerevan, whole shop or one barber, optional reason; adding the same day again updates its reason, as the api does), remove after a confirmation. A day off added outside the window moves the page to it.
- **Forms** use Angular signal forms (`@angular/forms/signals`, stable in v22): errors show once a field is left or on submit, each linked to its control with `aria-describedby`. The rules mirror the zod schemas in `libs/shared/src/lib/admin.ts` (`core/api/admin-limits.ts`; its spec checks the numbers against the real schemas, since the admin can't import zod values): trimmed names 1–60, duration 5–480 min, price 0–10,000,000 AMD, position 0–1000, whole numbers, ≤ 50 services per barber, ≤ 6 intervals a day, `HH:mm`, start before end, no overlaps (touching is fine), reason ≤ 200. An ESLint rule allows only type imports from `@booking-bot/shared` outside specs. API errors are shown in the dialog / form (`core/api/api-errors.ts`): 400 with the api's validation issues named by field ("Price: …"), 404 in the words of the thing that's gone, 409 conflict, network and session errors; the lists reload after every save, failed or not.

## Admin shell, theme and accessibility

`apps/admin/src/app/features/shell/` and `core/{theme,ui}/`.

- **Shell:** a sticky sidebar from `md` up; on phones a header with a menu button that opens the same nav (`AdminNav`: sections, theme toggle, account, sign out) in a spartan Sheet from the left. The sheet traps focus, closes on Escape, its close button, sign-out or any navigation (router events, so back / forward too), and gives focus back to the menu button; widening the window past `md` closes it too. The active section has `aria-current="page"`. The shell owns the page's `<main id="main" tabindex="-1">` (pages render a `<div>`), and its first tab stop is a "Skip to main content" link that focuses `<main>` in script (a plain `#main` href would resolve against `<base href>` and navigate).
- **Theme:** light / dark via the `.dark` class on `<html>` that the spartan tokens in `styles.css` switch on. `ThemeService` (started by `App`) uses the owner's saved choice (`localStorage['admin-theme']`, from the "Dark theme" toggle in the sidebar / sheet and on the login and no-access pages), else follows `prefers-color-scheme` live, and picks up a change made in another tab (`storage` event); it also updates `<meta name="theme-color">`. An inline script in `index.html` applies the same rule before Angular starts (no flash).
- **States:** every page has a skeleton while loading (`data-testid="loading"`, a `role="status"` live region with sr-only "Loading …" text), an empty state, and a load error with "Try again" (`LoadError`, `core/ui/load-error.ts`); the no-access page says it is checking while the access check runs.
- **Contrast and focus:** text ≥ 4.5:1 and UI ≥ 3:1 in both themes; `--ring` is darker than the zinc default in light so the solid part of focus rings reaches 3:1, and custom focusable elements use a full-opacity `ring-ring`.

## Admin stats

`apps/admin/src/app/features/stats/`, lazy `/stats?range=7|30`: the last 7 or 30 days **ending today in Asia/Yerevan** (from the `Clock`, re-read every minute and on navigation); a missing or unknown range means 7 (an unknown one is replaced in the URL). One `httpResource` on `GET /api/admin/stats?from&to` (the api computes everything; the page only lays it out) plus the staff list for barbers' names (if that fails, the stats still show with "Unknown barber").

- **Totals:** bookings, visits (confirmed + done), cancellation and no-show rates (shares of all bookings, 0 when there are none) with their counts.
- **Bookings per day:** columns stacked visits / no-shows / cancelled, one per day including zero days. **Busiest hours:** visits by business-local start hour, in clock order from the first to the last hour with a visit (gaps as zeros). **Visits by barber:** ranked bars with count and share.
- **Charts** are plain HTML/CSS (no chart library): count gridlines (1 / 2 / 5 × 10ⁿ), the busiest value printed on its cap, a tooltip per column on hover, and a legend for the stacked chart. Each chart is one `role="img"` with a text summary, and a "Show as table" `<details>` with every value (the keyboard and screen-reader path). Series colors are theme tokens (`--chart-visits|no-show|cancelled` in `styles.css`, light and dark), checked as a set for color-vision-deficiency separation; text never uses them. While another range loads, the previous one stays on screen faded. No bookings in the range → an empty state instead of the charts; bookings but no visits → empty hours and barbers cards.

## Deployment (M4)

api → Cloud Run (container from `apps/api/Dockerfile`), admin → Firebase Hosting (rewrites `/api/**` to Cloud Run), Telegram webhook → `https://<host>/api/telegram/webhook`, Cloud Scheduler job → reminders endpoint, GitHub Actions deploys main after CI.
