import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, or } from 'drizzle-orm';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { CLOCK, DB } from '../../common/tokens.js';
import { RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { bookings, lessonNotes, lessonPlans, userMistakes, users, userWords } from '../../infra/db/schema.js';
import { WordsService } from '../learning/words.service.js';
import { roomWindow } from './bookings.service.js';

const HOUR = 3_600_000;
const ACTIVE = ['booked', 'in_progress'];
const GAMES = ['translate', 'reverse', 'timed', 'spell', 'sentence', 'pairs'] as const;
const line = (max: number) => z.string().trim().min(1).max(max);

/** Whiteboard coordinates: the board is 1600 × 900 whatever the screen size. */
export const BOARD = { w: 1600, h: 900, maxItems: 400, maxPoints: 4000, maxChars: 200_000 } as const;
const color = z.string().regex(/^#[0-9a-f]{6}$/);
const boardId = z.string().regex(/^[A-Za-z0-9_-]{1,24}$/);
const boardItem = z.discriminatedUnion('t', [
  /** A pen or highlighter line: x,y,x,y… */
  z.strictObject({
    id: boardId,
    t: z.enum(['pen', 'hl']),
    c: color,
    w: z.number().int().min(1).max(60),
    p: z
      .array(z.number().int().min(-50).max(BOARD.w + 50))
      .min(2)
      .max(BOARD.maxPoints)
      .refine((p) => p.length % 2 === 0, 'x,y pairs'),
  }),
  /** Typed text, top-left at x,y. */
  z.strictObject({
    id: boardId,
    t: z.literal('text'),
    c: color,
    x: z.number().int().min(0).max(BOARD.w),
    y: z.number().int().min(0).max(BOARD.h),
    s: z.number().int().min(12).max(160),
    v: z.string().min(1).max(300),
  }),
]);

/** One thing the tutor marked. Words, mistakes and boards may come a little after the lesson; the rest only while the room is open. */
export const addNoteSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('word'), en: line(60), tr: line(80) }),
  z.strictObject({ kind: z.literal('mistake'), wrong: line(300), right: line(300), tag: z.string().regex(/^[a-z0-9_]{2,40}$/) }),
  z.strictObject({ kind: z.literal('slide'), index: z.number().int().min(0).max(19), title: line(120) }),
  z.strictObject({ kind: z.literal('stage'), index: z.number().int().min(0).max(4) }),
  z.strictObject({ kind: z.literal('game'), game: z.enum(GAMES), prompt: line(300), correct: z.boolean() }),
  /** The whiteboard: `board` numbers the boards of this lesson; saving the same number again replaces it. */
  z.strictObject({
    kind: z.literal('board'),
    board: z.number().int().min(0).max(19),
    items: z
      .array(boardItem)
      .max(BOARD.maxItems)
      .refine((a) => JSON.stringify(a).length <= BOARD.maxChars, 'Board too big'),
  }),
]);
export type AddNote = z.output<typeof addNoteSchema>;

type NoteRow = typeof lessonNotes.$inferSelect;
export type LessonNoteView = { id: string; at: string } & AddNote;

const view = (n: NoteRow): LessonNoteView => ({ id: n.id, at: n.at.toISOString(), ...(n.data as AddNote), kind: n.kind as AddNote['kind'] }) as LessonNoteView;
const dataOf = (n: AddNote) => {
  const { kind: _kind, ...data } = n;
  return data;
};

/**
 * «Конспект урока»: what the tutor marked during a real lesson, each with its moment (for recording bookmarks).
 * Only the lesson's tutor writes; both people read. A word goes into the student's «Мои слова» (source `lesson`,
 * so it comes up in review), a mistake into «Мои ошибки» (marked by the tutor).
 */
