import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import { z } from 'zod';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { RateLimitService } from '../../common/rate-limit.service.js';
import { CLOCK, DB } from '../../common/tokens.js';
import { RULES } from '../../config/config.js';
import type { Db } from '../../infra/db/db.js';
import { bookings, complaints, users } from '../../infra/db/schema.js';

const C = RULES.complaints;
const DAY = 86_400_000;
export const COMPLAINT_TYPES = ['lesson_not_held', 'paid_no_lesson', 'behaviour', 'other'] as const;
export const COMPLAINT_STATUSES = ['new', 'in_review', 'resolved', 'rejected'] as const;

export const createComplaintSchema = z.strictObject({
  type: z.enum(COMPLAINT_TYPES),
  text: z.string().trim().min(10).max(C.textMax),
});
export const replySchema = z.strictObject({ text: z.string().trim().min(1).max(C.replyMax) });
export const adminListSchema = z.strictObject({
  status: z.enum(COMPLAINT_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});
export const adminStatusSchema = z.strictObject({
  status: z.enum(['in_review', 'resolved', 'rejected']),
  resolution: z.string().trim().max(2000).optional(),
});

type Row = typeof complaints.$inferSelect;

/** Things other modules (notifications) react to. */
export type ComplaintEvent = { type: 'complaint.created' | 'complaint.replied' | 'complaint.status'; complaintId: string };

/**
 * Complaints about a lesson (lawyer task Б3). Either person in the lesson, from its start until 14 days after its end,
 * one each. The other person can answer once. An admin handles it (admin log). The platform holds no money,
 * so resolving is a decision and a message, not a refund.
 */
@Injectable()
export class ComplaintsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(RateLimitService) private readonly limits: RateLimitService,
  ) {}

  onEvent: (e: ComplaintEvent) => Promise<void> = async () => {};

  async create(userId: string, bookingId: string, input: z.output<typeof createComplaintSchema>) {
    await this.limits.hit([{ key: `complaints:${userId}`, max: C.perUserPerDay, windowSec: 86_400 }]);
    const b = await this.booking(userId, bookingId);
    const now = this.clock.now();
    if (now < b.startsAt) throw new ApiError(422, 'complaint_not_allowed', 'The lesson has not started yet', { reason: 'too_early' });
    const until = new Date(b.endsAt.getTime() + C.windowDays * DAY);
    if (now > until) {
      throw new ApiError(422, 'complaint_not_allowed', 'Too late to complain about this lesson', { reason: 'too_late', windowDays: C.windowDays });
    }
    const againstId = b.studentId === userId ? b.tutorId : b.studentId;
    const rows = await this.db
      .insert(complaints)
      .values({ bookingId, authorId: userId, againstId, type: input.type, text: input.text, createdAt: now, updatedAt: now })
      .onConflictDoNothing()
      .returning();
    if (!rows.length) throw new ApiError(422, 'complaint_not_allowed', 'You already complained about this lesson', { reason: 'exists' });
    await this.onEvent({ type: 'complaint.created', complaintId: rows[0]!.id });
    return this.view(rows[0]!, userId);
  }

  /** Complaints on this lesson that this person wrote or that are about them. */
  async listForBooking(userId: string, bookingId: string) {
    await this.booking(userId, bookingId);
    const rows = await this.db
      .select()
      .from(complaints)
      .where(and(eq(complaints.bookingId, bookingId), or(eq(complaints.authorId, userId), eq(complaints.againstId, userId))))
      .orderBy(desc(complaints.createdAt));
    return { items: rows.map((r) => this.view(r, userId)) };
  }

  async reply(userId: string, id: string, text: string) {
    const r = await this.one(id);
    if (!r || r.againstId !== userId) throw new ApiError(404, 'not_found', 'Complaint not found');
    if (r.reply) throw new ApiError(422, 'complaint_not_allowed', 'Already answered', { reason: 'replied' });
    if (r.status === 'resolved' || r.status === 'rejected') throw new ApiError(422, 'complaint_not_allowed', 'Already closed', { reason: 'closed' });
    const now = this.clock.now();
    const [row] = await this.db.update(complaints).set({ reply: text, repliedAt: now, updatedAt: now }).where(eq(complaints.id, id)).returning();
    await this.onEvent({ type: 'complaint.replied', complaintId: id });
    return this.view(row!, userId);
  }

  // ------------------------------------------------------------ admin

  async adminList(input: z.output<typeof adminListSchema>) {
    const rows = await this.db
      .select()
      .from(complaints)
      .where(input.status ? eq(complaints.status, input.status) : undefined)
      .orderBy(desc(complaints.createdAt))
      .limit(input.limit);
    return { items: await this.adminViews(rows) };
  }

  async adminSetStatus(adminId: string, id: string, input: z.output<typeof adminStatusSchema>) {
    const r = await this.one(id);
    if (!r) throw new ApiError(404, 'not_found', 'Complaint not found');
    const now = this.clock.now();
    const [row] = await this.db
      .update(complaints)
      .set({ status: input.status, resolution: input.resolution ?? r.resolution, handledBy: adminId, handledAt: now, updatedAt: now })
      .where(eq(complaints.id, id))
      .returning();
    await this.onEvent({ type: 'complaint.status', complaintId: id });
    return { before: { status: r.status, resolution: r.resolution }, item: (await this.adminViews([row!]))[0]! };
  }

  async get(id: string) {
    return this.one(id);
  }

  // ------------------------------------------------------------ helpers

  private async one(id: string): Promise<Row | undefined> {
    if (!z.uuid().safeParse(id).success) return undefined;
    const [r] = await this.db.select().from(complaints).where(eq(complaints.id, id));
    return r;
  }

  private async booking(userId: string, id: string) {
    if (!z.uuid().safeParse(id).success) throw new ApiError(404, 'not_found', 'Lesson not found');
    const [b] = await this.db.select().from(bookings).where(eq(bookings.id, id));
    if (!b || (b.studentId !== userId && b.tutorId !== userId)) throw new ApiError(404, 'not_found', 'Lesson not found');
    return b;
  }

  private view(r: Row, userId: string) {
    return {
      id: r.id,
      bookingId: r.bookingId,
      mine: r.authorId === userId,
      type: r.type,
      text: r.text,
      status: r.status,
      reply: r.reply,
      repliedAt: r.repliedAt?.toISOString() ?? null,
      resolution: r.resolution,
      createdAt: r.createdAt.toISOString(),
    };
  }

  private async adminViews(rows: Row[]) {
    const ids = [...new Set(rows.flatMap((r) => [r.authorId, r.againstId]))];
    const people = ids.length ? await this.db.select({ id: users.id, displayName: users.displayName }).from(users).where(inArray(users.id, ids)) : [];
    const name = new Map(people.map((p) => [p.id, p.displayName]));
    const bIds = [...new Set(rows.map((r) => r.bookingId))];
    const bs = bIds.length ? await this.db.select().from(bookings).where(inArray(bookings.id, bIds)) : [];
    return rows.map((r) => {
      const b = bs.find((x) => x.id === r.bookingId)!;
      return {
        id: r.id,
        type: r.type,
        text: r.text,
        status: r.status,
        reply: r.reply,
        repliedAt: r.repliedAt?.toISOString() ?? null,
        resolution: r.resolution,
        handledAt: r.handledAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
        author: { id: r.authorId, displayName: name.get(r.authorId) ?? '' },
        against: { id: r.againstId, displayName: name.get(r.againstId) ?? '' },
        authorRole: r.authorId === b.studentId ? 'student' : 'tutor',
        booking: {
          id: b.id,
          status: b.status,
          startsAt: b.startsAt.toISOString(),
          studentPaidAt: b.studentPaidAt?.toISOString() ?? null,
          tutorReceivedAt: b.tutorReceivedAt?.toISOString() ?? null,
        },
      };
    });
  }
}
