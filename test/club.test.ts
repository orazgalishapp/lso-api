import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CONFIG } from '../src/common/tokens.js';
import type { AppConfig } from '../src/config/config.js';
import { aiUsage, consentDocuments, tariffLimits } from '../src/infra/db/schema.js';
import { AiGatewayService } from '../src/modules/ai/ai-gateway.service.js';
import type { AiJsonRequest, AiProvider } from '../src/modules/ai/ai-provider.js';
import { ClubService } from '../src/modules/content/club.service.js';
import { partners } from '../src/modules/content/kit/club/partners.js';
import { mp3Frames, VoiceStore } from '../src/modules/content/lesson-voice.js';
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
      // Owner's rules (2026-12-23): help when the student is lost, never leave the topic, no ready-made replies.
      expect(sent.system).toContain('do NOT move on and do NOT ask a new question');
      expect(sent.system).toContain('Never change the topic yourself, and never follow the student to another one');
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

  it('club partners speak with HD voices (no rate or pitch), and a failed name lookup is tried once more', async () => {
    const config = t.app.get<AppConfig>(CONFIG);
    config.AZURE_SPEECH_KEY = 'test-key-1234567890';
    config.AZURE_SPEECH_REGION = 'westeurope';
    const sent: string[] = [];
    let failures = 0;
    const real = globalThis.fetch;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (!String(input).includes('.tts.speech.microsoft.com/')) return real(input, init);
      sent.push(String(init?.body));
      if (failures-- > 0) throw new TypeError('fetch failed');
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    });
    try {
      const s = await student();
      const club = partners.filter((p) => !p.hidden);
      expect(club.map((p) => p.name.en)).toEqual(['Emma', 'Ava', 'Jenny', 'Serena', 'Andrew', 'Brian', 'Adam']);
      for (const p of club) {
        expect((await s.post('/v1/club/tts', { partner: p.id, text: `Hello from ${p.id}`, slow: true })).status).toBe(200);
        expect(sent.at(-1)).toContain(`<voice name="en-US-${p.name.en}:DragonHDLatestNeural">Hello from`);
        expect(sent.at(-1)).not.toContain('prosody');
      }
      const before = sent.length;
      failures = 1;
      expect((await s.post('/v1/club/tts', { partner: 'adam', text: 'Once more' })).status).toBe(200);
      expect(sent).toHaveLength(before + 2);
      failures = 5;
      expect((await s.post('/v1/club/tts', { partner: 'adam', text: 'Still no network' })).headers['x-tts-fallback']).toBe('az_failed');
      expect(sent).toHaveLength(before + 4);
    } finally {
      spy.mockRestore();
      config.AZURE_SPEECH_KEY = undefined;
      config.AZURE_SPEECH_REGION = undefined;
    }
  });

  it("Асель's Russian: ElevenLabs for Russian, Azure for English, one sound; recorded once; Azure alone if ElevenLabs refuses", async () => {
    const config = t.app.get<AppConfig>(CONFIG);
    config.AZURE_SPEECH_KEY = 'test-key-1234567890';
    config.AZURE_SPEECH_REGION = 'westeurope';
    config.ELEVENLABS_API_KEY = 'test-key-1234567890';
    const club = t.app.get(ClubService) as unknown as { voiceStore: VoiceStore; voiceCache: Map<string, Buffer>; russianPausedUntil: number };
    const memoryOnly = club.voiceStore;
    const dir = await mkdtemp(join(tmpdir(), 'voice-'));
    club.voiceStore = new VoiceStore(dir);
    const eleven: { url: string; body: { text: string; next_text?: string } }[] = [];
    const azure: string[] = [];
    let elevenStatus = 200;
    const real = globalThis.fetch;
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.startsWith('https://api.elevenlabs.io/')) {
        eleven.push({ url, body: JSON.parse(String(init?.body)) });
        return new Response(elevenStatus === 200 ? new Uint8Array([1, 1]) : null, { status: elevenStatus });
      }
      if (!url.includes('.tts.speech.microsoft.com/')) return real(input, init);
      azure.push(String(init?.body));
      return new Response(new Uint8Array([2, 2]), { status: 200 });
    });
    const say = (s: Awaited<ReturnType<typeof student>>, text: string, more = {}) => s.post('/v1/club/tts', { partner: 'assel', lang: 'ru', text, ...more });
    try {
      const s = await student();
      const line = 'Мы используем Present Simple. Попробуйте!';
      expect((await say(s, line, { lesson: true })).status).toBe(200);
      expect(eleven.map((c) => c.body.text)).toEqual(['Мы используем', 'Попробуйте!']);
      expect(eleven[0]!.url).toContain('/0ArNnoIAWKlT4WweaVMY?output_format=mp3_24000_48');
      expect(eleven[0]!.body.next_text).toBe('Present Simple.');
      expect(azure).toHaveLength(1);
      expect(azure[0]).toContain('en-US-AvaMultilingualNeural');
      expect([...[...club.voiceCache.values()].at(-1)!]).toEqual([1, 1, 2, 2, 1, 1]);

      // After a restart (memory empty) the lesson line comes from the disk; a chat line is never written there.
      club.voiceCache.clear();
      expect((await say(s, line, { lesson: true })).status).toBe(200);
      expect(eleven).toHaveLength(2);
      expect(await readdir(dir)).toHaveLength(3);
      expect((await say(s, 'Это из чата.')).status).toBe(200);
      expect(eleven).toHaveLength(3);
      expect(await readdir(dir)).toHaveLength(3);

      // Recording in advance: what is kept is not bought again, `check` only looks.
      const rec = t.app.get(ClubService);
      expect(await rec.recordLine(s.userId, line)).toBe('kept');
      expect(await rec.recordLine(s.userId, 'Скажите это вслух.', true)).toBe('missing');
      expect(eleven).toHaveLength(3);
      expect(await rec.recordLine(s.userId, 'Скажите это вслух.')).toBe('recorded');
      expect(await rec.recordLine(s.userId, 'Скажите это вслух.', true)).toBe('kept');
      expect(eleven.pop()!.body.text).toBe('Скажите это вслух.');

      // Kazakh, English and the partners do not go to ElevenLabs.
      await say(s, 'Сөйлемді айтыңыз.', { lang: 'kk' });
      await say(s, 'Hello again!', { lang: 'en' });
      await s.post('/v1/club/tts', { partner: 'dmitry', lang: 'ru', text: 'Привет!' });
      expect(eleven).toHaveLength(3);

      // Plan or quota problem: Azure reads the whole line, and ElevenLabs is not asked again for a while.
      elevenStatus = 402;
      expect((await say(s, 'Новая строка один.')).status).toBe(200);
      expect(azure.at(-1)).toContain('Новая строка один.');
      expect((await say(s, 'Новая строка два.')).status).toBe(200);
      expect(eleven).toHaveLength(4);

      // The monthly cap for ElevenLabs.
      club.russianPausedUntil = 0;
      elevenStatus = 200;
      const cap = config.ELEVENLABS_RU_MONTHLY_CHARS;
      config.ELEVENLABS_RU_MONTHLY_CHARS = 1;
      expect((await say(s, 'Новая строка три.')).status).toBe(200);
      config.ELEVENLABS_RU_MONTHLY_CHARS = cap;
      expect(eleven).toHaveLength(4);
      // Azure's stand-in from memory does not block the better voice once it works again.
      expect((await say(s, 'Новая строка три.')).status).toBe(200);
      expect(eleven).toHaveLength(5);
    } finally {
      spy.mockRestore();
      club.voiceStore = memoryOnly;
      club.russianPausedUntil = 0;
      config.AZURE_SPEECH_KEY = undefined;
      config.AZURE_SPEECH_REGION = undefined;
      config.ELEVENLABS_API_KEY = undefined;
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('joining: the tag and the length frame of an ElevenLabs piece are cut off, plain sound is left alone', () => {
    const tag = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 2, 9, 9]);
    const info = Buffer.alloc(192);
    info.set([0xff, 0xf3, 0x84, 0xc0]);
    info.write('Info', 13, 'latin1');
    const sound = Buffer.from([0xff, 0xf3, 0x64, 0xc0, 5, 6, 7]);
    expect(mp3Frames(Buffer.concat([tag, info, sound]))).toEqual(sound);
    expect(mp3Frames(sound)).toEqual(sound);
  });
});
