import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aiUsage, consentDocuments, generatedContent, tariffLimits, userMistakes, userRoles } from '../src/infra/db/schema.js';
import { AiGatewayService } from '../src/modules/ai/ai-gateway.service.js';
import type { AiJsonRequest, AiProvider } from '../src/modules/ai/ai-provider.js';
import { SAMPLES, SCENE_SAMPLES } from '../src/modules/content/kit/games/samples.js';
import { TEMPLATE_IDS } from '../src/modules/content/kit/games/types.js';
import { validateGame } from '../src/modules/content/kit/games/validate.js';
import { READY, READY_TOPICS, grammarOf, readyStory } from '../src/modules/content/kit/stories/ready.js';
import { STORY_SAMPLES } from '../src/modules/content/kit/stories/samples.js';
import { FORMATS } from '../src/modules/content/kit/stories/types.js';
import { validateStory } from '../src/modules/content/kit/stories/validate.js';
import { api, createTestApp, expectContract, lastCode, profile, sessionCookie, type TestApp } from './helpers.js';

let t: TestApp;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(() => t.close());

let n = 0;
async function student(name = 'Айгерим Нұрланқызы') {
  const c = api(t);
  const email = `s${++n}-${Date.now()}@mail.kz`;
  const s = await c.post('/v1/auth/email/signup', { email, password: 'Tau-Samal-2026', profile: profile({ displayName: name }) });
  const v = await c.post(`/v1/auth/challenges/${s.body.challengeId}/verify`, { code: lastCode(t.email, email) });
  const cookie = sessionCookie(v);
  return {
    c,
    email,
    cookie,
    userId: v.body.user.id as string,
    post: (p: string, b: unknown) => c.post(p, b, { cookie }),
    get: (p: string) => c.get(p, cookie),
    del: (p: string) => c.del(p, cookie),
  };
}
type Student = Awaited<ReturnType<typeof student>>;

async function allowAi(s: Student) {
  const [doc] = await t.db.select().from(consentDocuments).where(eq(consentDocuments.kind, 'ai_external_processing'));
  expect((await s.post('/v1/me/consents', { documents: [{ kind: 'ai_external_processing', version: doc!.version, granted: true }] })).status).toBe(200);
}

/**
 * A "real" provider (as if Claude were switched on) that answers with built-in samples, and records every request
 * so we can see exactly what would leave the server.
 */
function realAi(answer: (req: AiJsonRequest) => unknown = defaultAnswer) {
  const gw = t.app.get(AiGatewayService);
  const old = gw.provider;
  const seen: AiJsonRequest[] = [];
  gw.provider = {
    name: 'anthropic',
    json: async (req) => (seen.push(req), { json: answer(req), model: 'claude-opus-5-5', inputTokens: 1000, outputTokens: 2000 }),
  } as AiProvider;
  return { seen, restore: () => void (gw.provider = old) };
}
function defaultAnswer(req: AiJsonRequest): unknown {
  if (req.hints?.check) return req.task === 'story_extra' ? { text_fixes: [], bad_questions: [], bad_blocks: [] } : { bad: [] };
  if (req.task.startsWith('game')) return { off_topic: false, game: { ...SAMPLES.builder, topic: 'Questions with do / does' } };
  const format = (req.hints?.format as keyof typeof STORY_SAMPLES) ?? 'classic';
  return { off_topic: false, story: { ...STORY_SAMPLES[format], chapter: (req.hints?.chapter as number) ?? 1 } };
}

describe('built-in content (same validators as the site)', () => {
  it('every game sample and every story sample passes, with nothing dropped', () => {
    for (const id of TEMPLATE_IDS) {
      const v = validateGame(SAMPLES[id], id);
      expect(v.ok, `${id}: ${!v.ok && v.error}`).toBe(true);
      if (v.ok) expect(v.dropped).toEqual([]);
    }
    for (const g of Object.values(SCENE_SAMPLES)) expect(validateGame(g, 'scene').ok).toBe(true);
    for (const f of FORMATS) expect(validateStory(STORY_SAMPLES[f], f).ok, f).toBe(true);
  });
});

