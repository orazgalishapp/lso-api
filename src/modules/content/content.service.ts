import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { RateLimitService } from '../../common/rate-limit.service.js';
import { CLOCK, DB } from '../../common/tokens.js';
import type { Db } from '../../infra/db/db.js';
import { contentReports, gameResults, generatedContent, storyBooks, storyChapters, userMistakes } from '../../infra/db/schema.js';
import { AiGatewayService, type AiFeature } from '../ai/ai-gateway.service.js';
import { scrubPii } from '../ai/pii.js';
import { ProgressService } from '../learning/progress.service.js';
import { GameError, GameWriterService } from './game-writer.service.js';
import { SAMPLES, SCENE_SAMPLES } from './kit/games/samples.js';
import { matchScene, SCENE_IDS } from './kit/games/scenes/index.js';
import { matchTemplate } from './kit/games/topics.js';
import { CEFR, TEMPLATE_IDS, type AnyGame, type TemplateId } from './kit/games/types.js';
import { validateGame } from './kit/games/validate.js';
import { CITY_OPTIONS, pickFormat } from './kit/stories/formats.js';
import { readyStory } from './kit/stories/ready.js';
import { type Answers, type Story } from './kit/stories/types.js';
import { validateStory } from './kit/stories/validate.js';
import { StoryError, StoryWriterService } from './story-writer.service.js';

const l10n = z.strictObject({ ru: z.string().trim().max(500), kk: z.string().trim().max(500) });

export const gameRequestSchema = z.strictObject({
  /** The topic in the student's words — the only free text that reaches the AI (scrubbed of contacts). */
  request: z.string().trim().max(300).default(''),
  level: z.enum(CEFR).default('A2'),
  template: z.union([z.enum(TEMPLATE_IDS), z.literal('auto')]).default('auto'),
  scene: z.enum(SCENE_IDS).optional(),
  /** A new variation instead of the saved one (costs one game of the daily limit). */
  fresh: z.boolean().default(false),
  /** The student pressed «Разрешить ИИ»: answer 422 consent_required so the site can ask, instead of a sample. */
  askConsent: z.boolean().default(false),
});

const answersSchema = z.strictObject({
  topic: z.string().trim().min(1).max(200),
  learn: z.enum(['read', 'explain', 'choose', 'solve']).default('read'),
  mood: z.enum(['real', 'fairy', 'chat', 'mystery', 'scifi']).default('real'),
  hero: z.enum(['me', 'character']).default('character'),
  city: z.enum(CITY_OPTIONS).default('any'),
  minutes: z.union([z.literal(1), z.literal(3), z.literal(5)]).default(3),
  level: z.enum(CEFR).default('A2'),
});

export const storyRequestSchema = z.strictObject({
  answers: answersSchema,
  /** Continue this book with the next chapter (needs the real AI). */
  bookId: z.uuid().optional(),
  fresh: z.boolean().default(false),
  askConsent: z.boolean().default(false),
});

export const importBooksSchema = z.strictObject({
  books: z.array(z.strictObject({ answers: answersSchema, chapters: z.array(z.unknown()).min(1).max(20) })).max(20),
});

export const gameResultSchema = z.strictObject({
  template: z.enum(TEMPLATE_IDS),
  topic: z.string().trim().min(1).max(120),
  level: z.enum(CEFR),
  score: z.number().int().min(0).max(100_000),
  maxScore: z.number().int().min(0).max(100_000),
  correct: z.number().int().min(0).max(200),
  total: z.number().int().min(0).max(200),
  /** Time spent, rounded up; goes into the progress minutes. */
  minutes: z.number().int().min(1).max(30),
  contentId: z.uuid().optional(),
  /** One per round the student got wrong: what was asked, the right answer and the tip. */
  mistakes: z
    .array(z.strictObject({ wrong: z.string().trim().min(1).max(300), right: z.string().trim().min(1).max(300), tip: l10n }))
    .max(30)
    .default([]),
});

export const reportSchema = z.strictObject({
  kind: z.enum(['game', 'story']),
  contentId: z.uuid().optional(),
  /** The game or story exactly as shown. */
  body: z.record(z.string(), z.unknown()),
  place: z.string().trim().max(120).optional(),
  comment: z.string().trim().max(500).optional(),
});

