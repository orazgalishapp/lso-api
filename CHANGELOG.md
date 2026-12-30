# Changelog

One line per change, newest last. Details: `git log`, and the vault folder `10 Бэкенд/`.

- 2026-12-03 `ced2ae3` Sign-in (phone/email codes, passwords), `/v1/me`, legal documents, tariffs, B2B leads.
- 2026-12-03 `c6bd3f5` Active sessions and "log out everywhere"; KV works on KeyDB (Redis 6).
- 2026-12-03 `3dd109f` Onboarding questionnaire.
- 2026-12-03 `1b42477` Account deletion (30-day grace), fresh-code reauth, "download my data".
- 2026-12-03 `e2eae8d` LiveKit video: device-check room, signed webhooks.
- 2026-12-09 `4b575e4` Deploy kit for uilearn.kz on PS Cloud (closed beta).
- 2026-12-09 `0d8a602` Tutors, lesson booking, lesson plans, schedule, recordings, SMTP email.
- 2026-12-09 `ae83dfd` Reference data loaded on every API start.
- 2026-12-11 `39197b3` Tutor subscription (14 673 ₸/month), Kaspi payment details, SMS sign-up for tutors only.
- 2026-12-11 `8b154a9` Email-only sign-in, `make-tutor` command, LiveKit server in the deploy kit.
- 2026-12-11 `101cd58` Admin area with action log, `make-admin` command.
- 2026-12-12 `e5858cf` `test-lesson` admin command for trying the video room.
- 2026-12-12 Script to set the SMTP password on the server; this changelog.
- 2026-12-12 `8251bd0` Lawyer tasks Б1–Б9: complaints, my consents, invite links, lesson outcomes (no-show), refunds, document check, retention.
- 2026-12-12 `2908818` Email notifications and reminders; tutor subscription reminders; lapsed tutor leaves the catalogue.
- 2026-12-12 `cc66c64` Encrypted off-site backups, monthly restore test, Telegram alerts, S3 recordings, security headers, common passwords.
- 2026-12-12 `85b846f` Admin: cancel a lesson, consent history, data requests, delete on request, view as user, before/after in the log.
- 2026-12-12 `a9d9274` AI gateway and AI lesson builder (fake AI until decision №4).
- 2026-12-12 `df69df7` Level test, my words, my mistakes, progress, plan limits in one place.
- 2026-12-12 Decisions 1B and 4A: real AI only after the `ai_external_processing` consent; sign-up from 16 (`under_16`). API 0.18.0.
- 2026-12-18 Admin «Аналитика»: site visits, time on pages, scroll, clicks, exits and next pages, sources, devices, funnel, weekly retention, learning, running costs (`platform_expenses`) vs income; collector `POST /v1/analytics/events` (no IP, no cookie); ElevenLabs voice use logged; raw events kept 400 days; migration 0025.
- 2026-12-18 Analytics «Вживую» (`GET /v1/admin/analytics/live`: who is on the site, live feed, sign-ups/bookings/payments, views per minute) and what each source/campaign brings (visitors → sign-ups → lessons → paid, traced through the browser people sign in on).
- 2026-12-22 Telegram bot for students and teachers: linking from settings with the `telegram_link` consent, profile card, next lessons, lesson messages (email when Telegram did not deliver); languages the student speaks (`/v1/me/languages`). Off until `deploy/set-telegram-bot.sh`. API 0.31.0.
- 2026-12-22 Telegram bot, lesson desk: today and week with an entry button for every lesson, cancelling; teachers also get their students, days off and «suggest a lesson» (`lesson_offers`: nothing is booked until the student accepts in the bot or on the site, `/v1/lesson-offers`). Migration 0031. API 0.32.0.
- 2026-12-22 Telegram bot, new look and lesson-time buttons: coloured buttons, framed times with a live countdown, one message per lesson, welcome picture, confetti when a lesson is booked; «Опоздаю», «Буду / Не смогу», «уже в комнате» at once, stars and homework after the lesson, «same time next week» for the teacher; «Войти на урок» signs the person in (`/v1/telegram/enter`, needs `/setdomain uilearn.kz` in @BotFather). Migration 0032. API 0.33.0.
- 2026-12-23 Azure voices: `POST /v1/club/tts` uses Azure AI Speech when `AZURE_SPEECH_KEY` + `AZURE_SPEECH_REGION` are set (then ElevenLabs, then the browser voice); `lang` ru/kk for Асель in lessons; monthly cap `AZURE_SPEECH_MONTHLY_CHARS` (default = free 500,000). Key: `deploy/set-azure-voice.sh`.
- 2026-12-23 Асель's Russian in lessons by ElevenLabs (Elena Gromova) when both voice keys are set: Russian pieces from ElevenLabs, English from Azure, joined into one MP3; Azure reads the whole line if ElevenLabs cannot. `lesson: true` lines are recorded once on disk (`VOICE_STORE_DIR`, volume `voicedata`); cap `ELEVENLABS_RU_MONTHLY_CHARS`. Key: `deploy/set-elevenlabs-voice.sh`. All lines at once: `scripts/record-voices.ts` (`data/lesson-lines-ru.json`).
- 2026-12-23 Speaking club: seven partners with natural Azure HD voices (Emma, Ava, Jenny, Serena, Andrew, Brian, Adam); the partners with accents are hidden, not deleted; Azure is asked once more when the network fails.
- 2026-12-23 Sets of lessons with Асель for students: 3 / 6 / 9 / 12 lessons for 3,990 / 6,990 / 8,990 / 10,690 ₸ with 1–4 club passes, 30 days. The student picks a set, pays by the school's Kaspi link or QR with a personal code, presses «Я оплатил» (`/v1/me/plan/order`), an admin finds the code in Kaspi and confirms (`/v1/admin/plan-orders`). A lesson is taken from the set when Асель answers; opening the same lesson again within 48 hours is free. Access pauses by itself when the lessons or the days run out; nothing is charged automatically. Reminders by email and Telegram (9:00–21:00 Almaty only; one more 3 days after the lessons run out, then silence), refunds. The free plan no longer includes a daily lesson with Асель, and while the sets are on sale a club talk with AI needs a pass. Offered only with `STUDENT_PLAN=on` and `KASPI_PAY_URL`. Migration 0033. API 0.34.0.
- 2026-12-29 Optional courses next to the levels (`EXTRA_COURSES`, `extras` in `GET /v1/course/me`): never part of the automatic path, lessons do not move the student off their level. First one: English for Work, 12 lessons. API 0.35.0.
- 2026-12-30 Admin (API 0.35.1): `GET /v1/admin/audit-log?changes=1` leaves out card views; `GET /v1/admin/tutors` returns the real roles. Site: roles as switches, «Главная» with what waits for the admin, plain words instead of codes.
- 2026-12-30 The course level comes only from the level test (or «from zero») and the lessons with a tutor: `PUT /v1/me/course` removed, `course.basis` + `testLevel` in `GET /v1/course/me`. API 0.36.0.
- 2026-12-30 Telegram bot: students and tutors write to each other through the bot (`/write`, «Написать…», «Ответить»), first names only, contacts refused, text not stored.
- 2026-12-30 Ready stories follow the grammar the student typed: 16 grammar topics (10 new stories), nearest level, then format; no story on the topic → `422 no_ready_story` instead of a story on another rule. API 0.37.0.
