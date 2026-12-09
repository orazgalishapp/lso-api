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
