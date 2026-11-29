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

| Path                                       | Fields                                                                                                                                                                                                                                                                          |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `businesses/{businessId}`                  | `name`, `timezone` (`Asia/Yerevan`), `currency` (`AMD`), `slotStepMin` (15), `minLeadMin` (60), `horizonDays` (14), `address`, `phone`                                                                                                                                          |
| `…/services/{serviceId}`                   | `name`, `durationMin`, `price` (integer AMD), `active`, `order`                                                                                                                                                                                                                 |
| `…/staff/{staffId}`                        | `name`, `serviceIds[]`, `active`, `order`                                                                                                                                                                                                                                       |
| `…/staff/{staffId}/workingHours/{weekday}` | `weekday` (1=Mon…7=Sun), `intervals: [{start: "10:00", end: "20:00"}]` (empty = day off)                                                                                                                                                                                        |
| `…/daysOff/{date_business\|date_staff_id}` | `date`, `staffId` (null = whole business closed), `reason`                                                                                                                                                                                                                      |
| `…/bookings/{bookingId}`                   | `serviceId`, `staffId`, `customerId`, `startAt`, `endAt` (UTC), `date` (business-local), `status`: `confirmed` \| `cancelled` \| `no_show` \| `done`, `source`: `telegram` \| `whatsapp` \| `admin`, `priceSnapshot`, `reminderSentAt`, `createdAt`, `updatedAt`, `cancelledBy` |
| `…/slotLocks/{staffId_date_HHmm}`          | `bookingId` — one doc per `slotStepMin` cell a confirmed booking covers                                                                                                                                                                                                         |
| `…/customers/{channel_chatId}`             | `channel`, `chatId`, `name`, `phone?`, `language`, `createdAt`, `lastSeenAt`                                                                                                                                                                                                    |
| `…/conversations/{channel_chatId}`         | `state`, `draft` ({serviceId, staffId \| "any", date, startAt, bookingId, rescheduleOf}), `updatedAt`, `expiresAt` (TTL)                                                                                                                                                        |
| `…/processedUpdates/{channel_updateId}`    | `expiresAt` (TTL) — webhook dedupe                                                                                                                                                                                                                                              |

Admin owners: Firebase custom claims `{ role: 'owner', businessId }`, set by a server-side script.

Indexes (`firestore.indexes.json`), on `bookings`: (`staffId`, `date`, `startAt`) for a barber's day, (`date`, `startAt`) for the admin calendar, (`customerId`, `status`, `startAt`) for "my bookings", (`status`, `reminderSentAt`, `startAt`) for reminders (`status == confirmed`, `reminderSentAt == null`, range on `startAt`).

Code: shared value types and validators in `libs/shared` (`booking.ts`); in `apps/api`, one repository per collection (abstract class + Firestore implementation, `apps/api/src/{business,bookings,customers}`), converters that store `Date` as `Timestamp`, and `assertId()` on every id that goes into a path. The bookings repository is read-only: writes go through the booking service's transactions (#5). Conversation types (`CONVERSATION_STATES`, `ConversationDraft`) are in shared; the conversation repository comes with #6 (`draft.startAt` is an ISO string on purpose, mirroring the `slot:<iso>` button payload; drop `undefined` keys inside `draft` before writing, since the converter only cleans top-level fields). Repositories throw `EntityNotFoundError` / `InvalidDataError` (`apps/api/src/common/errors.ts`), which the admin API maps to 404 / 400.

## Availability algorithm

`getSlots(serviceId, date, staffId | 'any')`:

1. Candidate staff: active, offer the service (all of them for "any").
2. For each staff member: working intervals for the weekday, minus business-wide and personal days off.
3. Subtract `confirmed` bookings of that staff on that date (as `[startAt, endAt)` intervals).
4. Walk each free interval in `slotStepMin` steps; keep a start `s` when `s + durationMin ≤ intervalEnd`.
5. Drop starts before `now + minLeadMin` and dates beyond `horizonDays`.
6. "Any": union of starts; for each start, assign the staff member with the fewest bookings that day (tie → `order`).

All of it is a pure function over plain data (heavily unit-tested: day boundaries, intervals that end exactly at closing, back-to-back bookings, past times, days off); the Firestore layer only loads the inputs.

