# lso-api

Backend for LSO English: a NestJS modular monolith on PostgreSQL 16 (+ pgvector) and Redis, hosted in Kazakhstan.

Product and design docs (Russian) live in the Obsidian vault, folder `10 Бэкенд/`:
data model, accounts and sign-in, API rules, first endpoints, open decisions.

## What is implemented

| Area | Endpoints |
|---|---|
| Legal documents | `GET /v1/legal/documents` |
| Sign-up / login by phone (SMS code) | `POST /v1/auth/phone/start`, `POST /v1/auth/challenges/{id}/verify`, `…/resend` |
| Sign-up / login by email | `POST /v1/auth/email/signup`, `POST /v1/auth/email/login` |
| Password reset | `POST /v1/auth/password-reset/start`, `…/complete` |
| Session | `POST /v1/auth/logout`, `GET /v1/me` |
| Onboarding questionnaire | `GET /v1/me/onboarding`, `PUT /v1/me/onboarding` |
| Privacy | `POST /v1/me/reauth`, `…/reauth/{id}/verify`, `POST /v1/me/deletion`, `…/deletion/cancel`, `POST /v1/me/data-export` |
| Active sessions | `GET /v1/me/sessions`, `DELETE /v1/me/sessions/{id}`, `POST /v1/me/sessions/revoke-all` |
| Tutor catalogue (only approved tutors with a paid subscription; price, payment methods) | `GET /v1/tutors`, `GET /v1/tutors/{id}`, `…/slots` |
| Tutor's own profile: about me, price, Kaspi phone / Kaspi Pay link, subscription status | `GET /v1/me/tutor-profile`, `PUT /v1/me/tutor-profile` |
| Lessons, incl. "I paid" / "I received" marks (students pay tutors directly) | `/v1/bookings…`, `POST /v1/bookings/{id}/payment/sent`, `…/payment/received` |
| Tariffs | `GET /v1/tariffs` |
| B2B requests | `POST /v1/b2b-leads` |
| Video: "check camera and microphone" room | `POST /v1/video/device-check` |
| Webhooks from LiveKit (signed, saved in `webhook_events`) | `POST /v1/webhooks/livekit` |
| My consents (see, give, withdraw optional ones) | `GET /v1/me/consents`, `POST /v1/me/consents` |
| Complaints about a lesson (both sides; admin resolves) | `POST/GET /v1/bookings/{id}/complaints`, `POST /v1/complaints/{id}/reply` |
| Email settings (reminders 24 h / 1 h, lesson updates, subscription) | `GET/PUT /v1/me/notification-settings` |
| AI lesson builder (teacher subscription; fake AI until decision №4) | `POST /v1/lesson-plans/generate` |
| Level test A1–B1 (adaptive, resume within 24 h, once in 30 days) | `POST/GET /v1/level-test`, `POST /v1/level-test/{id}/answers` |
| My words (spaced repetition), my mistakes | `/v1/me/words…`, `POST /v1/me/words/{id}/review`, `/v1/me/mistakes…` |
| Progress (streak, minutes, lessons, level history) | `GET /v1/me/progress`, `POST /v1/me/activity` |
| Admin: users, tutors, lessons, payments, refunds, complaints, document check, cancel a lesson, consent history, data requests, delete on request, view as user, audit log | `/v1/admin/…` |
| Health: database, KeyDB, LiveKit (not in the public contract) | `GET /health` |

The contract is [`openapi/openapi.yaml`](openapi/openapi.yaml). **Change it first, then the code.**
The tests validate every response against it, and check that the error-code list matches `src/common/errors.ts`.

## Run locally

