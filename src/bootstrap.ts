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
    ...(opts.logger === false ? { logger: false } : {}),
  });
  const trust = deps.config.TRUST_PROXY;
  app.set('trust proxy', /^\d+$/.test(trust) ? Number(trust) : trust === 'true' ? true : trust === 'false' ? false : trust);
  app.disable('x-powered-by');
  app.use(requestId);
  app.useBodyParser('json', { limit: '1mb' });
  app.use(cookieParser());
  app.enableShutdownHooks();
  await app.init();
  return app;
}
