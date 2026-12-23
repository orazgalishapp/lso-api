# lso-api production image. Built on the server by deploy/deploy.sh (see deploy/README.md).
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY scripts ./scripts
RUN npm run build && npm prune --omit=dev

FROM node:24-alpine AS run
WORKDIR /app
ENV NODE_ENV=production PORT=3001
RUN addgroup -S app && adduser -S app -G app
COPY --from=build --chown=app:app /app/node_modules ./node_modules
COPY --from=build --chown=app:app /app/dist ./dist
COPY --chown=app:app package.json ./
COPY --chown=app:app drizzle ./drizzle
# Common passwords refused at sign-up (PASSWORD_DENYLIST_PATH=/app/data/common-passwords.txt).
COPY --chown=app:app data ./data
# Recordings of lesson lines (volume voicedata): the folder must belong to app before the volume is mounted.
RUN mkdir -p /voice && chown app:app /voice
USER app
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:3001/health >/dev/null || exit 1
# Apply database migrations and load reference data (legal document versions, tariffs), then start.
# Both steps are idempotent: they skip what is already there.
CMD ["sh", "-c", "node dist/scripts/migrate.js && node dist/scripts/seed.js && exec node dist/src/main.js"]
