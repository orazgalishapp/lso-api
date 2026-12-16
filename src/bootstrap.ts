import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import { AppModule, type AppDeps } from './app.module.js';
import { requestId } from './common/request-id.middleware.js';

/** Builds a configured (not yet listening) app. Used by main.ts and by the tests. */
export async function createApp(deps: AppDeps, opts: { logger?: false } = {}) {
  const app = await NestFactory.create<NestExpressApplication>(AppModule.forRoot(deps), {
    bodyParser: false,
    // Webhooks are signed over the exact bytes, so keep them (req.rawBody).
    rawBody: true,
    ...(opts.logger === false ? { logger: false } : {}),
  });
  const trust = deps.config.TRUST_PROXY;
  app.set('trust proxy', /^\d+$/.test(trust) ? Number(trust) : trust === 'true' ? true : trust === 'false' ? false : trust);
  app.disable('x-powered-by');
  app.use(requestId);
  // LiveKit sends webhooks as application/webhook+json.
  app.useBodyParser('json', { limit: '1mb', type: ['application/json', 'application/webhook+json'] });
  // Study-set pictures are sent as the raw request body (checked again by their first bytes).
  app.useBodyParser('raw', { limit: '1mb', type: ['image/jpeg', 'image/png', 'image/webp'] });
  app.use(cookieParser());
  app.enableShutdownHooks();
  await app.init();
  return app;
}
