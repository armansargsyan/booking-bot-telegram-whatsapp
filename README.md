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
