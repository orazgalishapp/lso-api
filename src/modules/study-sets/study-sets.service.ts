import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, ne } from 'drizzle-orm';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { RateLimitService } from '../../common/rate-limit.service.js';
import { CLOCK, DB } from '../../common/tokens.js';
import type { Db } from '../../infra/db/db.js';
import { bookings, studyPictures, studySetAssignments, studySets, userRoles, users } from '../../infra/db/schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';

const word = z.strictObject({ en: z.string().trim().min(1).max(60), tr: z.string().trim().min(1).max(80) });
const label = z.strictObject({ x: z.number().min(0).max(100), y: z.number().min(0).max(100), en: z.string().trim().min(1).max(60), tr: z.string().trim().max(80).default('') });

export const studySetInputSchema = z
  .strictObject({
    kind: z.enum(['words', 'picture']),
    title: z.string().trim().min(1).max(120),
    level: z.enum(['A1', 'A2', 'B1', 'B2', 'C1']).nullable().default(null),
    words: z.array(word).max(60).default([]),
    pictureId: z.uuid().nullable().default(null),
    labels: z.array(label).max(20).default([]),
    shared: z.boolean().default(false),
  })
  .superRefine((s, ctx) => {
    if (s.kind === 'words' && s.words.length < 2) ctx.addIssue({ code: 'custom', path: ['words'], message: 'A word set needs at least 2 words' });
    if (s.kind === 'picture' && !s.pictureId) ctx.addIssue({ code: 'custom', path: ['pictureId'], message: 'A picture set needs a picture' });
    if (s.kind === 'picture' && s.labels.length < 2) ctx.addIssue({ code: 'custom', path: ['labels'], message: 'A picture set needs at least 2 labels' });
  });
export type StudySetInput = z.output<typeof studySetInputSchema>;
export const assignSchema = z.strictObject({ studentId: z.uuid() });
export const setResultSchema = z
  .strictObject({ score: z.number().int().min(0), total: z.number().int().min(1).max(60) })
  .refine((r) => r.score <= r.total, { message: 'score cannot be more than total', path: ['score'] });

const PICTURE_MAX = 1024 * 1024;
/** The picture's kind from its first bytes (never trust the declared type). */
function sniff(b: Buffer): string | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

type SetRow = typeof studySets.$inferSelect;
const firstName = (displayName: string) => displayName.trim().split(/\s+/)[0] ?? '';

/**
 * Tutors' own study sets (words or a labelled picture): make, edit, share with other tutors, copy a shared one,
 * give one to a student. Students see the sets given to them and practise them (cards, learn, quiz, «where is it?»).
 */
