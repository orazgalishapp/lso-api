import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aiUsage, tariffLimits, tutorProfiles, userRoles, consentDocuments } from '../src/infra/db/schema.js';
import { AiGatewayService } from '../src/modules/ai/ai-gateway.service.js';
import { type AiJsonRequest, AiProviderError, type AiProvider } from '../src/modules/ai/ai-provider.js';
import { scrubPii } from '../src/modules/ai/pii.js';
import { fakeLessonPlan } from '../src/modules/bookings/lesson-plan-generator.service.js';
import { loadConfig } from '../src/config/config.js';
import { api, createTestApp, expectContract, freshPhone, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(() => t.close());

async function person(displayName = 'Данияр Серікұлы') {
  const c = api(t);
  const phone = freshPhone();
  const start = await c.post('/v1/auth/phone/start', { purpose: 'signup', phone, profile: profile({ displayName }) });
  const v = await c.post(`/v1/auth/challenges/${start.body.challengeId}/verify`, { code: lastCode(t.sms, phone) });
  const cookie = sessionCookie(v);
  return { userId: v.body.user.id as string, post: (p: string, b: unknown) => c.post(p, b, { cookie }), get: (p: string) => c.get(p, cookie) };
}
async function tutor(paidUntil: Date | null = new Date('2100-01-01T00:00:00Z')) {
  const p = await person();
  await t.db.insert(userRoles).values({ userId: p.userId, role: 'tutor' });
  await t.db.insert(tutorProfiles).values({ userId: p.userId, status: 'approved', subscriptionPaidUntil: paidUntil });
  return p;
}
const ask = { topic: 'Daily routine', level: 'A2', explainLang: 'kk' };

/** Wraps the real (fake) provider to see exactly what would leave the server. */
function spyProvider(): { seen: AiJsonRequest[]; restore: () => void } {
  const gw = t.app.get(AiGatewayService);
  const real = gw.provider;
  const seen: AiJsonRequest[] = [];
  gw.provider = { name: real.name, json: (req) => (seen.push(req), real.json(req)) } as AiProvider;
  return { seen, restore: () => void (gw.provider = real) };
}

describe('AI lesson builder (fake provider)', () => {
  it('makes a full plan with kk/ru glosses, grammar, exercises and YouGlish links, saved as an editable plan', async () => {
    const tu = await tutor();
    const r = await tu.post('/v1/lesson-plans/generate', { ...ask, goal: 'Talk about my day' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expectContract(r, 'post', '/v1/lesson-plans/generate');
    const c = r.body.content;
    expect(r.body.level).toBe('A2');
    expect(c.goal).toBe('Talk about my day');
    expect(c.stages).toHaveLength(5);
    expect(c.vocab[0]).toMatchObject({ en: 'usually', tr: 'әдетте', kk: 'әдетте', ru: 'обычно', youglishUrl: 'https://youglish.com/pronounce/usually/english' });
    expect(c.grammar.explain.ru).toContain('Present Simple');
    expect(c.exercises[0].items[0].answer).toBe('I usually drink coffee.');
    expect(c.durationMin).toBe(50);
    // It is a normal plan: listed, editable.
    expect((await tu.get('/v1/lesson-plans')).body.items.map((p: { id: string }) => p.id)).toContain(r.body.id);
    const [u] = await t.db.select().from(aiUsage).where(eq(aiUsage.userId, tu.userId));
    expect(u).toMatchObject({ feature: 'lesson_plan', provider: 'fake', model: 'fake', ok: true, costTiyn: 0 });
    expect(u!.inputTokens).toBeGreaterThan(0);
  });

  it('never sends the name, id or contacts; a pseudonym instead', async () => {
    const tu = await tutor();
    const spy = spyProvider();
    try {
      const r = await tu.post('/v1/lesson-plans/generate', { ...ask, topic: 'Call me at +7 701 123 45 67 or dan@mail.kz', goal: 'see https://x.kz/a' });
      expect(r.status).toBe(201);
    } finally {
      spy.restore();
    }
    const req = spy.seen[0]!;
    const sent = JSON.stringify({ system: req.system, prompt: req.prompt, pseudonym: req.pseudonym });
    for (const secret of ['Данияр', 'Серікұлы', tu.userId, '701 123 45 67', 'dan@mail.kz', 'https://x.kz']) expect(sent).not.toContain(secret);
    expect(req.prompt).toContain('[phone]');
    expect(req.prompt).toContain('[email]');
    expect(req.pseudonym).toMatch(/^u_[0-9a-f]{24}$/);
  });

  it('ideas: three ways from a topic, then the plan follows the chosen one and is marked «Сделано ИИ»', async () => {
    const tu = await tutor();
    const spy = spyProvider();
    let r;
    try {
      r = await tu.post('/v1/lesson-plans/ideas', { topic: 'Weekend', teaches: 'Past Simple, irregular verbs', level: 'A2', explainLang: 'ru' });
    } finally {
      spy.restore();
    }
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expectContract(r, 'post', '/v1/lesson-plans/ideas');
    expect(r.body.ideas).toHaveLength(3);
    expect(r.body.material).toBe('');
    expect(spy.seen[0]!.prompt).toContain('Past Simple, irregular verbs');

    const idea = r.body.ideas[1];
    const spy2 = spyProvider();
    let plan;
    try {
      plan = await tu.post('/v1/lesson-plans/generate', { topic: r.body.topic, teaches: 'Past Simple, irregular verbs', level: 'A2', idea });
    } finally {
      spy2.restore();
    }
    expect(plan.status, JSON.stringify(plan.body)).toBe(201);
    expect(plan.body.aiMade).toBe(true);
    expect(spy2.seen[0]!.prompt).toContain(idea.title);
    const list = (await tu.get('/v1/lesson-plans')).body.items;
    expect(list.find((p: { id: string }) => p.id === plan.body.id).aiMade).toBe(true);
    // A plan written by hand is not.
    const own = await tu.post('/v1/lesson-plans', { title: 'Mine', content: plan.body.content });
    expect(own.body.aiMade).toBe(false);
    // Ideas do not count against the daily limit; the plan does.
    const usage = await t.db.select().from(aiUsage).where(eq(aiUsage.userId, tu.userId));
    expect(usage.map((u) => u.feature).sort()).toEqual(['lesson_plan', 'lesson_plan_extra']);
  });

  it('ideas from photos: the pictures go to the model before the text; what it read comes back as material', async () => {
    const tu = await tutor();
    const photo = { mediaType: 'image/jpeg', data: 'A'.repeat(400) };
    const spy = spyProvider();
    let r;
    try {
      r = await tu.post('/v1/lesson-plans/ideas', { level: 'B1', photos: [photo, photo] });
    } finally {
      spy.restore();
    }
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.material).toContain('2 photo');
    expect(spy.seen[0]!.images).toHaveLength(2);
    expect(spy.seen[0]!.prompt).toContain('take it from the photos');
    const [u] = await t.db.select().from(aiUsage).where(eq(aiUsage.userId, tu.userId));
    expect(u!.inputTokens).toBeGreaterThan(3000);
    // The plan made from it gets the material, not the photos again.
    const spy2 = spyProvider();
    try {
      const plan = await tu.post('/v1/lesson-plans/generate', { topic: r.body.topic, level: 'B1', material: r.body.material, idea: r.body.ideas[0] });
      expect(plan.status).toBe(201);
    } finally {
      spy2.restore();
    }
    expect(spy2.seen[0]!.prompt).toContain(r.body.material);
    expect(spy2.seen[0]!.images).toBeUndefined();

    // Neither topic nor photos, too many photos, not base64, a data: prefix → 400. Not a tutor → 403.
    for (const bad of [{ level: 'A2' }, { level: 'A2', photos: [photo, photo, photo, photo] }, { level: 'A2', photos: [{ ...photo, data: 'data:image/jpeg;base64,' + photo.data }] }, { level: 'A2', photos: [{ ...photo, mediaType: 'image/gif' }] }]) {
      expect((await tu.post('/v1/lesson-plans/ideas', bad)).status).toBe(400);
    }
    expect((await (await person()).post('/v1/lesson-plans/ideas', { topic: 'Food', level: 'A1' })).status).toBe(403);
  });

  it('a big photo body (up to 5 MB) is accepted on this route', async () => {
    const tu = await tutor();
    const big = { mediaType: 'image/jpeg', data: 'A'.repeat(1_400_000) };
    const r = await tu.post('/v1/lesson-plans/ideas', { level: 'A2', topic: 'Food', photos: [big, big] });
    expect(r.status, JSON.stringify(r.body).slice(0, 200)).toBe(200);
  });

  it('editor helpers: each part comes back in its own shape, from what the tutor wrote; nothing is saved', async () => {
    const tu = await tutor();
    const plan = { title: 'Food and cafes', level: 'A2', goal: '', stages: [['What do you like to eat?'], [], [], [], []], words: ['menu'] };
    const spy = spyProvider();
    const got: Record<string, Record<string, unknown>> = {};
    try {
      for (const part of ['goal', 'stage', 'slides', 'words', 'grammar', 'exercises', 'wrapup']) {
        const r = await tu.post('/v1/lesson-plans/assist', { part, stage: part === 'stage' ? 2 : undefined, plan, explainLang: 'kk', ask: part === 'words' ? 'drinks too' : undefined });
        expect(r.status, `${part}: ${JSON.stringify(r.body)}`).toBe(200);
        expectContract(r, 'post', '/v1/lesson-plans/assist');
        got[part] = r.body;
      }
    } finally {
      spy.restore();
    }
    expect(got.goal!.goal).toContain('Food and cafes');
    expect(got.stage).toMatchObject({ part: 'stage', student: expect.any(String) });
    expect((got.words!.words as { kk: string }[])[0]!.kk).toBeTruthy();
    expect(got.wrapup!.homework).toHaveLength(1);
    // The AI got what the tutor wrote, which stage, and the wish; never the name.
    const stageReq = spy.seen[1]!;
    expect(stageReq.prompt).toContain('3 Practice');
    expect(stageReq.prompt).toContain('What do you like to eat?');
    expect(spy.seen[3]!.prompt).toContain('Words already in the plan: menu');
    expect(spy.seen[3]!.prompt).toContain('drinks too');
    expect(JSON.stringify(spy.seen)).not.toContain('Данияр');
    // Not saved, and logged as extra calls (not the daily plan limit).
    expect((await tu.get('/v1/lesson-plans')).body.items).toHaveLength(0);
    const usage = await t.db.select().from(aiUsage).where(eq(aiUsage.userId, tu.userId));
    expect(usage.map((u) => u.feature)).toEqual(Array(7).fill('lesson_plan_extra'));

    // A title is needed; a stage needs its number; unknown parts are refused; tutors with a subscription only.
    for (const bad of [{ part: 'goal', plan: { title: 'ab' } }, { part: 'stage', plan }, { part: 'poem', plan }]) expect((await tu.post('/v1/lesson-plans/assist', bad)).status).toBe(400);
    const unpaid = await tutor(null);
    expect((await unpaid.post('/v1/lesson-plans/assist', { part: 'goal', plan })).body.error.code).toBe('subscription_required');
  });

  it('subscription and tutor role required; daily limit from the teacher tariff', async () => {
    const lapsed = await tutor(new Date('2026-01-01T00:00:00Z'));
    const r1 = await lapsed.post('/v1/lesson-plans/generate', ask);
    expect(r1.status).toBe(403);
    expect(r1.body.error.code).toBe('subscription_required');
    const student = await person('Айгерим');
    expect((await student.post('/v1/lesson-plans/generate', ask)).status).toBe(403);
    const tu = await tutor();
    expect((await tu.post('/v1/lesson-plans/generate', { topic: 'x', level: 'Z9' })).status).toBe(400);

    await t.db.update(tariffLimits).set({ value: 2 }).where(eq(tariffLimits.feature, 'ai_lesson_plans_per_day'));
    try {
      expect((await tu.post('/v1/lesson-plans/generate', ask)).status).toBe(201);
      expect((await tu.post('/v1/lesson-plans/generate', ask)).status).toBe(201);
      const r = await tu.post('/v1/lesson-plans/generate', ask);
      expect(r.status).toBe(422);
      expect(r.body.error).toMatchObject({ code: 'limit_reached', params: { feature: 'lesson_plan', max: 2 } });
      t.clock.advance(86_400 + 60);
      expect((await tu.post('/v1/lesson-plans/generate', ask)).status).toBe(201);
    } finally {
      await t.db.update(tariffLimits).set({ value: 10 }).where(eq(tariffLimits.feature, 'ai_lesson_plans_per_day'));
    }
  });

  it('a failing or bad AI answer: 502, nothing saved, not counted against the limit, logged without text', async () => {
    const tu = await tutor();
    const gw = t.app.get(AiGatewayService);
    const real = gw.provider;
    const before = (await tu.get('/v1/lesson-plans')).body.items.length;
    try {
      gw.provider = { name: 'anthropic', json: async () => Promise.reject(new AiProviderError('refused')) };
      // Decision 1B: a real AI abroad needs the consent first.
      const noConsent = await tu.post('/v1/lesson-plans/generate', ask);
      expect(noConsent.status).toBe(422);
      expect(noConsent.body.error).toMatchObject({ code: 'consent_required', params: { kinds: ['ai_external_processing'] } });
      const [doc] = await t.db.select().from(consentDocuments).where(eq(consentDocuments.kind, 'ai_external_processing'));
      expect((await tu.post('/v1/me/consents', { documents: [{ kind: 'ai_external_processing', version: doc!.version, granted: true }] })).status).toBe(200);
      const r = await tu.post('/v1/lesson-plans/generate', ask);
      expect(r.status).toBe(502);
      expect(r.body.error).toMatchObject({ code: 'ai_failed', params: { reason: 'refused' } });
      gw.provider = { name: 'anthropic', json: async () => ({ json: { title: 'only a title' }, model: 'claude-opus-5-5', inputTokens: 1000, outputTokens: 2000 }) };
      const r2 = await tu.post('/v1/lesson-plans/generate', ask);
      expect(r2.status).toBe(502);
      expect(r2.body.error.params.reason).toBe('schema');
      // A good answer from a paid model: cost in tiyn = (1000×4 + 2000×20)/1e6 USD × 520 ₸ × 100, rounded up.
      gw.provider = { name: 'anthropic', json: async () => ({ json: fakeLessonPlan('Food', 'A1'), model: 'claude-opus-5-5', inputTokens: 1000, outputTokens: 2000 }) };
      expect((await tu.post('/v1/lesson-plans/generate', ask)).status).toBe(201);
    } finally {
      gw.provider = real;
    }
    expect((await tu.get('/v1/lesson-plans')).body.items.length).toBe(before + 1);
    const rows = await t.db.select().from(aiUsage).where(eq(aiUsage.userId, tu.userId));
    expect(rows.map((r) => [r.ok, r.error])).toEqual([
      [false, 'refused'],
      [false, 'schema'],
      [true, null],
    ]);
    expect(rows[2]!.costTiyn).toBe(2288);
    expect((await gw.remainingToday(tu.userId, 'lesson_plan')).used).toBe(1);
  });

  it('the student copy of an AI plan hides the exercise answers', async () => {
    const { planView } = await import('../src/modules/bookings/lesson-plans.service.js');
    const tu = await tutor();
    const r = await tu.post('/v1/lesson-plans/generate', ask);
    const { lessonPlans } = await import('../src/infra/db/schema.js');
    const [row] = await t.db.select().from(lessonPlans).where(eq(lessonPlans.id, r.body.id));
    const s = planView(row!, 'student').content;
    expect(s.exercises[0]!.items[0]!.answer).toBe('');
    expect(s.vocab[0]!.youglishUrl).toContain('youglish.com');
    expect(s.stages[0]!.say).toEqual([]);
  });
});

describe('AI settings', () => {
  const base = { NODE_ENV: 'development', DATABASE_URL: 'postgres://x', REDIS_URL: 'redis://x', OTP_PEPPER: 'p'.repeat(40) };
  it('the real provider needs a key and decision №4 (AI_EXTERNAL_APPROVED)', () => {
    expect(() => loadConfig({ ...base, AI_PROVIDER: 'anthropic' })).toThrow(/ANTHROPIC_API_KEY/);
    expect(() => loadConfig({ ...base, AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-test-0000' })).toThrow(/AI_EXTERNAL_APPROVED/);
    expect(loadConfig({ ...base, AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-test-0000', AI_EXTERNAL_APPROVED: 'true' }).AI_MODEL).toBe('claude-opus-5-5');
  });
  it('removes contacts from text', () => {
    expect(scrubPii('мой номер 8 (701) 123-45-67, почта a.b@mail.kz, ИИН 900101300123')).toBe('мой номер [phone], почта [email], ИИН [number]');
  });
});
