# Публикация UiLearn на сервере PS Cloud (uilearn.kz)

Один сервер в PS Cloud: сайт (Next.js), API (NestJS) и Caddy (HTTPS) в Docker.
База PostgreSQL 16 и KeyDB — управляемые сервисы PS, сервер ходит к ним по внутренней сети.
На сервер попадает **только закоммиченный код** обоих проектов.

## Режим «закрытая бета»
Настоящие SMS, почта и видео ещё не подключены, поэтому API работает в тестовом режиме
(код входа показывается на экране) и **весь сайт закрыт паролем**. Пускать только приглашённых.
Перед открытием: подключить SMS/почту/LiveKit, поставить `NODE_ENV=production`, `DEV_SHOW_CODES=false`, `ACCESS=open`.

## Один раз
1. В PS: сеть + роутер, сервер Ubuntu 24.04 (2 vCPU / 4 ГБ / 40 ГБ) с SSH-ключом `~/.ssh/id_ed25519.pub`,
   публичный IP; PostgreSQL 16 (расширение `vector`) и KeyDB в той же сети.
2. `./deploy/deploy.sh root@IP --setup` — настроит сервер. В первый раз остановится и попросит заполнить
   `/opt/uilearn/deploy/.env.api` (адреса и пароли базы и KeyDB — их вносит владелец, не в чат).
3. Снова `./deploy/deploy.sh root@IP`. Сайт откроется на `http://IP` с паролем (`/root/site-password.txt` на сервере).
4. DNS в PS (зона uilearn.kz): A-записи `@` и `www` → IP. Затем на сервере в `.env`:
   `SITE_ADDRESS=uilearn.kz, www.uilearn.kz` и ещё раз deploy — Caddy сам получит сертификат HTTPS.

## Обновление
`./deploy/deploy.sh root@IP` — 3–8 минут.

## Если что-то не так
`ssh root@IP "cd /opt/uilearn/deploy && docker compose ps && docker compose logs --tail 80"`

## Защита сервера — что сделано (чек-лист)

- [x] Вход по SSH только по ключу, firewall (22, 80, 443, 7881, 7882/udp), fail2ban, автообновления — `setup-server.sh`.
- [x] HTTPS с автопродлением; заголовки: HSTS, nosniff, X-Frame-Options DENY, Referrer-Policy, Permissions-Policy (камера/микрофон только наши), COOP — `Caddyfile`.
- [x] API и база не видны снаружи (только внутри Docker); пароль на сайт в бете.
- [x] `TRUST_PROXY` — API верит только адресу от Caddy (для лимитов по IP).
- [x] Частые пароли запрещены (`data/common-passwords.txt`, 38 тыс., лицензия MIT в `data/SECLISTS-LICENSE`).
- [x] В логах нет кодов, адресов почты и телефонов (проверено тестом `test/hardening.test.ts`).
- [x] Лимиты памяти у каждого контейнера (`mem_limit` в `compose.yaml`); пул соединений с базой `DB_POOL_MAX`, таймаут 5 с.
- [x] Мягкая остановка (SIGTERM): API дописывает начатые запросы и закрывает базу.
- [x] `/health` проверяет базу, KeyDB и LiveKit; `https://uilearn.kz/healthz` — для внешнего мониторинга без пароля.
- [x] Резервные копии: каждую ночь на сервере (14 штук) + **зашифрованная копия вне сервера** (S3, 30 дневных + 12 месячных) — `backup-offsite.sh`. Проверка восстановления раз в месяц — `restore-test.sh`.
- [x] Оповещения в Telegram: сайт упал, контейнер остановился, диск > 80 %, нет свежей копии — `monitor.sh`.
- [ ] Хранилище S3 в Казахстане: заказать (PS Object Storage), потом `set-backup-storage.sh`.
- [ ] Бот в Telegram для оповещений: создать, потом `set-telegram.sh`. **Отдельный бот**, не `@uiLearn_bot`.
- [ ] Бот UiLearn для учеников и преподавателей: `set-telegram-bot.sh` (токен вводится на сервере, не в чате и не в git). Сначала юрист проверяет текст согласия `telegram_link`.
- [ ] Голос Асель и собеседников (Azure): `set-azure-voice.sh` (ключ вводится на сервере, не в чате и не в git). Бесплатно до 500 000 знаков в месяц, дальше — голос браузера.
- [ ] Русский голос Асель в уроках (ElevenLabs, Elena Gromova): нужен платный план, затем `set-elevenlabs-voice.sh`. Готовые строки уроков записываются один раз (том `voicedata`), английские слова читает Azure.
- [ ] Вход одним нажатием из бота: в @BotFather → `/setdomain` → @uiLearn_bot → `uilearn.kz`. Без этого кнопка «Войти на урок» работает как обычная ссылка.
- [ ] Почта SMTP: пароль через `set-smtp-password.sh`.
- [ ] ИИ-учитель (Claude): ключ через `set-ai-key.sh` — только после текста «Использование ИИ» от юриста.

## Ваши шаги (по одной команде; секреты вводите только на сервере)

```
ssh -t root@YOUR_SERVER_IP /opt/uilearn/deploy/set-smtp-password.sh
ssh -t root@YOUR_SERVER_IP /opt/uilearn/deploy/set-ai-key.sh
ssh -t root@YOUR_SERVER_IP /opt/uilearn/deploy/set-backup-storage.sh
ssh -t root@YOUR_SERVER_IP /opt/uilearn/deploy/set-telegram.sh
ssh root@YOUR_SERVER_IP /opt/uilearn/deploy/restore-test.sh
```

После `set-backup-storage.sh` обязательно сохраните ключ расшифровки (`/root/backup-age.key`) в менеджер паролей — без него копии не открыть.

## Записи уроков в S3 (когда включим запись)

В `.env.api` на сервере: `RECORDINGS_STORAGE=s3`, `S3_ENDPOINT`, `S3_RECORDINGS_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (отдельный бакет, не тот, что для копий). Видео отдаётся по ссылке на 10 минут; файлы удаляются через `RULES.recordings.keepDays`.

## Открытие беты для всех — переключатели

1. `ACCESS=open` в `/opt/uilearn/deploy/.env` (снять пароль сайта) и убрать `X-Robots-Tag noindex` в `Caddyfile`.
2. В `.env.api`: `NODE_ENV=production`, `DEV_SHOW_CODES=false` (иначе API не запустится — так задумано).
3. Почта работает (`EMAIL_PROVIDER=smtp`, пароль задан) — проверить письмо с кодом себе.
4. Копии вне сервера настроены, `restore-test.sh` прошёл.
5. Telegram-оповещения включены (`monitor.sh --test` пришло).
6. Документы (оферта, политика) — финальные версии от юриста опубликованы: `node dist/scripts/admin.js publish-documents <версия>`.
7. Решения из «05 Решения на выбор» по возрасту и ИИ приняты.