@Injectable()
export class StudySetsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  private view(s: SetRow, viewerId: string, owner?: string) {
    return {
      id: s.id,
      kind: s.kind as 'words' | 'picture',
      title: s.title,
      level: s.level,
      words: s.words as Array<{ en: string; tr: string }>,
      pictureId: s.pictureId,
      labels: s.labels as Array<{ x: number; y: number; en: string; tr: string }>,
      shared: s.shared,
      mine: s.ownerId === viewerId,
      by: owner ?? null,
      updatedAt: s.updatedAt.toISOString(),
    };
  }

  /** Tutor: my sets, and (scope=shared) the sets other tutors shared. */
  async list(userId: string, scope: 'mine' | 'shared') {
    await this.mustBeTutor(userId);
    const rows = await this.db
      .select({ s: studySets, owner: users.displayName })
      .from(studySets)
      .innerJoin(users, eq(users.id, studySets.ownerId))
      .where(scope === 'mine' ? eq(studySets.ownerId, userId) : and(eq(studySets.shared, true), ne(studySets.ownerId, userId)))
      .orderBy(desc(studySets.updatedAt))
      .limit(200);
    return rows.map((r) => this.view(r.s, userId, firstName(r.owner)));
  }

  async create(userId: string, input: StudySetInput) {
    await this.mustBeTutor(userId);
    await this.limits.hit([{ key: `study-sets:write:${userId}`, max: 120, windowSec: 3600 }]);
    if (input.pictureId) await this.ownPicture(userId, input.pictureId);
    const now = this.clock.now();
    const [row] = await this.db
      .insert(studySets)
      .values({ ownerId: userId, ...this.clean(input), createdAt: now, updatedAt: now })
      .returning();
    return this.view(row!, userId);
  }

  async update(userId: string, id: string, input: StudySetInput) {
    const s = await this.own(userId, id);
    await this.limits.hit([{ key: `study-sets:write:${userId}`, max: 120, windowSec: 3600 }]);
    if (input.pictureId && input.pictureId !== s.pictureId) await this.ownPicture(userId, input.pictureId);
    const [row] = await this.db
      .update(studySets)
      .set({ ...this.clean(input), updatedAt: this.clock.now() })
      .where(eq(studySets.id, id))
      .returning();
    return this.view(row!, userId);
  }

  async remove(userId: string, id: string) {
    await this.own(userId, id);
    await this.db.delete(studySets).where(eq(studySets.id, id));
  }

  /** Copy a shared set (or my own) into my sets; the picture is copied too, so the copy does not depend on the original. */
  async copy(userId: string, id: string) {
    await this.mustBeTutor(userId);
    const [s] = await this.db.select().from(studySets).where(eq(studySets.id, id));
    if (!s || (s.ownerId !== userId && !s.shared)) throw new ApiError(404, 'not_found', 'Set not found');
    let pictureId: string | null = null;
    if (s.pictureId) {
      const [p] = await this.db.select().from(studyPictures).where(eq(studyPictures.id, s.pictureId));
      if (p) {
        const [c] = await this.db.insert(studyPictures).values({ ownerId: userId, mime: p.mime, bytes: p.bytes, size: p.size }).returning({ id: studyPictures.id });
        pictureId = c!.id;
      }
    }
    const now = this.clock.now();
    const [row] = await this.db
      .insert(studySets)
      .values({ ownerId: userId, kind: s.kind, title: s.title, level: s.level, words: s.words, pictureId, labels: s.labels, shared: false, createdAt: now, updatedAt: now })
      .returning();
    return this.view(row!, userId);
  }

  /** Give a set to a student I have (or had) lessons with; the student gets an email. Giving it again changes nothing. */
  async assign(userId: string, id: string, studentId: string) {
    const s = await this.own(userId, id);
    await this.mustTeach(userId, studentId);
    const inserted = await this.db
      .insert(studySetAssignments)
      .values({ setId: s.id, studentId, tutorId: userId })
      .onConflictDoNothing()
      .returning({ setId: studySetAssignments.setId });
    if (inserted.length) await this.notifications.enqueue(studentId, 'set_assigned', `set_assigned:${s.id}:${studentId}`, { setId: s.id, tutorId: userId });
    return { assigned: true };
  }

  /** Tutor: who has this set, and their best results. */
  async assignees(userId: string, id: string) {
    await this.own(userId, id);
    const rows = await this.db
      .select({ a: studySetAssignments, name: users.displayName })
      .from(studySetAssignments)
      .innerJoin(users, eq(users.id, studySetAssignments.studentId))
      .where(eq(studySetAssignments.setId, id));
    return rows.map((r) => ({ studentId: r.a.studentId, firstName: firstName(r.name), bestScore: r.a.bestScore, total: r.a.total, assignedAt: r.a.createdAt.toISOString() }));
  }

  /** Student: the sets my tutors gave me, newest first, with my best result. */
  async assigned(userId: string) {
    const rows = await this.db
      .select({ a: studySetAssignments, s: studySets, tutor: users.displayName })
      .from(studySetAssignments)
      .innerJoin(studySets, eq(studySets.id, studySetAssignments.setId))
      .innerJoin(users, eq(users.id, studySetAssignments.tutorId))
      .where(eq(studySetAssignments.studentId, userId))
      .orderBy(desc(studySetAssignments.createdAt));
    return rows.map((r) => ({ ...this.view(r.s, userId, firstName(r.tutor)), bestScore: r.a.bestScore, total: r.a.total, assignedAt: r.a.createdAt.toISOString() }));
  }

  /** One set: its owner, any tutor if shared, or a student it was given to. */
  async get(userId: string, id: string) {
    const s = await this.visible(userId, id);
    return this.view(s, userId);
  }

  /** Student: my quiz result on a set given to me (keeps the best). */
  async result(userId: string, id: string, score: number, total: number) {
    const [a] = await this.db
      .select()
      .from(studySetAssignments)
      .where(and(eq(studySetAssignments.setId, id), eq(studySetAssignments.studentId, userId)));
    if (!a) throw new ApiError(404, 'not_found', 'Set not found');
    const better = a.bestScore === null || score / total >= a.bestScore / (a.total ?? total);
    if (better) {
      await this.db
        .update(studySetAssignments)
        .set({ bestScore: score, total, updatedAt: this.clock.now() })
        .where(and(eq(studySetAssignments.setId, id), eq(studySetAssignments.studentId, userId)));
    }
    return { bestScore: better ? score : a.bestScore, total: better ? total : a.total };
  }

  // ------------------------------------------------------------ pictures

  async uploadPicture(userId: string, body: unknown) {
    await this.mustBeTutor(userId);
    await this.limits.hit([{ key: `study-pictures:${userId}`, max: 60, windowSec: 86_400 }]);
    if (!Buffer.isBuffer(body) || body.length === 0) throw new ApiError(400, 'validation_failed', 'Send the picture as the request body (image/jpeg, image/png or image/webp)');
    if (body.length > PICTURE_MAX) throw new ApiError(400, 'validation_failed', 'The picture is larger than 1 MB', { maxBytes: PICTURE_MAX });
    const mime = sniff(body);
    if (!mime) throw new ApiError(400, 'validation_failed', 'Only JPEG, PNG or WebP pictures');
    const [p] = await this.db.insert(studyPictures).values({ ownerId: userId, mime, bytes: body, size: body.length }).returning({ id: studyPictures.id });
    return { id: p!.id, mime, size: body.length };
  }

  /** The picture bytes, for anyone who may see a set that uses it (or its owner). */
  async picture(userId: string, id: string) {
    if (!z.uuid().safeParse(id).success) throw new ApiError(404, 'not_found', 'Picture not found');
    const [p] = await this.db.select().from(studyPictures).where(eq(studyPictures.id, id));
    if (!p) throw new ApiError(404, 'not_found', 'Picture not found');
    if (p.ownerId !== userId) {
      const sets = await this.db.select().from(studySets).where(eq(studySets.pictureId, id));
      let ok = false;
      for (const s of sets) if (await this.canSee(userId, s)) ok = true;
      if (!ok) throw new ApiError(404, 'not_found', 'Picture not found');
    }
    return { mime: p.mime, bytes: p.bytes };
  }

  // ------------------------------------------------------------ helpers

  private clean(input: StudySetInput) {
    return {
      kind: input.kind,
      title: input.title,
      level: input.level,
      words: input.kind === 'words' ? input.words : [],
      pictureId: input.kind === 'picture' ? input.pictureId : null,
      labels: input.kind === 'picture' ? input.labels : [],
      shared: input.shared,
    };
  }

  private async canSee(userId: string, s: SetRow) {
    if (s.ownerId === userId) return true;
    if (s.shared && (await this.isTutor(userId))) return true;
    const [a] = await this.db
      .select({ id: studySetAssignments.setId })
      .from(studySetAssignments)
      .where(and(eq(studySetAssignments.setId, s.id), eq(studySetAssignments.studentId, userId)));
    return Boolean(a);
  }

  private async visible(userId: string, id: string) {
    if (!z.uuid().safeParse(id).success) throw new ApiError(404, 'not_found', 'Set not found');
    const [s] = await this.db.select().from(studySets).where(eq(studySets.id, id));
    if (!s || !(await this.canSee(userId, s))) throw new ApiError(404, 'not_found', 'Set not found');
    return s;
  }

  private async own(userId: string, id: string) {
    if (!z.uuid().safeParse(id).success) throw new ApiError(404, 'not_found', 'Set not found');
    const [s] = await this.db
      .select()
      .from(studySets)
      .where(and(eq(studySets.id, id), eq(studySets.ownerId, userId)));
    if (!s) throw new ApiError(404, 'not_found', 'Set not found');
    return s;
  }

  private async ownPicture(userId: string, id: string) {
    const [p] = await this.db
      .select({ id: studyPictures.id })
      .from(studyPictures)
      .where(and(eq(studyPictures.id, id), eq(studyPictures.ownerId, userId)));
    if (!p) throw new ApiError(422, 'picture_not_found', 'Upload the picture first', { pictureId: id });
  }

  private async isTutor(userId: string) {
    const r = await this.db
      .select({ u: userRoles.userId })
      .from(userRoles)
      .where(and(eq(userRoles.userId, userId), eq(userRoles.role, 'tutor')));
    return r.length > 0;
  }

  private async mustBeTutor(userId: string) {
    if (!(await this.isTutor(userId))) throw new ApiError(403, 'forbidden', 'Only tutors make study sets');
  }

  private async mustTeach(tutorId: string, studentId: string) {
    if (tutorId === studentId) throw new ApiError(404, 'not_found', 'Student not found');
    const [b] = await this.db
      .select({ id: bookings.id })
      .from(bookings)
      .where(and(eq(bookings.tutorId, tutorId), eq(bookings.studentId, studentId)))
      .limit(1);
    if (!b) throw new ApiError(404, 'not_found', 'Student not found');
  }
}

