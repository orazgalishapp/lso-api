import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aiUsage, consentDocuments, courseSteps } from '../src/infra/db/schema.js';
import { AiGatewayService } from '../src/modules/ai/ai-gateway.service.js';
import { type AiJsonRequest, type AiProvider, systemText } from '../src/modules/ai/ai-provider.js';
import { api, createTestApp, expectContract, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(() => t.close());

let n = 0;
async function student() {
  const c = api(t);
  const email = `lessonchat${++n}-${Date.now()}@mail.kz`;
  const s = await c.post('/v1/auth/email/signup', { email, password: 'Tau-Samal-2026', profile: profile({ displayName: 'Данияр Серікұлы' }) });
  const v = await c.post(`/v1/auth/challenges/${s.body.challengeId}/verify`, { code: lastCode(t.email, email) });
  const cookie = sessionCookie(v);
  return {
    userId: v.body.user.id as string,
    cookie,
    post: (p: string, b: unknown) => c.post(p, b, { cookie }),
    put: (p: string, b: unknown) => c.put(p, b, { cookie }),
  };
}
type Student = Awaited<ReturnType<typeof student>>;

async function allowAi(s: Student) {
  const [doc] = await t.db.select().from(consentDocuments).where(eq(consentDocuments.kind, 'ai_external_processing'));
  expect((await s.post('/v1/me/consents', { documents: [{ kind: 'ai_external_processing', version: doc!.version, granted: true }] })).status).toBe(200);
}

const OPEN = { say: 'Здравствуйте! Я Асель, ИИ-учитель английского. Как вы?', fixes: [], stage: 'setup', done: false, endReason: 'none' };

function realAi(answer: (req: AiJsonRequest) => unknown = () => OPEN) {
  const gw = t.app.get(AiGatewayService);
  const old = gw.provider;
  const seen: AiJsonRequest[] = [];
  gw.provider = {
    name: 'anthropic',
    json: async (req) => (seen.push(req), { json: answer(req), model: 'claude-opus-5-5', inputTokens: 900, outputTokens: 120 }),
  } as AiProvider;
  return { seen, restore: () => void (gw.provider = old) };
}

const PATH = '/v1/course/me/lessons/EL-02-02/turn';

describe('lesson chat: Асель teaches a course lesson through the AI gateway', () => {
  it('needs a session; unknown lesson → 404; a reply without text → 400', async () => {
    expect((await api(t).post(PATH, {})).status).toBe(401);
    const s = await student();
    expect((await s.post('/v1/course/me/lessons/NOPE-1/turn', {})).status).toBe(404);
    expect((await s.post(PATH, { history: [{ who: 'assel', text: 'Hi' }] })).status).toBe(400);
  });

  it('demo (no real AI on the server) and no consent: the site keeps the scripted board, nothing is sent', async () => {
    const s = await student();
    const st = await api(t).get('/v1/course/me/lesson-chat', s.cookie);
    expectContract(st, 'get', '/v1/course/me/lesson-chat');
    expect(st.body.ai).toBe('fake');
    const r = await s.post(PATH, {});
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expectContract(r, 'post', '/v1/course/me/lessons/{lessonId}/turn');
    expect(r.body).toEqual({ source: 'demo', note: 'demo' });
    const ai = realAi();
    try {
      expect((await api(t).get('/v1/course/me/lesson-chat', s.cookie)).body.ai).toBe('consent_required');
      expect((await s.post(PATH, {})).body).toEqual({ source: 'demo', note: 'consent_required' });
      expect(ai.seen).toEqual([]);
    } finally {
      ai.restore();
    }
  });

  it('with consent: opening turn, then a reply with fixes; instructions + lesson + brief sent, name and contacts never; one session counted', async () => {
    const s = await student();
    await allowAi(s);
    await s.put('/v1/me/onboarding', { interests: ['football'], interestsOther: 'Formula 1' });
    const ai = realAi((req) =>
      req.prompt.includes('new message')
        ? { say: 'Great! Do you like football?', fixes: [{ wrong: 'I likes', right: 'I like', why: 'После I глагол без -s.' }, { wrong: 'ok', right: 'ok', why: '' }], stage: 'teach', done: false, endReason: 'none' }
        : OPEN,
    );
    try {
      const open = await s.post(PATH, {});
      expect(open.status, JSON.stringify(open.body)).toBe(200);
      expectContract(open, 'post', '/v1/course/me/lessons/{lessonId}/turn');
      expect(open.body).toMatchObject({ source: 'ai', say: OPEN.say, stage: 'setup', done: false, topic: null });

      const r = await s.post(PATH, { history: [{ who: 'assel', text: OPEN.say }], text: 'I likes football, my number +7 701 123 45 67' });
      expect(r.body.fixes).toEqual([{ wrong: 'I likes', right: 'I like', why: 'После I глагол без -s.' }]);

      const [first, second] = ai.seen;
      expect(first!.task).toBe('chat');
      expect(second!.task).toBe('chat_extra');
      expect(second!.effort).toBe('low');
      const sys = systemText(first!.system);
      expect(Array.isArray(first!.system) && first!.system.every((b) => b.cache)).toBe(true);
      expect(sys).toContain('Your name is Әсель**'); // the test student explains in Kazakh
      expect(sys).toContain('Do You Like Football?'); // the lesson JSON
      expect(sys).toContain('"interests":["football"]');
      expect(sys).toContain('You may NOT change'); // the shared adaptation rule
      expect(sys).not.toMatch(/\{\{\w+\}\}/); // every blank filled
      expect(sys + second!.prompt).not.toContain('Данияр');
      expect(second!.prompt).toContain('I likes football');
      expect(second!.prompt).not.toContain('701');

      const logs = await t.db.select().from(aiUsage).where(eq(aiUsage.userId, s.userId));
      expect(logs.map((l) => l.feature).sort()).toEqual(['chat', 'chat_extra']);
      expect(JSON.stringify(logs)).not.toContain('football');
    } finally {
      ai.restore();
    }
  });

  it('from Intermediate up Асель is told to speak only English; Elementary keeps the student\'s language', async () => {
    const s = await student();
    await allowAi(s);
    const ai = realAi();
    try {
      for (const id of ['IN-00-02', 'UP-05-02', 'AD-04-02', 'EL-02-02']) expect((await s.post(`/v1/course/me/lessons/${id}/turn`, {})).body.source, id).toBe('ai');
      const [inter, upper, adv, el] = ai.seen.map((r) => systemText(r.system));
      for (const sys of [inter!, upper!, adv!]) {
        expect(sys).toContain('Your name is Assel**');
        expect(sys).toContain('native language is **English**');
        expect(sys.trimEnd()).toMatch(/## ENGLISH ONLY AT THIS LEVEL[\s\S]*use the language the student is writing in\.$/);
        expect(sys).not.toMatch(/\{\{\w+\}\}/);
      }
      expect(el).toContain('native language is **Kazakh**');
      expect(el).not.toContain('ENGLISH ONLY AT THIS LEVEL');
    } finally {
      ai.restore();
    }
  });

  it('a completed lesson is marked done in the course path; the teacher topic reaches Асель', async () => {
    const s = await student();
    await allowAi(s);
    const ai = realAi(() => ({ say: 'Goodbye! See you next time.', fixes: [], stage: 'close', done: true, endReason: 'completed' }));
    try {
      const r = await s.post(PATH, { history: [{ who: 'assel', text: 'Say goodbye in English.' }], text: 'Goodbye!' });
      expect(r.body).toMatchObject({ source: 'ai', done: true, endReason: 'completed' });
      const steps = await t.db.select().from(courseSteps).where(eq(courseSteps.studentId, s.userId));
      expect(steps).toEqual([expect.objectContaining({ lessonId: 'EL-02-02', status: 'done', tutorId: null })]);
    } finally {
      ai.restore();
    }
  });

  it('AI failure → demo with note ai_failed (the lesson goes on with the board)', async () => {
    const s = await student();
    await allowAi(s);
    const ai = realAi(() => ({ nonsense: true }));
    try {
      expect((await s.post(PATH, {})).body).toEqual({ source: 'demo', note: 'ai_failed' });
    } finally {
      ai.restore();
    }
  });
});