@Injectable()
export class LessonNotesService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(WordsService) private readonly words: WordsService,
  ) {}

  async list(userId: string, bookingId: string): Promise<{ items: LessonNoteView[] }> {
    await this.lesson(userId, bookingId);
    const rows = await this.db.select().from(lessonNotes).where(eq(lessonNotes.bookingId, bookingId)).orderBy(asc(lessonNotes.at));
    return { items: rows.map(view) };
  }

  async add(userId: string, bookingId: string, input: AddNote): Promise<LessonNoteView> {
    const b = await this.lesson(userId, bookingId);
    if (b.tutorId !== userId) throw new ApiError(403, 'forbidden', 'Only the tutor marks the lesson');
    const now = this.clock.now();
    const { opensAt, closesAt } = roomWindow(b);
    const roomOpen = ACTIVE.includes(b.status) && now >= opensAt && now < closesAt;
    const late = input.kind === 'word' || input.kind === 'mistake' || input.kind === 'board';
    const editableUntil = new Date(closesAt.getTime() + RULES.lessonNotes.editHoursAfter * HOUR);
    const cancelled = b.status.startsWith('cancelled');
    if (cancelled || now < opensAt || (!roomOpen && !(late && now < editableUntil))) {
      throw new ApiError(422, 'lesson_not_editable', 'The lesson cannot be marked now', { closesAt: closesAt.toISOString() });
    }
    // A board saved again (autosave while drawing): replace that board, keep its first moment.
    if (input.kind === 'board') {
      const boards = await this.db.select().from(lessonNotes).where(and(eq(lessonNotes.bookingId, bookingId), eq(lessonNotes.kind, 'board')));
      const same = boards.find((r) => (r.data as { board: number }).board === input.board);
      if (same) {
        const [row] = await this.db.update(lessonNotes).set({ data: dataOf(input) }).where(eq(lessonNotes.id, same.id)).returning();
        return view(row!);
      }
    }
    const [{ n } = { n: 0 }] = await this.db.select({ n: count() }).from(lessonNotes).where(eq(lessonNotes.bookingId, bookingId));
    if (n >= RULES.lessonNotes.maxPerLesson) throw new ApiError(422, 'limit_reached', 'Too many notes in one lesson', { max: RULES.lessonNotes.maxPerLesson });

    // The same word twice in one lesson: keep the first.
    if (input.kind === 'word') {
      const same = await this.db.select().from(lessonNotes).where(and(eq(lessonNotes.bookingId, bookingId), eq(lessonNotes.kind, 'word')));
      const hit = same.find((r) => (r.data as { en: string }).en.toLowerCase() === input.en.toLowerCase());
      if (hit) return view(hit);
    }

    let userWordId: string | null = null;
    let userMistakeId: string | null = null;
    if (input.kind === 'word') {
      // Into the student's own words. If they hit their word limit, the note still stays on the lesson page.
      const before = await this.db.select({ id: userWords.id }).from(userWords).where(and(eq(userWords.userId, b.studentId), eq(userWords.enKey, input.en.toLowerCase())));
      if (!before.length) {
        try {
          userWordId = (await this.words.add(b.studentId, { en: input.en, tr: input.tr, source: 'lesson' })).id;
        } catch {
          userWordId = null;
        }
      }
    } else if (input.kind === 'mistake') {
      const [m] = await this.db
        .insert(userMistakes)
        .values({ userId: b.studentId, tag: input.tag, source: 'lesson', sourceId: bookingId, wrong: input.wrong, right: input.right, markedBy: 'tutor', createdAt: now })
        .returning({ id: userMistakes.id });
      userMistakeId = m!.id;
    }

    const [row] = await this.db
      .insert(lessonNotes)
      .values({ bookingId, kind: input.kind, at: now, data: dataOf(input), userWordId, userMistakeId, createdAt: now })
      .returning();
    return view(row!);
  }

  /**
   * The tutor takes a note back (a word or mistake added by mistake). Its copy in the student's lists goes too,
   * unless the student already practised that word.
   */
  async remove(userId: string, bookingId: string, noteId: string): Promise<void> {
    const b = await this.lesson(userId, bookingId);
    if (b.tutorId !== userId) throw new ApiError(403, 'forbidden', 'Only the tutor marks the lesson');
    if (!z.uuid().safeParse(noteId).success) throw new ApiError(404, 'not_found', 'Note not found');
    const [n] = await this.db.select().from(lessonNotes).where(and(eq(lessonNotes.id, noteId), eq(lessonNotes.bookingId, bookingId)));
    if (!n) throw new ApiError(404, 'not_found', 'Note not found');
    const { closesAt } = roomWindow(b);
    if (this.clock.now().getTime() >= closesAt.getTime() + RULES.lessonNotes.editHoursAfter * HOUR) {
      throw new ApiError(422, 'lesson_not_editable', 'The lesson cannot be changed now', { closesAt: closesAt.toISOString() });
    }
    await this.db.transaction(async (tx) => {
      await tx.delete(lessonNotes).where(eq(lessonNotes.id, n.id));
      if (n.userMistakeId) await tx.delete(userMistakes).where(eq(userMistakes.id, n.userMistakeId));
      if (n.userWordId) await tx.delete(userWords).where(and(eq(userWords.id, n.userWordId), eq(userWords.reps, 0), eq(userWords.lapses, 0)));
    });
  }

  /**
   * «Все уроки с …»: every lesson between me and one other person (as student or tutor), with all the words and
   * mistakes marked in them. 404 if we have no lessons together.
   */
  async together(userId: string, otherId: string) {
    if (!z.uuid().safeParse(otherId).success) throw new ApiError(404, 'not_found', 'No lessons together');
    const rows = await this.db
      .select({ id: bookings.id, startsAt: bookings.startsAt, status: bookings.status, tutorId: bookings.tutorId, topic: lessonPlans.title })
      .from(bookings)
      .leftJoin(lessonPlans, eq(lessonPlans.id, bookings.planId))
      .where(
        or(
          and(eq(bookings.studentId, userId), eq(bookings.tutorId, otherId)),
          and(eq(bookings.tutorId, userId), eq(bookings.studentId, otherId)),
        ),
      )
      .orderBy(desc(bookings.startsAt))
      .limit(200);
    if (!rows.length) throw new ApiError(404, 'not_found', 'No lessons together');
    const [person] = await this.db.select({ id: users.id, displayName: users.displayName }).from(users).where(eq(users.id, otherId));
    const notes = await this.db
      .select()
      .from(lessonNotes)
      .where(and(inArray(lessonNotes.bookingId, rows.map((r) => r.id)), inArray(lessonNotes.kind, ['word', 'mistake'])))
      .orderBy(desc(lessonNotes.at));
    const counts = new Map<string, { words: number; mistakes: number }>();
    for (const n of notes) {
      const c = counts.get(n.bookingId) ?? { words: 0, mistakes: 0 };
      if (n.kind === 'word') c.words++;
      else c.mistakes++;
      counts.set(n.bookingId, c);
    }
    const seen = new Set<string>();
    const words = notes
      .filter((n) => n.kind === 'word')
      .map((n) => ({ bookingId: n.bookingId, ...(view(n) as Extract<LessonNoteView, { kind: 'word' }>) }))
      .filter((w) => !seen.has(w.en.toLowerCase()) && seen.add(w.en.toLowerCase()));
    return {
      person: { id: otherId, displayName: person?.displayName ?? '', role: rows[0]!.tutorId === otherId ? ('tutor' as const) : ('student' as const) },
      lessons: rows.map((r) => ({ id: r.id, startsAt: r.startsAt.toISOString(), status: r.status, topic: r.topic, ...(counts.get(r.id) ?? { words: 0, mistakes: 0 }) })),
      words,
      mistakes: notes.filter((n) => n.kind === 'mistake').map((n) => ({ bookingId: n.bookingId, ...(view(n) as Extract<LessonNoteView, { kind: 'mistake' }>) })),
    };
  }

  /** For "download my data": every note of every lesson I was in. */
  async forUser(userId: string) {
    const mine = await this.db
      .select({ id: bookings.id })
      .from(bookings)
      .where(or(eq(bookings.studentId, userId), eq(bookings.tutorId, userId)));
    if (!mine.length) return [];
    const rows = await this.db.select().from(lessonNotes).where(inArray(lessonNotes.bookingId, mine.map((b) => b.id))).orderBy(asc(lessonNotes.at));
    return rows.map((n) => ({ bookingId: n.bookingId, ...view(n) }));
  }

  /** The booking if this user is in it; otherwise 404 (never reveal other people's lessons). */
  private async lesson(userId: string, id: string) {
    if (!z.uuid().safeParse(id).success) throw new ApiError(404, 'not_found', 'Lesson not found');
    const [b] = await this.db.select().from(bookings).where(eq(bookings.id, id));
    if (!b || (b.studentId !== userId && b.tutorId !== userId)) throw new ApiError(404, 'not_found', 'Lesson not found');
    return b;
  }
}