describe('ready stories follow the grammar the student typed', () => {
  const base = { learn: 'choose', mood: 'real', hero: 'character', city: 'any', minutes: 3 } as const;

  it('every ready story passes the validator with nothing dropped', () => {
    for (const [id, story] of Object.entries(READY)) {
      const v = validateStory(story);
      expect(v.ok, `${id}: ${!v.ok && v.error}`).toBe(true);
      if (v.ok) expect(v.dropped, id).toEqual([]);
    }
  });

  it('every topic offered on the site has its own story, in both languages', () => {
    for (const x of READY_TOPICS) {
      const [ru, kk] = [grammarOf(x.ru), grammarOf(x.kk)];
      expect(ru.length, x.ru).toBeGreaterThan(0);
      expect(kk, x.kk).toEqual(ru);
    }
  });

  it('conditions typed in any way open a conditional, at the right level', () => {
    for (const topic of ['conditions', 'I want conditions', 'conditionals', 'conditinals', 'Если… (conditionals)', 'условные предложения', 'if sentences', 'егер'])
      expect(readyStory({ ...base, topic, level: 'A2' })?.topic, topic).toBe('First Conditional');
    expect(readyStory({ ...base, topic: 'conditions', level: 'B1' })?.topic).toMatch(/(Second|Third) Conditional/);
    expect(readyStory({ ...base, topic: 'third conditional', level: 'A2' })?.topic).toBe('Third Conditional');
    expect(readyStory({ ...base, topic: 'если бы', level: 'B1' })?.topic).toMatch(/(Second|Third) Conditional/);
  });

  it('a topic without a story gives nothing, not another rule', () => {
    for (const topic of ['question tags', 'zero conditional', 'I wish', 'Present Perfect Continuous', 'phrasal verbs', 'Future Perfect', 'gerund'])
      expect(readyStory({ ...base, topic, level: 'B1' }), topic).toBeNull();
    const pairs: [string, string][] = [['Past Perfect', 'Past Perfect'], ['past simple', 'Past Simple'], ['артикли', 'Articles: a, an, the'], ['Passive voice', 'The Passive'], ['Present Perfect', 'Present Perfect vs Past Simple'], ['going to', 'will and going to'], ['салыстыру', 'Comparatives and superlatives']];
    for (const [words, topic] of pairs) expect(readyStory({ ...base, topic: words, level: 'B1' })?.topic, words).toBe(topic);
  });
});

