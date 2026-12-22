import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import type { INestApplication } from '@nestjs/common';
import { Ajv2020 } from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import request from 'supertest';
import { expect } from 'vitest';
import { parse as parseYaml } from 'yaml';
import type { AppDeps } from '../src/app.module.js';
import { createApp } from '../src/bootstrap.js';
import { DevCaptchaVerifier } from '../src/common/captcha.js';
import type { Clock } from '../src/common/clock.js';
import { loadConfig } from '../src/config/config.js';
import type { Db } from '../src/infra/db/db.js';
import * as schema from '../src/infra/db/schema.js';
import { MemoryKv } from '../src/infra/kv/memory-kv.js';
import type { LeadNotifier } from '../src/infra/messaging/lead-notifier.js';
import { OutboxSender } from '../src/infra/messaging/senders.js';
import { type TelegramClient, TelegramError, type TgKeyboard, type TgSendOptions } from '../src/infra/telegram/telegram-client.js';
import { seedReferenceData } from '../src/seed/seed.js';

export class FakeClock implements Clock {
  constructor(private t = new Date('2026-12-03T06:00:00Z').getTime()) {}
  now() {
    return new Date(this.t);
  }
  advance(sec: number) {
    this.t += sec * 1000;
  }
}

/** Keeps what the bot would send. `fail` makes every send throw it. */
/** Like Telegram, refuses a message whose HTML is broken; `text` is what the person reads. */
function readHtml(html: string): string {
  const open: string[] = [];
  const text = html.replace(/<(\/?)([a-z-]+)((?: [a-z-]+="[^"<>]*")*)>/g, (_m, close: string, tag: string) => {
    if (!['b', 'blockquote', 'tg-time'].includes(tag)) throw new TelegramError(400, `unsupported tag ${tag}`);
    if (!close) open.push(tag);
    else if (open.pop() !== tag) throw new TelegramError(400, `unexpected end tag ${tag}`);
    return tag === 'blockquote' ? '\n' : '';
  });
  if (open.length || /[<>]/.test(text) || /&(?!amp;|lt;|gt;)/.test(text)) throw new TelegramError(400, `can't parse entities: ${html}`);
  if (!text.trim()) throw new TelegramError(400, 'message text is empty');
  return text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/\n+/g, '\n').trim();
}

export class FakeTelegram implements TelegramClient {
  readonly sent: Array<{ id: number; chatId: string; text: string; html: string; keyboard: TgKeyboard; edited: boolean; effect?: string; photo?: string }> = [];
  readonly removed: Array<{ chatId: string; messageId: number }> = [];
  fail: Error | null = null;
  removeFails = false;
  private nextId = 100;
  async send(chatId: string, html: string, keyboard: TgKeyboard = [], opts: TgSendOptions = {}) {
    if (this.fail) throw this.fail;
    const id = this.nextId++;
    this.sent.push({ id, chatId, text: readHtml(html), html, keyboard, edited: false, ...opts });
    return id;
  }
  async remove(chatId: string, messageId: number) {
    if (this.removeFails) throw new TelegramError(400, "message can't be deleted");
    this.removed.push({ chatId, messageId });
  }
  async edit(chatId: string, messageId: number, html: string, keyboard: TgKeyboard = []) {
    this.sent.push({ id: messageId, chatId, text: readHtml(html), html, keyboard, edited: true });
  }
  async answerCallback() {}
  async setCommands() {}
  async updates() {
    return [];
  }
  get last() {
    return this.sent.at(-1)!;
  }
}

export interface TestApp {
  app: INestApplication;
  db: Db;
  clock: FakeClock;
  sms: OutboxSender;
  email: OutboxSender;
  telegram: FakeTelegram;
  leads: Array<{ id: string; companyName: string; teamSize: string }>;
  close(): Promise<void>;
}

export async function createTestApp(env: Record<string, string> = {}, opts: { telegram?: boolean } = {}): Promise<TestApp> {
  const pg = new PGlite({ extensions: { btree_gist } });
  const db = drizzle(pg, { schema }) as unknown as Db;
  await migrate(drizzle(pg), { migrationsFolder: 'drizzle' });
  await seedReferenceData(db);
  const clock = new FakeClock();
  const sms = new OutboxSender();
  const email = new OutboxSender();
  const telegram = new FakeTelegram();
  const leads: TestApp['leads'] = [];
  const leadNotifier: LeadNotifier = { newLead: async (l) => void leads.push(l) };
  const config = loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: 'pglite://memory',
    REDIS_URL: 'memory://',
    OTP_PEPPER: 'test-pepper-test-pepper-test-pepper-0000',
    ALLOWED_ORIGINS: 'http://localhost:3000',
    SESSION_COOKIE_SECURE: 'true',
    TRUST_PROXY: 'true',
    // Most tests make students by phone; the tutors-only rule has its own test.
    PHONE_AUTH: 'everyone',
    ...env,
  });
  const deps: AppDeps = {
    config,
    db,
    kv: new MemoryKv(clock),
    clock,
    sms,
    email,
    captcha: new DevCaptchaVerifier(true),
    leadNotifier,
    telegram: opts.telegram === false ? null : telegram,
  };
  const app = await createApp(deps, { logger: false });
  return {
    app,
    db,
    clock,
    sms,
    email,
    telegram,
    leads,
    close: async () => {
      await app.close();
      await pg.close();
    },
  };
}

