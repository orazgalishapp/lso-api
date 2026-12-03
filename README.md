# lso-api

Backend for LSO English: a NestJS modular monolith on PostgreSQL 16 (+ pgvector) and Redis, hosted in Kazakhstan.

Product and design docs (Russian) live in the Obsidian vault, folder `10 Бэкенд/`:
data model, accounts and sign-in, API rules, first endpoints, open decisions.

## What is implemented (step 4)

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
| Tariffs | `GET /v1/tariffs` |
| B2B requests | `POST /v1/b2b-leads` |
| Health (not in the public contract) | `GET /health` |

The contract is [`openapi/openapi.yaml`](openapi/openapi.yaml). **Change it first, then the code.**
The tests validate every response against it, and check that the error-code list matches `src/common/errors.ts`.

## Run locally

Needs Node 24 and Docker (on a Mac: [OrbStack](https://orbstack.dev)). Compose runs PostgreSQL 16 + pgvector and
KeyDB, the Redis-compatible store PS Cloud offers. Use only Redis 6 commands (no `EXPIRE … NX`, etc.).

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

## Jobs

```bash
npm run jobs:purge   # anonymise accounts whose 30-day deletion period is over; run hourly
```

## Tests

```bash
npm test          # 83 tests, no Docker needed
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
src/modules/<area>/       controllers and services: auth, me, legal, tariffs, b2b, health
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
- Full common-password list: set `PASSWORD_DENYLIST_PATH` to a ~100k-line file.
- Companies and HR, billing. Data export is built on request (move to a background job + 24 h link when data grows).
- Behind the Next.js proxy, set `TRUST_PROXY` so client IPs (used for rate limits) are correct.