export const reportsQuerySchema = z.strictObject({
  status: z.enum(['open', 'hidden', 'dismissed', 'all']).default('open'),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export const resolveReportSchema = z.strictObject({
  /** hide = take the game/story out of the library for everyone; dismiss = it is fine. */
  action: z.enum(['hide', 'dismiss']),
});

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N} ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
/** Mistake topic code from the game topic: "Present Perfect: since / for" → present_perfect_since_for. */
const tagOf = (topic: string) => {
  const t = topic
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40)
    .replace(/_+$/, '');
  return t.length >= 2 ? t : 'game';
};

type Source = 'ai' | 'library' | 'sample';
/** Why a sample was served: demo = local fake AI; consent_required = the student has not allowed the AI yet. */
type Note = 'demo' | 'consent_required' | 'ai_failed';
const MAX_BOOKS = 50;
const MAX_CHAPTERS = 20;

/**
 * Games and stories for the student: the saved library first (no AI call), then the AI through the gateway, and the
 * built-in samples when the AI is the local fake (demo), the student has not allowed the AI yet, or the AI failed.
 */
@Injectable()
export class ContentService {
  private readonly log = new Logger('Content');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
    @Inject(AiGatewayService) private readonly ai: AiGatewayService,
    @Inject(GameWriterService) private readonly games: GameWriterService,
    @Inject(StoryWriterService) private readonly stories: StoryWriterService,
    @Inject(ProgressService) private readonly progress: ProgressService,
  ) {}

  private async remaining(userId: string, feature: AiFeature) {
    const r = await this.ai.remainingToday(userId, feature);
    return { used: r.used, max: r.max };
  }

  /** A saved one for this key: approved first, then the least served (so students see different variations). */
  private async fromLibrary(kind: 'game' | 'story', key: string) {
    const [row] = await this.db
      .select({ id: generatedContent.id, body: generatedContent.body })
      .from(generatedContent)
      .where(and(eq(generatedContent.kind, kind), eq(generatedContent.key, key), inArray(generatedContent.status, ['checked', 'approved'])))
      .orderBy(sql`${generatedContent.status} = 'approved' desc`, asc(generatedContent.served), desc(generatedContent.createdAt))
      .limit(1);
    if (!row) return null;
    await this.db
      .update(generatedContent)
      .set({ served: sql`${generatedContent.served} + 1` })
      .where(eq(generatedContent.id, row.id));
    return row;
  }

  private async save(kind: 'game' | 'story', key: string, topic: string, level: string, template: string, body: unknown) {
    const [row] = await this.db
      .insert(generatedContent)
      .values({ kind, key, topic, level, template, body, served: 1, createdAt: this.clock.now(), updatedAt: this.clock.now() })
      .returning({ id: generatedContent.id });
    return row!.id;
  }

  /** Whether to call the AI; a Note means «serve the sample instead». */
  private async gate(userId: string, askConsent: boolean): Promise<Note | null> {
    const r = await this.ai.readiness(userId);
    if (r === 'fake') return 'demo';
    if (r === 'consent_required') {
      if (askConsent) throw new ApiError(422, 'consent_required', 'Agree to AI processing first', { kinds: ['ai_external_processing'] });
      return 'consent_required';
    }
    return null;
  }

  // ------------------------------------------------------------ games

  async game(userId: string, input: z.output<typeof gameRequestSchema>) {
    const request = scrubPii(input.request).trim();
    const asked = input.template === 'auto' ? null : input.template;
    const template = asked ?? (request ? matchTemplate(request) : null);
    const builtIn = (): AnyGame => (template === 'scene' ? SCENE_SAMPLES[input.scene ?? matchScene(request) ?? 'street'] : SAMPLES[template ?? 'truefalse']);
    const sample = async (note?: Note) => ({ game: builtIn(), source: 'sample' as Source, note, remaining: await this.remaining(userId, 'game') });

    if (!request) return sample();
    const key = `${asked ?? 'auto'}|${input.level}|${norm(request)}`;
    if (!input.fresh) {
      const hit = await this.fromLibrary('game', key);
      if (hit) return { game: hit.body as AnyGame, source: 'library' as Source, contentId: hit.id, remaining: await this.remaining(userId, 'game') };
    }
    const note = await this.gate(userId, input.askConsent);
    if (note) return sample(note);

    try {
      // When the student left «пусть ИИ выберет», the keyword match is only a hint — the model picks the game.
      const { game, dropped } = await this.games.write(userId, request, input.level, asked);
      if (dropped.length) this.log.log(`game: dropped ${dropped.length} rounds`);
      const contentId = await this.save('game', key, request, input.level, game.template, game);
      return { game, source: 'ai' as Source, contentId, remaining: await this.remaining(userId, 'game') };
    } catch (err) {
      if (err instanceof GameError && err.message === 'off_topic') throw new ApiError(422, 'off_topic', 'The topic is not about English');
      if (err instanceof ApiError && err.code !== 'ai_failed') throw err;
      this.log.warn(`game failed: ${err instanceof Error ? err.message : 'unknown'}`);
      return sample('ai_failed');
    }
  }

  // ------------------------------------------------------------ stories and books

  async story(userId: string, input: z.output<typeof storyRequestSchema>) {
    const answers: Answers = { ...input.answers, topic: scrubPii(input.answers.topic).trim() || input.answers.topic };
    if (input.bookId) return this.nextChapter(userId, input.bookId, answers);

    const format = pickFormat(answers);
    const key = [format, answers.level, answers.minutes, answers.mood, answers.hero, answers.city, norm(answers.topic)].join('|');
    /** A ready story on the rule the student asked for. No such story → say so; never one on another rule. */
    const ready = (note: Note) => {
      const story = readyStory(answers);
      if (!story) throw new ApiError(422, 'no_ready_story', 'There is no ready story on this topic yet', { reason: note });
      return respond(story, 'sample', { note });
    };
    const respond = async (story: Story, source: Source, extra: { note?: Note; contentId?: string } = {}) => {
      const book = await this.newBook(userId, answers, story, extra.contentId);
      return { story, source, ...extra, book, remaining: await this.remaining(userId, 'story') };
    };

    if (!input.fresh) {
      const hit = await this.fromLibrary('story', key);
      if (hit) return respond(hit.body as Story, 'library', { contentId: hit.id });
    }
    const note = await this.gate(userId, input.askConsent);
    if (note) return ready(note);
    try {
      const { story } = await this.stories.write(userId, answers, format);
      const contentId = await this.save('story', key, answers.topic, answers.level, format, story);
      return respond(story, 'ai', { contentId });
    } catch (err) {
      if (err instanceof StoryError && err.message === 'off_topic') throw new ApiError(422, 'off_topic', 'The topic is not about English');
      if (err instanceof ApiError && err.code !== 'ai_failed') throw err;
      this.log.warn(`story failed: ${err instanceof Error ? err.message : 'unknown'}`);
      return ready('ai_failed');
    }
  }

  /** The next chapter is personal (it continues this student's plot), so it is not put in the shared library. */
  private async nextChapter(userId: string, bookId: string, answers: Answers) {
    const book = await this.ownBook(userId, bookId);
    const [last] = await this.db.select().from(storyChapters).where(eq(storyChapters.bookId, book.id)).orderBy(desc(storyChapters.chapter)).limit(1);
    const prevCheck = validateStory(last?.story);
    if (!prevCheck.ok) throw new ApiError(404, 'not_found', 'Book not found');
    const prev = prevCheck.story;
    if (prev.chapter >= MAX_CHAPTERS) throw new ApiError(422, 'limit_reached', 'A book has at most 20 chapters', { max: MAX_CHAPTERS });
    const r = await this.ai.readiness(userId);
    if (r === 'fake') throw new ApiError(503, 'continue_needs_ai', 'Continuing a book needs the AI');
    if (r === 'consent_required') throw new ApiError(422, 'consent_required', 'Agree to AI processing first', { kinds: ['ai_external_processing'] });
    const bookAnswers = { ...(book.answers as Answers), topic: answers.topic };
    let story: Story;
    try {
      ({ story } = await this.stories.write(userId, bookAnswers, prev.format, prev));
    } catch (err) {
      if (err instanceof StoryError && err.message === 'off_topic') throw new ApiError(422, 'off_topic', 'The topic is not about English');
      if (err instanceof StoryError) throw new ApiError(502, 'ai_failed', 'The AI answer was not usable, try again', { reason: 'schema' });
      throw err;
    }
    story = { ...story, chapter: prev.chapter + 1 };
    await this.db.insert(storyChapters).values({ bookId: book.id, chapter: story.chapter, story, createdAt: this.clock.now() });
    await this.db.update(storyBooks).set({ answers: bookAnswers, updatedAt: this.clock.now() }).where(eq(storyBooks.id, book.id));
    return { story, source: 'ai' as Source, book: await this.bookView(book.id), remaining: await this.remaining(userId, 'story') };
  }

  private async ownBook(userId: string, id: string) {
    if (!z.uuid().safeParse(id).success) throw new ApiError(404, 'not_found', 'Book not found');
    const [b] = await this.db
      .select()
      .from(storyBooks)
      .where(and(eq(storyBooks.id, id), eq(storyBooks.userId, userId)));
    if (!b) throw new ApiError(404, 'not_found', 'Book not found');
    return b;
  }

  private async newBook(userId: string, answers: Answers, story: Story, contentId?: string) {
    const now = this.clock.now();
    const [b] = await this.db
      .insert(storyBooks)
      .values({ userId, title: story.title, format: story.format, level: story.level, topic: answers.topic, answers, createdAt: now, updatedAt: now })
      .returning({ id: storyBooks.id });
    await this.db.insert(storyChapters).values({ bookId: b!.id, chapter: 1, story: { ...story, chapter: 1 }, contentId: contentId ?? null, createdAt: now });
    await this.trimBooks(userId);
    return this.bookView(b!.id);
  }

  private async trimBooks(userId: string) {
    const old = await this.db.select({ id: storyBooks.id }).from(storyBooks).where(eq(storyBooks.userId, userId)).orderBy(desc(storyBooks.updatedAt)).offset(MAX_BOOKS);
    if (old.length)
      await this.db.delete(storyBooks).where(
        inArray(
          storyBooks.id,
          old.map((o) => o.id),
        ),
      );
  }

  private async bookView(id: string) {
    const [b] = await this.db.select().from(storyBooks).where(eq(storyBooks.id, id));
    const chapters = await this.db.select({ story: storyChapters.story }).from(storyChapters).where(eq(storyChapters.bookId, id)).orderBy(asc(storyChapters.chapter));
    return { id: b!.id, answers: b!.answers as Answers, chapters: chapters.map((c) => c.story as Story), updatedAt: b!.updatedAt.toISOString() };
  }

  async books(userId: string) {
    const rows = await this.db.select({ id: storyBooks.id }).from(storyBooks).where(eq(storyBooks.userId, userId)).orderBy(desc(storyBooks.updatedAt)).limit(MAX_BOOKS);
    return { items: await Promise.all(rows.map((r) => this.bookView(r.id))) };
  }

  async removeBook(userId: string, id: string) {
    const b = await this.ownBook(userId, id);
    await this.db.delete(storyBooks).where(eq(storyBooks.id, b.id));
  }

  /** Books read before signing in (kept in that browser) move to the account once. Each chapter is checked again. */
  async importBooks(userId: string, input: z.output<typeof importBooksSchema>) {
    await this.limits.hit([{ key: `books:import:${userId}`, max: 5, windowSec: 86_400 }]);
    for (const b of input.books) {
      const chapters = b.chapters.map((c) => validateStory(c)).flatMap((v) => (v.ok ? [v.story] : []));
      const first = chapters[0];
      if (!first) continue;
      const now = this.clock.now();
      const [row] = await this.db
        .insert(storyBooks)
        .values({ userId, title: first.title, format: first.format, level: first.level, topic: scrubPii(b.answers.topic), answers: b.answers, createdAt: now, updatedAt: now })
        .returning({ id: storyBooks.id });
      const seen = new Set<number>();
      const unique = chapters.filter((c) => !seen.has(c.chapter) && seen.add(c.chapter));
      await this.db.insert(storyChapters).values(unique.map((story) => ({ bookId: row!.id, chapter: story.chapter, story, createdAt: now })));
    }
    await this.trimBooks(userId);
    return this.books(userId);
  }

  // ------------------------------------------------------------ results and reports

  /** A finished game: minutes → progress, every missed round → «Мои ошибки» (source game). */
  async gameResult(userId: string, input: z.output<typeof gameResultSchema>) {
    await this.limits.hit([{ key: `games:result:${userId}`, max: 100, windowSec: 86_400 }]);
    const now = this.clock.now();
    const contentId = input.contentId ? await this.existingContent(input.contentId) : null;
    await this.db.insert(gameResults).values({
      userId,
      template: input.template,
      topic: input.topic,
      level: input.level,
      score: input.score,
      maxScore: input.maxScore,
      correct: Math.min(input.correct, input.total),
      total: input.total,
      minutes: input.minutes,
      contentId,
      createdAt: now,
    });
    if (input.mistakes.length)
      await this.db.insert(userMistakes).values(
        input.mistakes.map((m) => ({
          userId,
          tag: tagOf(input.topic),
          source: 'game',
          sourceId: contentId,
          wrong: m.wrong,
          right: m.right,
          explain: m.tip,
          markedBy: 'system',
          createdAt: now,
        })),
      );
    return this.progress.record(userId, { minutes: input.minutes, speakingMinutes: 0 });
  }

  /** My recent finished games (newest first), for «Недавние результаты» on any device. */
  async recentGames(userId: string) {
    const rows = await this.db.select().from(gameResults).where(eq(gameResults.userId, userId)).orderBy(desc(gameResults.createdAt)).limit(30);
    return rows.map((r) => ({
      template: r.template,
      topic: r.topic,
      level: r.level,
      score: r.score,
      maxScore: r.maxScore,
      correct: r.correct,
      total: r.total,
      at: r.createdAt.toISOString(),
    }));
  }

  private async existingContent(id: string) {
    const [c] = await this.db.select({ id: generatedContent.id }).from(generatedContent).where(eq(generatedContent.id, id));
    return c?.id ?? null;
  }

  async report(userId: string, input: z.output<typeof reportSchema>) {
    await this.limits.hit([{ key: `content:report:${userId}`, max: 20, windowSec: 86_400 }]);
    const checked = input.kind === 'game' ? validateGame(input.body) : validateStory(input.body);
    if (!checked.ok) throw new ApiError(400, 'validation_failed', 'Not a game or story', { fields: [{ field: 'body', code: 'validation_failed' }] });
    const body = input.kind === 'game' ? (checked as { game: AnyGame }).game : (checked as { story: Story }).story;
    const template = 'template' in body ? body.template : body.format;
    const [r] = await this.db
      .insert(contentReports)
      .values({
        userId,
        kind: input.kind,
        contentId: input.contentId ? await this.existingContent(input.contentId) : null,
        body,
        topic: body.topic,
        level: body.level,
        template,
        place: input.place ?? null,
        comment: input.comment ? scrubPii(input.comment) : null,
        createdAt: this.clock.now(),
      })
      .returning({ id: contentReports.id });
    return { id: r!.id, status: 'open' as const };
  }

  // ------------------------------------------------------------ admin / methodologist queue

  async adminReports(input: z.output<typeof reportsQuerySchema>) {
    const rows = await this.db
      .select({ r: contentReports, contentStatus: generatedContent.status })
      .from(contentReports)
      .leftJoin(generatedContent, eq(generatedContent.id, contentReports.contentId))
      .where(input.status === 'all' ? undefined : eq(contentReports.status, input.status))
      .orderBy(desc(contentReports.createdAt))
      .limit(input.limit);
    return { items: rows.map(({ r, contentStatus }) => reportView(r, contentStatus)) };
  }

  async resolveReport(adminId: string, id: string, input: z.output<typeof resolveReportSchema>) {
    if (!z.uuid().safeParse(id).success) throw new ApiError(404, 'not_found', 'Report not found');
    const [r] = await this.db.select().from(contentReports).where(eq(contentReports.id, id));
    if (!r) throw new ApiError(404, 'not_found', 'Report not found');
    const now = this.clock.now();
    const status = input.action === 'hide' ? 'hidden' : 'dismissed';
    await this.db.update(contentReports).set({ status, resolvedBy: adminId, resolvedAt: now }).where(eq(contentReports.id, id));
    if (input.action === 'hide' && r.contentId) {
      await this.db.update(generatedContent).set({ status: 'hidden', updatedAt: now }).where(eq(generatedContent.id, r.contentId));
      // Other open reports about the same game/story are settled by this decision.
      await this.db
        .update(contentReports)
        .set({ status: 'hidden', resolvedBy: adminId, resolvedAt: now })
        .where(and(eq(contentReports.contentId, r.contentId), eq(contentReports.status, 'open')));
    }
    const [after] = await this.db
      .select({ r: contentReports, contentStatus: generatedContent.status })
      .from(contentReports)
      .leftJoin(generatedContent, eq(generatedContent.id, contentReports.contentId))
      .where(eq(contentReports.id, id));
    return { before: r.status, item: reportView(after!.r, after!.contentStatus) };
  }
}

function reportView(r: typeof contentReports.$inferSelect, contentStatus: string | null) {
  return {
    id: r.id,
    kind: r.kind,
    contentId: r.contentId,
    contentStatus,
    topic: r.topic,
    level: r.level,
    template: r.template,
    place: r.place,
    comment: r.comment,
    status: r.status,
    body: r.body as Record<string, unknown>,
    createdAt: r.createdAt.toISOString(),
    resolvedAt: r.resolvedAt?.toISOString() ?? null,
  };
}