// ---------------------------------------------------------------- HTTP helpers

let ipCounter = 1;
/** A fresh client IP, so per-IP limits from one test do not leak into another. */
export const freshIp = () => `10.0.${Math.floor(ipCounter / 250)}.${(ipCounter++ % 250) + 1}`;

export function api(t: TestApp, ip = freshIp()) {
  const server = t.app.getHttpServer();
  return {
    ip,
    get: (path: string, cookie?: string) => {
      const r = request(server).get(path).set('X-Forwarded-For', ip);
      return cookie ? r.set('Cookie', cookie) : r;
    },
    put: (path: string, body: unknown, opts: { cookie?: string; headers?: Record<string, string> } = {}) => {
      let r = request(server).put(path).set('X-Forwarded-For', ip).set('X-LSO-Client', 'web');
      if (opts.cookie) r = r.set('Cookie', opts.cookie);
      for (const [k, v] of Object.entries(opts.headers ?? {})) r = r.set(k, v);
      return r.send(body as object);
    },
    del: (path: string, cookie?: string) => {
      const r = request(server).delete(path).set('X-Forwarded-For', ip).set('X-LSO-Client', 'web');
      return cookie ? r.set('Cookie', cookie) : r;
    },
    post: (path: string, body?: unknown, opts: { cookie?: string; headers?: Record<string, string> } = {}) => {
      let r = request(server).post(path).set('X-Forwarded-For', ip).set('X-LSO-Client', 'web');
      if (opts.cookie) r = r.set('Cookie', opts.cookie);
      for (const [k, v] of Object.entries(opts.headers ?? {})) r = r.set(k, v);
      return body === undefined ? r : r.send(body as object);
    },
  };
}

/** "lso_session=…" from Set-Cookie, ready to send back. */
export function sessionCookie(res: request.Response): string {
  const raw = ([] as string[]).concat(res.headers['set-cookie'] ?? []).find((c) => c.startsWith('lso_session='));
  if (!raw) throw new Error('no session cookie');
  return raw.split(';')[0]!;
}

export function lastCode(outbox: OutboxSender, to: string): string {
  const msg = outbox.lastTo(to);
  if (!msg?.code) throw new Error(`no code sent to ${to}`);
  return msg.code;
}

// ---------------------------------------------------------------- contract check

const spec = parseYaml(readFileSync('openapi/openapi.yaml', 'utf8')) as Record<string, any>;
const addFormats = addFormatsModule as unknown as (a: Ajv2020) => void;
const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(spec, 'openapi.json');

const ptr = (parts: string[]) => parts.map((p) => p.replace(/~/g, '~0').replace(/\//g, '~1')).join('/');

/** Asserts that a response body matches the schema in openapi.yaml for that path, method and status. */
export function expectContract(res: request.Response, method: string, path: string) {
  const op = spec.paths?.[path]?.[method];
  if (!op) throw new Error(`no operation ${method} ${path} in openapi.yaml`);
  let response = op.responses?.[String(res.status)];
  if (!response) throw new Error(`status ${res.status} not documented for ${method} ${path}`);
  let base = ['paths', path, method, 'responses', String(res.status)];
  if (response.$ref) {
    const name = String(response.$ref).split('/').pop()!;
    response = spec.components.responses[name];
    base = ['components', 'responses', name];
  }
  if (!response.content) {
    expect(res.text ?? '').toBe('');
    return;
  }
  const validate = ajv.compile({ $ref: `openapi.json#/${ptr([...base, 'content', 'application/json', 'schema'])}` });
  const ok = validate(res.body);
  expect(ok, `${method.toUpperCase()} ${path} ${res.status}: ${JSON.stringify(validate.errors, null, 1)}\nbody: ${JSON.stringify(res.body)}`).toBe(true);
}

// ---------------------------------------------------------------- test data

export const DOCS = [
  { kind: 'personal_data', version: '2026-12-01' },
  { kind: 'offer', version: '2026-12-01' },
  { kind: 'rules', version: '2026-12-01' },
];

let phoneCounter = 1000000;
/** Unique Kcell-style mobile number. */
export const freshPhone = () => `+7701${phoneCounter++}`;
let emailCounter = 1;
export const freshEmail = () => `user${emailCounter++}@example.kz`;

export function profile(over: Record<string, unknown> = {}) {
  return {
    displayName: 'Айгерим',
    birthDate: '1995-04-21',
    explainLang: 'kk',
    uiLang: 'kk',
    acceptedDocuments: DOCS,
    marketingOptIn: false,
    ...over,
  };
}
