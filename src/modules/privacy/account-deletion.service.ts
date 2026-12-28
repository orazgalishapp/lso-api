import { createHmac, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { and, count, eq, gt, inArray, lte, ne, or } from 'drizzle-orm';
import type { Response } from 'express';
import { type AppConfig, RULES } from '../../config/config.js';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { localDate } from '../../common/text.js';
import { CLOCK, CONFIG, DB, EMAIL_SENDER } from '../../common/tokens.js';
import type { Db } from '../../infra/db/db.js';
import { authSessions, bookings, courseSteps, lessonOffers, lessonTopics, lessonQuizResults, studyPictures, telegramLessonMessages, telegramLinks, studySetAssignments, studySets, lessonRatings, dailyActivity, siteEvents, dataRequests, notificationSettings, testAttempts, userMistakes, userWords, lessonPlans, tutorAvailabilityRules, tutorTimeOff, otpRequests, giftGrants, studentPlanLessons, studentPlanOrders, studentTags, studentProfiles, tutorProfiles, userConsents, userRoles, users } from '../../infra/db/schema.js';
import { type EmailSender, type Lang, texts } from '../../infra/messaging/senders.js';
import { SessionService } from '../auth/session.service.js';
import { RecordingsService } from '../bookings/recordings.service.js';
import { ReauthService } from './reauth.service.js';

const DAY = 24 * 60 * 60 * 1000;

/**
 * Account deletion (vault: «02 Аккаунты и вход», section 8):
 * request → status `deleting`, all sessions end → 30 days to restore → the job anonymises the account.
 */
@Injectable()
export class AccountDeletionService {
  private readonly log = new Logger('AccountDeletion');

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(EMAIL_SENDER) private readonly email: EmailSender,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(ReauthService) private readonly reauth: ReauthService,
    @Inject(RecordingsService) private readonly recordings: RecordingsService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  /** HMAC of a contact with the server secret, kept in the consent journal after anonymisation (lawyer task Б6). */
  subjectHash(contact: string): string | null {
    const pepper = this.config.CONSENT_EMAIL_PEPPER;
    return pepper ? createHmac('sha256', pepper).update(contact.trim().toLowerCase()).digest('hex') : null;
  }

  async request(userId: string, sessionId: string, res: Response) {
    await this.reauth.require(sessionId);
    const r = await this.schedule(userId);
    await this.reauth.consume(sessionId);
    this.sessions.clearCookie(res);
    return r;
  }

  /**
   * The person asked UiLearn to delete their account (by email, phone, letter) and the admin checked it is them.
   * Same as the person doing it themselves: 30 days to change their mind (they can sign in and cancel), sessions end,
   * an email is sent. The admin's reason goes to the audit log, not here.
   */
  async requestByAdmin(userId: string) {
    return this.schedule(userId);
  }

  private async schedule(userId: string) {
    const now = this.clock.now();
    const scheduledAt = new Date(now.getTime() + RULES.deletionGraceDays * DAY);
    const user = await this.db.transaction(async (tx) => {
      const [u] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
      if (!u || u.status !== 'active') throw new ApiError(403, 'forbidden', 'Account cannot be deleted in this state');
      // A tutor first cancels (or gives) their future lessons: students must not be left waiting. No earnings are held
      // by UiLearn (students pay tutors directly), so there is nothing else to settle.
      const [future] = await tx
        .select({ n: count() })
        .from(bookings)
        .where(and(eq(bookings.tutorId, userId), inArray(bookings.status, ['booked', 'in_progress']), gt(bookings.endsAt, now)));
      if (Number(future?.n ?? 0) > 0) {
        throw new ApiError(422, 'account_has_future_lessons', 'Cancel your future lessons with students first', { lessons: Number(future!.n) });
      }
      await tx.update(users).set({ status: 'deleting', deletionScheduledAt: scheduledAt, updatedAt: now }).where(eq(users.id, userId));
      await tx.insert(dataRequests).values({ userId, kind: 'delete', status: 'scheduled', scheduledFor: scheduledAt, createdAt: now, updatedAt: now });
      await this.sessions.revokeAllForUser(userId, tx);
      return u;
    });
    if (user.email) {
      const lang = user.uiLang as Lang;
      const date = localDate(scheduledAt, RULES.timezone);
      await this.email.send({ to: user.email, subject: texts.emailDeletionScheduledSubject(lang), text: texts.emailDeletionScheduled(lang, date) });
    }
    return { status: 'deleting' as const, scheduledAt: scheduledAt.toISOString() };
  }

  async cancel(userId: string) {
    const now = this.clock.now();
    await this.db.transaction(async (tx) => {
      const [u] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
      if (!u || u.status !== 'deleting') throw new ApiError(404, 'not_found', 'No deletion to cancel');
      await tx.update(users).set({ status: 'active', deletionScheduledAt: null, updatedAt: now }).where(eq(users.id, userId));
      await tx
        .update(dataRequests)
        .set({ status: 'cancelled', updatedAt: now })
        .where(and(eq(dataRequests.userId, userId), eq(dataRequests.kind, 'delete'), eq(dataRequests.status, 'scheduled')));
    });
    return { status: 'active' as const };
  }

  /**
   * Background job: anonymise accounts whose 30 days are over. Safe to run often and in parallel
   * (each account is locked and re-checked). Returns how many accounts were processed.
   */
  async purgeDue(limit = 100): Promise<number> {
    const now = this.clock.now();
    const due = await this.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.status, 'deleting'), lte(users.deletionScheduledAt, now)))
      .limit(limit);
    let done = 0;
    for (const { id } of due) {
      try {
        if (await this.purgeOne(id, now)) {
          // Recordings show this person's face and voice: removed for both sides (files are outside the database).
          await this.recordings.removeForUser(id);
          done += 1;
        }
      } catch (err) {
        this.log.error(`purge failed for one account: ${(err as Error).message}`); // id only in DB, not in logs
      }
    }
    return done;
  }

  /**
   * What is removed and what is kept is listed in the vault (section 8.4). Today the account has:
   * profile → removed; booked lessons → cancelled (past lessons kept for tutor pay); lesson recordings → removed; roles, student/tutor profiles, lesson plans, week template and time off, sessions → removed; code journal → unlinked;
   * consent journal → kept (lawyer sets the period). Later modules add their own steps here
   * (AI dialogs, words, messages → "Сообщение удалено", payments → anonymised, not removed).
   */
  private async purgeOne(userId: string, now: Date) {
    return this.db.transaction(async (tx) => {
      const [u] = await tx.select().from(users).where(eq(users.id, userId)).for('update');
      if (!u || u.status !== 'deleting' || !u.deletionScheduledAt || u.deletionScheduledAt > now) return false;
      // The consent journal is kept (RULES.retention); it keeps only a keyed hash of the address, not the address.
      const contact = u.email ?? u.phoneE164;
      const hash = contact ? this.subjectHash(contact) : null;
      if (hash) await tx.update(userConsents).set({ subjectHash: hash }).where(eq(userConsents.userId, userId));
      await tx.delete(authSessions).where(eq(authSessions.userId, userId));
      await tx.delete(studentProfiles).where(eq(studentProfiles.userId, userId));
      await tx.delete(tutorProfiles).where(eq(tutorProfiles.userId, userId));
      await tx.delete(userRoles).where(eq(userRoles.userId, userId));
      // Sets of lessons: what was paid stays for the accounts (no name in it); the rest goes.
      await tx.delete(studentTags).where(eq(studentTags.studentId, userId));
      await tx.delete(giftGrants).where(eq(giftGrants.studentId, userId));
      await tx.delete(studentPlanLessons).where(eq(studentPlanLessons.studentId, userId));
      await tx.delete(studentPlanOrders).where(and(eq(studentPlanOrders.studentId, userId), ne(studentPlanOrders.status, 'confirmed')));
      // Learning data is personal: gone. (ai_usage keeps tokens and cost for the books; it has no text.)
      await tx.delete(userWords).where(eq(userWords.userId, userId));
      await tx.delete(userMistakes).where(eq(userMistakes.userId, userId));
      await tx.delete(testAttempts).where(eq(testAttempts.userId, userId));
      await tx.delete(dailyActivity).where(eq(dailyActivity.userId, userId));
      // Site visits stay as anonymous counts: the link to the person is removed.
      await tx.update(siteEvents).set({ userId: null }).where(eq(siteEvents.userId, userId));
      await tx.delete(courseSteps).where(eq(courseSteps.studentId, userId));
      // Lesson topics a tutor set for a student: gone whichever side leaves.
      await tx.delete(lessonTopics).where(or(eq(lessonTopics.studentId, userId), eq(lessonTopics.tutorId, userId)));
      await tx.delete(lessonOffers).where(or(eq(lessonOffers.studentId, userId), eq(lessonOffers.tutorId, userId)));
      // Ratings the student gave, and ratings about a tutor who leaves.
      await tx.delete(lessonRatings).where(or(eq(lessonRatings.studentId, userId), eq(lessonRatings.tutorId, userId)));
      await tx.delete(lessonQuizResults).where(eq(lessonQuizResults.studentId, userId));
      // Steps a tutor wrote stay with the student (their history); the tutor's user row is anonymised below.
      await tx.delete(telegramLessonMessages).where(eq(telegramLessonMessages.userId, userId));
      await tx.delete(telegramLinks).where(eq(telegramLinks.userId, userId));
      await tx.delete(notificationSettings).where(eq(notificationSettings.userId, userId));
      await tx.update(otpRequests).set({ userId: null }).where(eq(otpRequests.userId, userId));
      // Future lessons can't happen without this person: free the tutor's time and tell the other side via status.
      for (const [col, status] of [
        [bookings.studentId, 'cancelled_by_student'],
        [bookings.tutorId, 'cancelled_by_tutor'],
      ] as const) {
        await tx
          .update(bookings)
          .set({ status, cancelledAt: now, cancelledBy: userId, cancelReason: 'account_deleted', updatedAt: now })
          .where(and(eq(col, userId), eq(bookings.status, 'booked')));
      }
      // A tutor's own lesson plans are their work: removed (lessons that used them keep going without a plan).
      await tx.delete(lessonPlans).where(eq(lessonPlans.tutorId, userId));
      // Study sets: own sets (with who they were given to) and pictures; sets given to me.
      await tx.delete(studySetAssignments).where(or(eq(studySetAssignments.studentId, userId), eq(studySetAssignments.tutorId, userId)));
      await tx.delete(studySets).where(eq(studySets.ownerId, userId));
      await tx.delete(studyPictures).where(eq(studyPictures.ownerId, userId));
      await tx.delete(tutorAvailabilityRules).where(eq(tutorAvailabilityRules.tutorId, userId));
      await tx.delete(tutorTimeOff).where(eq(tutorTimeOff.tutorId, userId));
      await tx
        .update(users)
        .set({
          status: 'deleted',
          phoneE164: null,
          phoneVerifiedAt: null,
          email: null,
          emailVerifiedAt: null,
          passwordHash: null,
          birthDate: null,
          displayName: 'deleted',
          signupSource: null,
          blockedReason: null,
          lastLoginAt: null,
          aiPseudonym: randomUUID(), // old AI logs can no longer be linked to this row
          deletionScheduledAt: null,
          deletedAt: now,
          updatedAt: now,
        })
        .where(eq(users.id, userId));
      await tx
        .update(dataRequests)
        .set({ status: 'completed', completedAt: now, updatedAt: now })
        .where(and(eq(dataRequests.userId, userId), eq(dataRequests.kind, 'delete'), eq(dataRequests.status, 'scheduled')));
      return true;
    });
  }
}