**No double booking.** `BookingService.book()` runs in a Firestore transaction: read the `slotLocks` cells covered by `[startAt, endAt)`; if any exists → `SlotTakenError` (the bot offers fresh slots); else create the booking and all its locks. Cancel/no-show delete the locks in the same transaction; reschedule = new locks + delete old ones in one transaction. Transactions serialize concurrent attempts on the same cell, so two customers can't both win.

## Conversation state machine

State lives in `conversations/{channel_chatId}`; every inbound message is `(state, draft, input) → (newState, draft, replies)`, a pure function plus side effects (book/cancel) at the end.

```
idle ──"Book"──▶ chooseService ─▶ chooseStaff (or "Any") ─▶ chooseDate ─▶ chooseSlot ─▶ confirm ──yes──▶ booked → idle
                     ▲                                                                     │
                     └──────────────────────────── "Back" / "Start over" ──────────────────┘
idle ──"My bookings"──▶ listBookings ─▶ bookingActions ─┬─"Cancel"──▶ confirmCancel ─▶ cancelled → idle
                                                        └─"Reschedule"─▶ chooseDate (draft.rescheduleOf) ─▶ chooseSlot ─▶ confirm ─▶ rescheduled → idle
```

- Button payloads carry ids (`svc:<id>`, `staff:<id|any>`, `date:YYYY-MM-DD`, `slot:<iso>`, `bk:<id>`), always re-validated server-side; a stale button (wrong state, slot gone) gets a polite "that's no longer available" plus the current menu.
- `/start`, `/book`, `/mybookings`, `/cancel` (Telegram commands) and the main-menu buttons work from any state.
- Conversations expire after 30 minutes of silence (back to `idle`).
- Customers can only see and change their own bookings (matched by `channel_chatId`).

## AI free-text booking

When a text message isn't a command or button:

1. `IntentExtractor` calls OpenAI with **structured outputs** (JSON schema, strict) and the context: today's date in Asia/Yerevan, the service names, staff names. Output: `{ intent: 'book' | 'cancel' | 'reschedule' | 'other', service?: string, staff?: string, date?: 'YYYY-MM-DD', timeWindow?: { from?: 'HH:mm', to?: 'HH:mm' } }`.
2. The engine **validates** everything: the service/staff must match a real active one, the date must be inside the horizon, and the time window is intersected with real availability.
3. Matching slots → shown as buttons in `chooseSlot` (the customer still confirms). Missing or ambiguous fields → jump to the menu state for the first missing piece (e.g. no service → `chooseService`). Nothing matches → nearest alternatives or the menu.
4. The LLM never creates bookings, never sees other customers' data, and any error/timeout falls back to the button menu.
5. Evals: 15 example messages (English plus a few Russian/Armenian-transliterated) with expected extractions, run against a mocked or recorded client in CI and live on demand.

## Reminders

- Cloud Scheduler job every 15 minutes → `POST /api/internal/reminders/run` with an **OIDC token** for the scheduler's service account; the api verifies issuer, audience (the endpoint URL) and the service-account email, else 401.
- The run finds `confirmed` bookings with `startAt` in `(now + 2h − 15m, now + 2h]` and `reminderSentAt == null`. For each one, a transaction claims it (sets `reminderSentAt`) before sending through the customer's channel adapter, so retries and overlapping runs never send twice. A failed send clears the claim so the next run retries (while still before the booking).
- The reminder has "Keep" / "Cancel" / "Reschedule" buttons that enter the state machine.

## Webhook security

- **Telegram:** the webhook is set with `secret_token = TELEGRAM_WEBHOOK_SECRET`; every request must carry `X-Telegram-Bot-Api-Secret-Token` equal to it (constant-time compare) → else 401 before parsing. Dedupe on `update_id`.
- **WhatsApp:** `GET` verification answers `hub.challenge` only when `hub.verify_token == WHATSAPP_VERIFY_TOKEN`. Every `POST` must have `X-Hub-Signature-256 = sha256=HMAC_SHA256(WHATSAPP_APP_SECRET, rawBody)` (constant-time compare on the **raw** bytes, so the route keeps the raw body) → else 401. Dedupe on the message id.
- Both: respond 200 quickly, validate payload shapes, rate-limit per chat, never echo internal errors to the chat.
- Secrets only from env (validated at startup); none of them are logged.

## Deployment (M4)

api → Cloud Run (container from `apps/api/Dockerfile`), admin → Firebase Hosting (rewrites `/api/**` to Cloud Run), Telegram webhook → `https://<host>/api/telegram/webhook`, Cloud Scheduler job → reminders endpoint, GitHub Actions deploys main after CI.