Needs Node 24 and Docker (on a Mac: [OrbStack](https://orbstack.dev)). Compose runs PostgreSQL 16 + pgvector,
KeyDB (the Redis-compatible store PS Cloud offers; use only Redis 6 commands, no `EXPIRE … NX`, etc.) and a
LiveKit server for video (`infra/livekit.dev.yaml`, fake key pair, sends webhooks to `localhost:3001`).

```bash
cp .env.example .env
docker compose up -d
npm install
npm run db:migrate
npm run db:seed
npm run dev            # http://localhost:3001
```

With `SMS_PROVIDER=log` and `DEV_LOG_CODES=true`, codes are printed in the console instead of being sent.
Both are refused in production.

Every changing request needs the header `X-LSO-Client: web`:

```bash
curl -s localhost:3001/v1/tariffs
curl -s -X POST localhost:3001/v1/auth/phone/start -H 'Content-Type: application/json' -H 'X-LSO-Client: web' \
  -d '{"purpose":"login","phone":"+7 701 123 45 67"}'
```

## Video (LiveKit)

LiveKit (Apache 2.0) runs on our own servers; the API only signs short-lived join tickets and receives webhooks.
`src/modules/video/livekit.service.ts` is the only file that talks to LiveKit.

- `POST /v1/video/device-check` → `{ serverUrl, token, roomName, expiresAt }`. The browser joins with
  `livekit-client`: `await room.connect(serverUrl, token)`. One person per room, 15-minute ticket, nothing recorded.
- Tokens carry only our user id (never phone, email or name) and the room they are for.
- Webhooks are verified, saved once per event id, answered `200`, and acted on later. Deleted after 30 days.
- The server image is pinned to **v1.13.11**: tokens from `livekit-server-sdk` 2.20 carry room settings that
  server 1.9 rejects. Upgrade the SDK and the server together, then re-run the end-to-end check below.
- Without the four `LIVEKIT_*` variables video endpoints answer `503` (refused at start in production).

End-to-end check (done 2026-12-03): ticket from the API → a real client (`@livekit/rtc-node`) joined and sent audio →
LiveKit sent `room_started`, `participant_joined`, `track_published`, `track_unpublished`, `participant_left`,
`room_finished`, all signed and saved in `webhook_events`.

Next: lesson rooms (with bookings: student + tutor, join window, recording only with both consents) and
voice AI teacher rooms (an AI agent joins instead of a tutor).

## Jobs

```bash
npm run jobs   # every 5 min on the server (compose service `purge`): close finished lessons (completed / no-show / missed),
               # send emails and reminders, anonymise deleted accounts, delete old recordings and webhook events,
               # trim journals (consents 3 y after deletion, admin log 3 y, codes 90 d, ended sessions 30 d)
```

## AI

All model calls go through `AiGatewayService` (`src/modules/ai`): plan limits, personal data removed, a pseudonym
instead of the person, the answer checked against a schema, usage logged (tokens, cost in tiyn; never the text).
`AI_PROVIDER=fake` (default) answers locally. `anthropic` (official SDK, `AI_MODEL`, default `claude-opus-5-5`) needs
`ANTHROPIC_API_KEY` and `AI_EXTERNAL_APPROVED=true`; the config refuses to start without both (decision №4 first).

## Admin

**Website:** `/ru/admin` (or `/kk/admin`). Special access: the account needs the `admin` role **and** a fresh admin
session (given at login to admins, 12 hours, no sliding). Non-admins get 404; an older session gets `reauth_required`
(log out and in again). People, teachers (approve, subscriptions), lessons with payment marks, subscription payments
and a log of every admin action — including every look at one person's card (`admin_audit_log`). API: `/v1/admin/*`.

**Server command** (also logged):

Business model: tutors pay UiLearn 14 673 ₸/month; students pay tutors directly via Kaspi (vault `10 Бэкенд/09`).
Sign-in is by email only for now (`PHONE_AUTH=off`, the default; `tutors_only` / `everyone` turn SMS back on). Tutors sign up by email with `intent.role: tutor`.

```bash
npm run admin -- make-admin you@mail.kz                # give an account full admin access (then log in again)
npm run admin -- tutors                               # list: status, paid until, price, Kaspi set?
npm run admin -- make-tutor teacher@mail.kz            # existing account → teacher (applicant)
npm run admin -- approve +77011234567                 # show to students (also needs a paid subscription)
npm run admin -- suspend +77011234567
npm run admin -- trial   +77011234567 1               # one free month
npm run admin -- pay     +77011234567 1 14673 "Kaspi 12.01"   # record a payment; extends from the old end date
npm run admin -- test-lesson teacher@mail.kz student@mail.kz 5   # test the video room: lesson in 5 min, room opens now
```

On the server: `docker compose exec api node dist/scripts/admin.js tutors`.

## Tests

```bash
npm test          # 169 tests, no Docker needed
npm run typecheck
```

Tests run the real migrations and seed on an in-process Postgres ([PGlite](https://pglite.dev)) with an in-memory
key-value store and a fake clock, so time-based rules (code expiry, blocks, 60/180-day sessions, trial) are tested
without waiting.

## Layout

```
openapi/openapi.yaml      API contract (source of truth)
drizzle/                  SQL migrations (generated: npm run db:generate, after editing schema.ts)
src/config/               env validation (zod) and product rules (limits, timings)
src/common/               errors, CSRF guard, validation, rate limits, idempotency, helpers
src/infra/                database (Drizzle), Redis/in-memory key-value store, SMS/email senders
src/modules/<area>/       controllers and services: auth, me, legal, tariffs, b2b, health, video, webhooks
infra/                    local LiveKit config (development only)
src/seed/                 reference data: legal document versions, tariffs, limits
test/                     end-to-end and unit tests
```

## Conventions

- ESM, TypeScript strict. NestJS 12 is ESM-only.
- **Every constructor dependency uses `@Inject(TOKEN or Class)` explicitly.** The dev runner (tsx) and the test
  runner (Vitest) use esbuild, which does not emit decorator type metadata.
- Money is integer tenge; times are UTC; bilingual content is `{kk, ru}`; errors are stable codes.
- No secrets in git: `.env` is ignored, `.env.example` has fake values.
- Personal data stays out of logs: codes, tokens, passwords, full phones and emails are never logged.

## Not done yet (deliberately)

- Real SMS / email providers, captcha service, sales notification channel: interfaces exist
  (`src/infra/messaging`, `src/common/captcha.ts`), implementations log only.
- Redis cache for sessions (sessions are read from Postgres on each request; fine at this scale).
- Per-browser SMS limit (needs a device cookie, agreed with the Frontend chat).
- Companies and HR, billing. Data export is built on request (move to a background job + 24 h link when data grows).
- Course (modules → lessons → steps), chat with Асель, games and stories: next (vault `10 Бэкенд/12 План`).
