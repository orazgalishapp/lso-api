import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CONFIG } from '../src/common/tokens.js';
import type { AppConfig } from '../src/config/config.js';
import { aiUsage, consentDocuments, tariffLimits } from '../src/infra/db/schema.js';
import { AiGatewayService } from '../src/modules/ai/ai-gateway.service.js';
import type { AiJsonRequest, AiProvider } from '../src/modules/ai/ai-provider.js';
import { api, createTestApp, expectContract, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(() => t.close());

let n = 0;
async function student() {
  const c = api(t);
  const email = `club${++n}-${Date.now()}@mail.kz`;
  const s = await c.post('/v1/auth/email/signup', { email, password: 'Tau-Samal-2026', profile: profile({ displayName: 'Данияр Серікұлы' }) });
  const v = await c.post(`/v1/auth/challenges/${s.body.challengeId}/verify`, { code: lastCode(t.email, email) });
  const cookie = sessionCookie(v);
  return { c, userId: v.body.user.id as string, post: (p: string, b: unknown) => c.post(p, b, { cookie }) };
}
type Student = Awaited<ReturnType<typeof student>>;

async function allowAi(s: Student) {
  const [doc] = await t.db.select().from(consentDocuments).where(eq(consentDocuments.kind, 'ai_external_processing'));
  expect((await s.post('/v1/me/consents', { documents: [{ kind: 'ai_external_processing', version: doc!.version, granted: true }] })).status).toBe(200);
}

const ANSWER = {
  reply: { en: 'Nice! Why do you like Almaty?', ru: 'Здорово! Почему тебе нравится Алматы?', kk: 'Тамаша! Алматы саған неге ұнайды?' },
  fixed: 'I like Almaty because it has mountains.',
  fixes: [
    { wrong: 'I likes', right: 'I like', ru: 'После I глагол без -s.', kk: 'I-ден кейін етістік -s-сіз.' },
    { wrong: 'same', right: 'same', ru: 'одинаково', kk: 'бірдей' },
  ],
  emotion: 'happy',
  argument: false,
};

/** As if Claude were switched on: records what would leave the server. */
function realAi(answer: (req: AiJsonRequest) => unknown = () => ANSWER) {
  const gw = t.app.get(AiGatewayService);
  const old = gw.provider;
  const seen: AiJsonRequest[] = [];
  gw.provider = {
    name: 'anthropic',
    json: async (req) => (seen.push(req), { json: answer(req), model: 'claude-opus-5-5', inputTokens: 900, outputTokens: 200 }),
  } as AiProvider;
  return { seen, restore: () => void (gw.provider = old) };
}

const turn = (extra: Record<string, unknown> = {}) => ({
  topic: 'almaty-astana',
  partner: 'assel',
  mode: 'discuss',
  strict: 'balanced',
  history: [{ who: 'partner', text: 'Hi! Where do you live?' }],
  text: 'I likes Almaty, call me +7 701 123 45 67',
  ...extra,
});

describe('speaking club: the AI partner through the gateway', () => {
  it('needs a session: nobody else can spend the AI or voice budget', async () => {
    expect((await api(t).post('/v1/club/reply', turn())).status).toBe(401);
    expect((await api(t).post('/v1/club/tts', { partner: 'assel', text: 'Hello' })).status).toBe(401);
  });

  it('unknown topic or partner → 400', async () => {
    const s = await student();
    expect((await s.post('/v1/club/reply', turn({ topic: 'nope' }))).status).toBe(400);
    expect((await s.post('/v1/club/reply', turn({ partner: 'nobody' }))).status).toBe(400);
  });

  it('demo (local fake AI): the site answers with its rules, nothing is sent or counted', async () => {
    const s = await student();
    const r = await s.post('/v1/club/reply', turn());
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expectContract(r, 'post', '/v1/club/reply');
    expect(r.body).toEqual({ source: 'demo', note: 'demo' });
    expect(await t.db.select().from(aiUsage).where(eq(aiUsage.userId, s.userId))).toEqual([]);
  });

  it('real AI without consent: rules with note consent_required, nothing leaves the server', async () => {
    const ai = realAi();
    try {
      const s = await student();
      const r = await s.post('/v1/club/reply', turn());
      expect(r.body).toEqual({ source: 'demo', note: 'consent_required' });
      expect(ai.seen).toEqual([]);
    } finally {
      ai.restore();
    }
  });

  it('with consent: the partner answers, fixes are cleaned, contacts and the name never reach the AI, no text is stored', async () => {
    const ai = realAi();
    try {
      const s = await student();
      await allowAi(s);
      const r = await s.post('/v1/club/reply', turn());
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expectContract(r, 'post', '/v1/club/reply');
      expect(r.body).toMatchObject({
        source: 'ai',
        lines: [{ en: ANSWER.reply.en, ru: ANSWER.reply.ru, kk: ANSWER.reply.kk }],
        fixed: ANSWER.fixed,
        emotion: 'happy',
        argument: false,
        remaining: { used: 1 },
      });
      // «same → same» is not a fix.
      expect(r.body.fixes).toEqual([{ wrong: 'I likes', right: 'I like', why: { ru: ANSWER.fixes[0]!.ru, kk: ANSWER.fixes[0]!.kk } }]);

      const sent = ai.seen[0]!;
      expect(sent.task).toBe('club');
      expect(sent.effort).toBe('low');
      expect(sent.prompt).toContain('I likes Almaty');
      expect(sent.prompt).not.toContain('701');
      expect(sent.prompt).not.toContain('Данияр');
      expect(sent.pseudonym).toMatch(/^u_/);

      const [log] = await t.db.select().from(aiUsage).where(eq(aiUsage.userId, s.userId));
      expect(log).toMatchObject({ feature: 'club', ok: true });
      expect(JSON.stringify(log)).not.toContain('Almaty');
    } finally {
      ai.restore();
    }
  });

  it('daily limit from the tariff (club_turns_per_day): rules with note limit_reached and the numbers', async () => {
    const ai = realAi();
    const where = and(eq(tariffLimits.tariffCode, 'ai'), eq(tariffLimits.feature, 'club_turns_per_day'));
    const [row] = await t.db.select().from(tariffLimits).where(where);
    expect(row, 'seed has club_turns_per_day').toBeDefined();
    await t.db.update(tariffLimits).set({ value: 1 }).where(where);
    try {
      const s = await student();
      await allowAi(s);
      expect((await s.post('/v1/club/reply', turn())).body.source).toBe('ai');
      const over = await s.post('/v1/club/reply', turn());
      expect(over.status).toBe(200);
      expect(over.body).toEqual({ source: 'demo', note: 'limit_reached', remaining: { used: 1, max: 1 } });
      expect(ai.seen).toHaveLength(1);
    } finally {
      await t.db.update(tariffLimits).set({ value: row!.value }).where(where);
      ai.restore();
    }
  });

  it('a broken AI answer: rules with note ai_failed, logged as failed', async () => {
    const ai = realAi(() => ({ reply: { en: '' } }));
    try {
      const s = await student();
      await allowAi(s);
      expect((await s.post('/v1/club/reply', turn())).body).toEqual({ source: 'demo', note: 'ai_failed' });
      const [log] = await t.db.select().from(aiUsage).where(eq(aiUsage.userId, s.userId));
      expect(log).toMatchObject({ feature: 'club', ok: false, error: 'schema' });
    } finally {
      ai.restore();
    }
  });
});

describe('speaking club: partner voices', () => {
  it('no ElevenLabs key: 204 no_key (the site uses the browser voice)', async () => {
    const s = await student();
    const r = await s.post('/v1/club/tts', { partner: 'assel', text: 'Hello there!' });
    expect(r.status).toBe(204);
    expect(r.headers['x-tts-fallback']).toBe('no_key');
  });

  it('with a key: only the partner line goes out (contacts removed), the same line comes from memory', async () => {
    const config = t.app.get<AppConfig>(CONFIG);
    config.ELEVENLABS_API_KEY = 'test-key-1234567890';
    const calls: { url: string; body: { text: string } }[] = [];
    const real = globalThis.fetch;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (!url.startsWith('https://api.elevenlabs.io/')) return real(input, init);
      calls.push({ url, body: JSON.parse(String(init?.body)) });
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
    });
    try {
      const s = await student();
      const text = `Write to me at teacher${Date.now()}@mail.kz, okay?`;
      const r = await s.post('/v1/club/tts', { partner: 'assel', text });
      expect(r.status).toBe(200);
      expect(r.headers['content-type']).toContain('audio/mpeg');
      expect(calls).toHaveLength(1);
      expect(calls[0]!.body.text).not.toContain('@mail.kz');
      expect((await s.post('/v1/club/tts', { partner: 'assel', text })).status).toBe(200);
      expect(calls).toHaveLength(1);
      // A partner without a picked voice → browser voice; an unknown partner → 400.
      const none = await s.post('/v1/club/tts', { partner: 'magomed', text: 'Hi' });
      expect(none.status).toBe(204);
      expect(none.headers['x-tts-fallback']).toBe('no_voice');
      expect((await s.post('/v1/club/tts', { partner: 'nobody', text: 'Hi' })).status).toBe(400);
    } finally {
      spy.mockRestore();
      config.ELEVENLABS_API_KEY = undefined;
    }
  });

  it('Azure key: Azure is used first, Kazakh goes to a Kazakh voice, use is logged, the monthly cap stops it', async () => {
    const config = t.app.get<AppConfig>(CONFIG);
    config.AZURE_SPEECH_KEY = 'test-key-1234567890';
    config.AZURE_SPEECH_REGION = 'westeurope';
    config.ELEVENLABS_API_KEY = 'test-key-1234567890';
    const cap = config.AZURE_SPEECH_MONTHLY_CHARS;
    const sent: string[] = [];
    let status = 200;
    const real = globalThis.fetch;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      expect(url).not.toContain('elevenlabs');
      if (url !== 'https://westeurope.tts.speech.microsoft.com/cognitiveservices/v1') return real(input, init);
      sent.push(String(init?.body));
      return new Response(status === 200 ? new Uint8Array([1, 2, 3]) : null, { status });
    });
    try {
      const s = await student();
      const line = `Tom & <Ann> ${Date.now()}`;
      expect((await s.post('/v1/club/tts', { partner: 'assel', text: line })).status).toBe(200);
      expect(sent[0]).toContain('en-US-AvaMultilingualNeural');
      expect(sent[0]).toContain('Tom &amp; &lt;Ann&gt;');
      expect((await s.post('/v1/club/tts', { partner: 'assel', text: line })).status).toBe(200);
      expect(sent).toHaveLength(1);

      expect((await s.post('/v1/club/tts', { partner: 'assel', lang: 'kk', text: 'Сөйлемді айтыңыз: I like tea.' })).status).toBe(200);
      expect(sent[1]).toMatch(/kk-KZ-AigulNeural.*Сөйлемді айтыңыз:.*en-US-AvaMultilingualNeural.*I like tea\./);

      const [log] = await t.db.select().from(aiUsage).where(and(eq(aiUsage.userId, s.userId), eq(aiUsage.feature, 'voice')));
      expect(log).toMatchObject({ provider: 'azure', ok: true, costTiyn: 0 });

      status = 429;
      const busy = await s.post('/v1/club/tts', { partner: 'dmitry', text: 'Too many at once' });
      expect(busy.headers['x-tts-fallback']).toBe('az_429');
      config.AZURE_SPEECH_MONTHLY_CHARS = 1;
      const over = await s.post('/v1/club/tts', { partner: 'dmitry', text: 'Over the cap' });
      expect(over.status).toBe(204);
      expect(over.headers['x-tts-fallback']).toBe('month_limit');
      expect(sent).toHaveLength(3);
    } finally {
      spy.mockRestore();
      config.AZURE_SPEECH_KEY = undefined;
      config.AZURE_SPEECH_REGION = undefined;
      config.ELEVENLABS_API_KEY = undefined;
      config.AZURE_SPEECH_MONTHLY_CHARS = cap;
    }
  });
});