describe('games through the AI gateway', () => {
  it('demo: with the local fake AI the built-in game is served, nothing is counted', async () => {
    const s = await student();
    const r = await s.post('/v1/games', { request: 'путаю do и does в вопросах', level: 'A2' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expectContract(r, 'post', '/v1/games');
    expect(r.body).toMatchObject({ source: 'sample', note: 'demo', remaining: { used: 0 } });
    expect(r.body.game.template).toBe('builder');
    // «кухня» opens the kitchen picture; an empty topic is the plain sample without a note.
    expect((await s.post('/v1/games', { request: 'слова кухня', template: 'scene' })).body.game.stages[0].rounds[0].scene).toBe('kitchen');
    expect((await s.post('/v1/games', {})).body).toMatchObject({ source: 'sample' });
    expect((await s.post('/v1/games', {})).body.note).toBeUndefined();
    expect(await t.db.select().from(aiUsage).where(eq(aiUsage.userId, s.userId))).toEqual([]);
  });

  it('no AI consent: the sample with a note (nothing sent); askConsent asks for it with 422', async () => {
    const s = await student();
    const ai = realAi();
    try {
      const r = await s.post('/v1/games', { request: 'Past Perfect', level: 'B1' });
      expect(r.body).toMatchObject({ source: 'sample', note: 'consent_required' });
      const ask = await s.post('/v1/games', { request: 'Past Perfect', level: 'B1', askConsent: true });
      expect(ask.status).toBe(422);
      expect(ask.body.error).toMatchObject({ code: 'consent_required', params: { kinds: ['ai_external_processing'] } });
      expect(ai.seen).toEqual([]);
    } finally {
      ai.restore();
    }
  });

  it('with consent: written + checked by the AI, saved to the library; one game counts once', async () => {
    const s = await student('Данияр Серікұлы');
    await allowAi(s);
    const ai = realAi();
    try {
      const r = await s.post('/v1/games', { request: 'do/does questions, call me +7 701 123 45 67', level: 'A2', template: 'builder' });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expectContract(r, 'post', '/v1/games');
      expect(r.body).toMatchObject({ source: 'ai', remaining: { used: 1, max: 10 } });
      expect(r.body.contentId).toMatch(/^[0-9a-f-]{36}$/);
      // Two calls (writer + checker), but only the writer counts against the daily limit.
      expect(ai.seen.map((q) => q.task)).toEqual(['game', 'game_extra']);
      const usage = await t.db.select().from(aiUsage).where(eq(aiUsage.userId, s.userId));
      expect(usage.map((u) => u.feature).sort()).toEqual(['game', 'game_extra']);
      // Only the topic text, scrubbed; never the name, email or id.
      const sent = JSON.stringify(ai.seen);
      for (const secret of ['Данияр', 'Серікұлы', s.email, s.userId, '701 123 45 67']) expect(sent).not.toContain(secret);
      expect(ai.seen[0]!.prompt).toContain('[phone]');
      const [saved] = await t.db.select().from(generatedContent).where(eq(generatedContent.id, r.body.contentId));
      expect(saved).toMatchObject({ kind: 'game', template: 'builder', level: 'A2', status: 'checked' });
      expect(saved!.topic).not.toContain('701');
    } finally {
      ai.restore();
    }
  });

  it('library hit: the next student with the same topic gets the saved game without an AI call', async () => {
    const first = await student();
    await allowAi(first);
    const ai = realAi();
    try {
      const made = await first.post('/v1/games', { request: 'Irregular verbs went gone', level: 'B1', template: 'builder' });
      expect(made.body.source).toBe('ai');
      const calls = ai.seen.length;

      const second = await student();
      const hit = await second.post('/v1/games', { request: '  irregular verbs: went, gone! ', level: 'B1', template: 'builder' });
      expect(hit.status).toBe(200);
      expectContract(hit, 'post', '/v1/games');
      expect(hit.body).toMatchObject({ source: 'library', contentId: made.body.contentId, remaining: { used: 0 } });
      expect(hit.body.game).toEqual(made.body.game);
      expect(ai.seen.length).toBe(calls);
      // Another level is another game; fresh=true asks the AI for a new variation.
      expect((await second.post('/v1/games', { request: 'Irregular verbs went gone', level: 'A2', template: 'builder' })).body.source).not.toBe('library');
      await allowAi(second);
      expect((await second.post('/v1/games', { request: 'Irregular verbs went gone', level: 'B1', template: 'builder', fresh: true })).body.source).toBe('ai');
    } finally {
      ai.restore();
    }
  });

  it('daily limit from the tariff: 422 limit_reached with the max; the library still works', async () => {
    const s = await student();
    await allowAi(s);
    const ai = realAi();
    const [row] = await t.db.select().from(tariffLimits).where(and(eq(tariffLimits.tariffCode, 'ai'), eq(tariffLimits.feature, 'games_per_day')));
    await t.db.update(tariffLimits).set({ value: 1 }).where(and(eq(tariffLimits.tariffCode, 'ai'), eq(tariffLimits.feature, 'games_per_day')));
    try {
      expect((await s.post('/v1/games', { request: 'articles a an the', template: 'builder' })).body).toMatchObject({ source: 'ai', remaining: { used: 1, max: 1 } });
      const over = await s.post('/v1/games', { request: 'since and for', template: 'builder' });
      expect(over.status).toBe(422);
      expect(over.body.error).toMatchObject({ code: 'limit_reached', params: { feature: 'game', max: 1 } });
      expect((await s.post('/v1/games', { request: 'articles a an the', template: 'builder' })).body.source).toBe('library');
    } finally {
      await t.db.update(tariffLimits).set({ value: row!.value }).where(and(eq(tariffLimits.tariffCode, 'ai'), eq(tariffLimits.feature, 'games_per_day')));
      ai.restore();
    }
  });

  it('off-topic is 422 off_topic; a broken AI answer falls back to the sample', async () => {
    const s = await student();
    await allowAi(s);
    let ai = realAi(() => ({ off_topic: true, game: null }));
    try {
      const r = await s.post('/v1/games', { request: 'write my homework about football' });
      expect(r.status).toBe(422);
      expect(r.body.error.code).toBe('off_topic');
    } finally {
      ai.restore();
    }
    ai = realAi(() => ({ off_topic: false, game: { template: 'builder', stages: [] } }));
    try {
      const r = await s.post('/v1/games', { request: 'present simple he she', template: 'builder' });
      expect(r.body).toMatchObject({ source: 'sample', note: 'ai_failed' });
      expect(ai.seen.map((q) => q.task)).toEqual(['game', 'game_extra']); // one retry, not counted twice
    } finally {
      ai.restore();
    }
  });
});

describe('stories and books', () => {
  const answers = { topic: 'Past Perfect', learn: 'solve', mood: 'mystery', hero: 'character', city: 'Almaty', minutes: 3, level: 'B1' };

  it('demo: the sample story starts a book; continuing needs the real AI (503)', async () => {
    const s = await student();
    const r = await s.post('/v1/stories', { answers });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expectContract(r, 'post', '/v1/stories');
    expect(r.body).toMatchObject({ source: 'sample', note: 'demo', story: { topic: 'Past Perfect' } });
    expect(r.body.book.chapters).toHaveLength(1);
    const books = await s.get('/v1/me/books');
    expectContract(books, 'get', '/v1/me/books');
    expect(books.body.items.map((b: { id: string }) => b.id)).toEqual([r.body.book.id]);
    const next = await s.post('/v1/stories', { answers, bookId: r.body.book.id });
    expect(next.status).toBe(503);
    expect(next.body.error.code).toBe('continue_needs_ai');
  });

  it('no ready story on the topic: 422 with the reason, no book is made', async () => {
    const s = await student();
    const r = await s.post('/v1/stories', { answers: { ...answers, topic: 'question tags' } });
    expect(r.status).toBe(422);
    expectContract(r, 'post', '/v1/stories');
    expect(r.body.error).toMatchObject({ code: 'no_ready_story', params: { reason: 'demo' } });
    expect((await s.get('/v1/me/books')).body.items).toEqual([]);
    expect((await s.post('/v1/stories', { answers: { ...answers, topic: 'I want conditions', level: 'A2', learn: 'choose', mood: 'real' } })).body.story.topic).toBe('First Conditional');
  });

  it('with consent: written + checked, saved; next chapter continues the same book; others read it from the library', async () => {
    const s = await student();
    await allowAi(s);
    const ai = realAi();
    try {
      const r = await s.post('/v1/stories', { answers });
      expect(r.body).toMatchObject({ source: 'ai', remaining: { used: 1 } });
      expect(ai.seen.map((q) => q.task)).toEqual(['story', 'story_extra']);
      const next = await s.post('/v1/stories', { answers: { ...answers, topic: 'Past Perfect again' }, bookId: r.body.book.id });
      expect(next.status, JSON.stringify(next.body)).toBe(200);
      expect(next.body.story.chapter).toBe(2);
      expect(next.body.book.chapters.map((c: { chapter: number }) => c.chapter)).toEqual([1, 2]);
      // Someone else's book is not found.
      const other = await student();
      expect((await other.post('/v1/stories', { answers, bookId: r.body.book.id })).status).toBe(404);
      expect((await other.post('/v1/stories', { answers })).body.source).toBe('library');
    } finally {
      ai.restore();
    }
  });

  it('books read before signing in move to the account; broken chapters are skipped; delete works', async () => {
    const s = await student();
    const imp = await s.post('/v1/me/books/import', { books: [{ answers, chapters: [STORY_SAMPLES.classic, { title: 'broken' }] }, { answers, chapters: [{ nope: 1 }] }] });
    expect(imp.status, JSON.stringify(imp.body)).toBe(200);
    expectContract(imp, 'post', '/v1/me/books/import');
    expect(imp.body.items).toHaveLength(1);
    expect(imp.body.items[0].chapters).toHaveLength(1);
    expect((await s.del(`/v1/me/books/${imp.body.items[0].id}`)).status).toBe(204);
    expect((await s.get('/v1/me/books')).body.items).toEqual([]);
  });
});

describe('results and reports', () => {
  it('a finished game adds minutes, a game played and its mistakes (source game) to my progress', async () => {
    const s = await student();
    const r = await s.post('/v1/me/game-results', {
      template: 'builder',
      topic: 'Questions with do / does',
      level: 'A2',
      score: 70,
      maxScore: 90,
      correct: 7,
      total: 9,
      minutes: 4,
      mistakes: [{ wrong: 'Собери: Where ___ she live?', right: 'Where does she live?', tip: { ru: 'С she — does.', kk: 'She-мен does.' } }],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expectContract(r, 'post', '/v1/me/game-results');
    expect(r.body).toMatchObject({ today: { minutes: 4 }, gamesPlayed: 1, mistakes: 1 });
    const [m] = await t.db.select().from(userMistakes).where(eq(userMistakes.userId, s.userId));
    expect(m).toMatchObject({ source: 'game', tag: 'questions_with_do_does', markedBy: 'system', right: 'Where does she live?' });
    const mine = await s.get('/v1/me/mistakes');
    expect(mine.body.topics[0]).toMatchObject({ tag: 'questions_with_do_does', total: 1 });
    expect((await s.post('/v1/me/game-results', { template: 'builder', topic: 'x', level: 'A2', score: 0, maxScore: 0, correct: 0, total: 0, minutes: 99 })).status).toBe(400);
    // The recent list comes from the account, so it is the same on every device.
    const recent = await s.get('/v1/me/game-results');
    expectContract(recent, 'get', '/v1/me/game-results');
    expect(recent.body.items).toHaveLength(1);
    expect(recent.body.items[0]).not.toHaveProperty('userId');
  });

  it('«Сообщить об ошибке» reaches the methodologist; hiding takes the game out of the library', async () => {
    const s = await student();
    await allowAi(s);
    const ai = realAi();
    let made;
    try {
      made = await s.post('/v1/games', { request: 'phrasal verbs give up', template: 'builder' });
      expect(made.body.source).toBe('ai');
    } finally {
      ai.restore();
    }
    const rep = await s.post('/v1/content-reports', { kind: 'game', contentId: made.body.contentId, body: made.body.game, place: 'stage 2 round 1', comment: 'two answers fit' });
    expect(rep.status, JSON.stringify(rep.body)).toBe(201);
    expectContract(rep, 'post', '/v1/content-reports');
    expect((await s.post('/v1/content-reports', { kind: 'game', body: { not: 'a game' } })).status).toBe(400);

    // Admin: role + fresh admin session.
    const boss = await student('Әлішер');
    await t.db.insert(userRoles).values({ userId: boss.userId, role: 'admin' });
    const cookie = sessionCookie(await boss.c.post('/v1/auth/email/login', { email: boss.email, password: 'Tau-Samal-2026' }));
    expect((await s.get('/v1/admin/content-reports')).status).toBe(404);
    const list = await boss.c.get('/v1/admin/content-reports', cookie);
    expect(list.status).toBe(200);
    expectContract(list, 'get', '/v1/admin/content-reports');
    const item = list.body.items.find((i: { id: string }) => i.id === rep.body.id);
    expect(item).toMatchObject({ kind: 'game', status: 'open', contentStatus: 'checked', comment: 'two answers fit', template: 'builder' });
    expect(JSON.stringify(item)).not.toContain(s.userId);

    const res = await boss.c.post(`/v1/admin/content-reports/${rep.body.id}/resolve`, { action: 'hide' }, { cookie });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expectContract(res, 'post', '/v1/admin/content-reports/{id}/resolve');
    expect(res.body).toMatchObject({ status: 'hidden', contentStatus: 'hidden' });
    // The same topic is no longer served from the library.
    const again = await (await student()).post('/v1/games', { request: 'phrasal verbs give up', template: 'builder' });
    expect(again.body.source).not.toBe('library');
  });
});
