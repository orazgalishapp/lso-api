import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, gt, inArray, or } from 'drizzle-orm';
import { strToU8, zipSync } from 'fflate';
import { RULES } from '../../config/config.js';
import type { Clock } from '../../common/clock.js';
import { ApiError } from '../../common/errors.js';
import { CLOCK, DB } from '../../common/tokens.js';
import type { Db } from '../../infra/db/db.js';
import {
  authSessions,
  bookings,
  lessonOffers,
  lessonPlans,
  tutorAvailabilityRules,
  tutorProfiles,
  tutorTimeOff,
  consentDocuments,
  dataRequests,
  otpRequests,
  studentProfiles,
  userConsents,
  userRoles,
  users,
  aiUsage,
  contentReports,
  dailyActivity,
  gameResults,
  storyBooks,
  storyChapters,
  testAttempts,
  userMistakes,
  userWords,
  lessonQuizResults,
  studySetAssignments,
  studySets,
  lessonRatings,
  studentPlanLessons,
  studentPlanOrders,
  studentPlanPayments,
  studentTags,
  telegramLinks,
} from '../../infra/db/schema.js';
import { ChallengeService } from '../auth/challenge.service.js';
import { RecordingsService } from '../bookings/recordings.service.js';
import { CourseService } from '../course/course.service.js';
import { LessonNotesService } from '../bookings/lesson-notes.service.js';

const DAY = 24 * 60 * 60 * 1000;

/**
 * "Download my data" (vault: «02 Аккаунты и вход», section 9): a ZIP with JSON + CSV + README in kk/ru.
 * Built on request while the data is small; when lessons, AI dialogs and messages arrive it moves to a
 * background job with a 24-hour link (same rules: once a day, only for the signed-in user).
 */
@Injectable()
export class DataExportService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ChallengeService) private readonly challenges: ChallengeService,
    @Inject(RecordingsService) private readonly recordings: RecordingsService,
    @Inject(LessonNotesService) private readonly lessonNotes: LessonNotesService,
    @Inject(CourseService) private readonly course: CourseService,
  ) {}

  async build(userId: string): Promise<{ filename: string; zip: Uint8Array }> {
    const now = this.clock.now();
    const [last] = await this.db
      .select({ createdAt: dataRequests.createdAt })
      .from(dataRequests)
      .where(and(eq(dataRequests.userId, userId), eq(dataRequests.kind, 'export'), gt(dataRequests.createdAt, new Date(now.getTime() - DAY))))
      .orderBy(desc(dataRequests.createdAt))
      .limit(RULES.exportsPerDay);
    if (last) {
      const retryAfter = Math.ceil((last.createdAt.getTime() + DAY - now.getTime()) / 1000);
      throw ApiError.tooMany('rate_limited', Math.max(1, retryAfter));
    }

    const [user] = await this.db.select().from(users).where(eq(users.id, userId));
    if (!user) throw new ApiError(401, 'unauthenticated', 'Not signed in');
    const [roles, [profile], consents, sessions, codes, lessons, plans, [tutorProfile], rules, timeOff] = await Promise.all([
      this.db.select({ role: userRoles.role, grantedAt: userRoles.createdAt }).from(userRoles).where(eq(userRoles.userId, userId)),
      this.db.select().from(studentProfiles).where(eq(studentProfiles.userId, userId)),
      this.db
        .select({
          document: consentDocuments.kind,
          version: consentDocuments.version,
          title: consentDocuments.title,
          granted: userConsents.granted,
          source: userConsents.source,
          ip: userConsents.ip,
          at: userConsents.createdAt,
        })
        .from(userConsents)
        .innerJoin(consentDocuments, eq(consentDocuments.id, userConsents.documentId))
        .where(eq(userConsents.userId, userId))
        .orderBy(userConsents.createdAt),
      this.db.select().from(authSessions).where(eq(authSessions.userId, userId)).orderBy(authSessions.createdAt),
      this.db
        .select({ at: otpRequests.createdAt, channel: otpRequests.channel, purpose: otpRequests.purpose, status: otpRequests.status })
        .from(otpRequests)
        // Sign-up codes are logged before the account exists, so also match the (hashed) own phone and email.
        .where(or(eq(otpRequests.userId, userId), inArray(otpRequests.destinationHash, this.ownDestinationHashes(user))))
        .orderBy(otpRequests.createdAt),
      this.db
        .select()
        .from(bookings)
        .where(or(eq(bookings.studentId, userId), eq(bookings.tutorId, userId)))
        .orderBy(bookings.startsAt),
      this.db.select().from(lessonPlans).where(eq(lessonPlans.tutorId, userId)).orderBy(lessonPlans.createdAt),
      this.db.select().from(tutorProfiles).where(eq(tutorProfiles.userId, userId)),
      this.db.select().from(tutorAvailabilityRules).where(eq(tutorAvailabilityRules.tutorId, userId)),
      this.db.select().from(tutorTimeOff).where(eq(tutorTimeOff.tutorId, userId)),
    ]);
    const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

    const account = {
      id: user.id,
      status: user.status,
      displayName: user.displayName,
      phone: user.phoneE164,
      phoneVerifiedAt: user.phoneVerifiedAt,
      email: user.email,
      emailVerifiedAt: user.emailVerifiedAt,
      hasPassword: Boolean(user.passwordHash),
      birthDate: user.birthDate,
      ageCheckMethod: user.ageCheckMethod,
      uiLang: user.uiLang,
      timezone: user.timezone,
      signupSource: user.signupSource,
      createdAt: user.createdAt,
      lastLoginAt: user.lastLoginAt,
      deletionScheduledAt: user.deletionScheduledAt,
      roles,
    };
    const learning = profile
      ? {
          explainLang: profile.explainLang,
          level: profile.level,
          levelSource: profile.levelSource,
          goals: profile.goals,
          minutesPerDay: profile.minutesPerDay,
          reminderTime: profile.reminderTime,
          pastObstacles: profile.pastObstacles,
          interests: profile.interests,
          interestsOther: profile.interestsOther,
          spokenLanguages: profile.spokenLanguages,
          aiStrictness: profile.aiStrictness,
          shareMistakesWithTutor: profile.shareMistakesWithTutor,
          allowLessonRecording: profile.allowLessonRecording,
          onboardingCompletedAt: profile.onboardingCompletedAt,
        }
      : null;
    const consentRows = consents.map((c) => ({
      date: c.at.toISOString(),
      document: c.document,
      version: c.version,
      title_ru: c.title.ru,
      granted: c.granted ? 'yes' : 'no',
      source: c.source,
      ip: c.ip ?? '',
    }));
    const sessionRows = sessions.map((s) => ({
      signed_in: s.createdAt.toISOString(),
      last_active: s.lastSeenAt.toISOString(),
      ended: s.revokedAt?.toISOString() ?? '',
      ip: s.ip ?? '',
      browser: s.userAgent ?? '',
    }));
    // The other person is shown only by role: their id and name are their data, not yours.
    const lessonRows = lessons.map((b) => ({
      starts: b.startsAt.toISOString(),
      ends: b.endsAt.toISOString(),
      my_role: b.studentId === userId ? 'student' : 'tutor',
      kind: b.kind,
      status: b.status,
      started: b.startedAt?.toISOString() ?? '',
      cancelled: b.cancelledAt?.toISOString() ?? '',
      cancel_reason: b.cancelledBy === userId ? (b.cancelReason ?? '') : '',
      booked: b.createdAt.toISOString(),
    }));
    const codeRows = codes.map((c) => ({ date: c.at.toISOString(), channel: c.channel, purpose: c.purpose, status: c.status }));

    const files: Record<string, Uint8Array> = {
      'README_ru.txt': strToU8(README_RU),
      'README_kk.txt': strToU8(README_KK),
      'account.json': json(account),
      'learning_profile.json': json(learning),
      'consents.json': json(consentRows),
      'consents.csv': csv(consentRows),
      'sessions.csv': csv(sessionRows),
      'codes_sent.csv': csv(codeRows),
      'lessons.csv': csv(lessonRows),
      'tutor_schedule.json': json({
        status: tutorProfile?.status ?? null,
        bio: tutorProfile?.bio ?? null,
        timezone: 'Asia/Almaty',
        week: rules.map((r) => ({ weekday: r.weekday, start: hhmm(r.startMin), end: hhmm(r.endMin) })),
        timeOff: timeOff.map((o) => ({ starts: o.startsAt, ends: o.endsAt })),
      }),
      'lesson_plans.json': json(plans.map((p) => ({ title: p.title, level: p.level, content: p.content, created: p.createdAt, updated: p.updatedAt }))),
      'lesson_recordings.json': json(
        (await this.recordings.listForUser(userId)).map((r) => ({
          lesson: r.bookingId,
          status: r.status,
          started: r.startedAt,
          ended: r.endedAt,
          durationSec: r.durationSec,
          deleteAfter: r.deleteAfter,
        })),
      ),
      'lesson_notes.json': json(await this.lessonNotes.forUser(userId)),
      'course_steps.json': json(await this.course.forUser(userId)),
      'lesson_ratings.json': json(
        (await this.db.select().from(lessonRatings).where(or(eq(lessonRatings.studentId, userId), eq(lessonRatings.tutorId, userId)))).map((r) => ({
          lesson: r.bookingId,
          role: r.studentId === userId ? 'student' : 'tutor',
          stars: r.stars,
          tags: r.tags,
          comment: r.comment,
          at: r.updatedAt,
        })),
      ),
      'study_sets.json': json({
        made: (await this.db.select().from(studySets).where(eq(studySets.ownerId, userId))).map((s) => ({
          title: s.title,
          kind: s.kind,
          level: s.level,
          words: s.words,
          labels: s.labels,
          shared: s.shared,
          picture: s.pictureId ? 'kept on UiLearn servers; open the set to see it' : null,
          updated: s.updatedAt,
        })),
        given: (await this.db.select().from(studySetAssignments).where(or(eq(studySetAssignments.studentId, userId), eq(studySetAssignments.tutorId, userId)))).map((a) => ({
          set: a.setId,
          role: a.studentId === userId ? 'student' : 'tutor',
          bestScore: a.bestScore,
          total: a.total,
          at: a.createdAt,
        })),
      }),
      'lesson_quizzes.json': json(
        (await this.db.select().from(lessonQuizResults).where(eq(lessonQuizResults.studentId, userId))).map((q) => ({
          lesson: q.bookingId,
          score: q.score,
          total: q.total,
          bestScore: q.bestScore,
          attempts: q.attempts,
          missed: q.missed,
          at: q.updatedAt,
        })),
      ),
    };
    // Learning: words, mistakes, level tests, practice days, AI usage (no texts are stored).
    const [words, mistakes, tests, days, ai, books, games, reports] = await Promise.all([
      this.db.select().from(userWords).where(eq(userWords.userId, userId)),
      this.db.select().from(userMistakes).where(eq(userMistakes.userId, userId)),
      this.db.select().from(testAttempts).where(eq(testAttempts.userId, userId)),
      this.db.select().from(dailyActivity).where(eq(dailyActivity.userId, userId)),
      this.db.select().from(aiUsage).where(eq(aiUsage.userId, userId)),
      this.db
        .select({ book: storyBooks, chapter: storyChapters.chapter, story: storyChapters.story })
        .from(storyBooks)
        .leftJoin(storyChapters, eq(storyChapters.bookId, storyBooks.id))
        .where(eq(storyBooks.userId, userId)),
      this.db.select().from(gameResults).where(eq(gameResults.userId, userId)),
      this.db.select().from(contentReports).where(eq(contentReports.userId, userId)),
    ]);
    files['my_words.json'] = json(words.map((w) => ({ en: w.en, tr: w.tr, example: w.example, source: w.source, dueAt: w.dueAt, reps: w.reps, added: w.createdAt })));
    files['my_mistakes.json'] = json(mistakes.map((m) => ({ topic: m.tag, wrong: m.wrong, right: m.right, source: m.source, markedBy: m.markedBy, at: m.createdAt })));
    files['level_tests.json'] = json(tests.map((x) => ({ status: x.status, level: x.resultLevel, scores: x.scores, weakTopics: x.weakTags, started: x.createdAt, finished: x.finishedAt })));
    files['practice_days.json'] = json(days.map((d) => ({ day: d.day, minutes: d.minutes, speakingMinutes: d.speakingMinutes })));
    files['ai_usage.json'] = json(ai.map((a) => ({ feature: a.feature, provider: a.provider, model: a.model, ok: a.ok, at: a.createdAt })));
    files['my_books.json'] = json(books.map((b) => ({ book: b.book.title, topic: b.book.topic, created: b.book.createdAt, chapter: b.chapter, story: b.story })));
    files['games_played.json'] = json(games.map((g) => ({ game: g.template, topic: g.topic, level: g.level, score: g.score, maxScore: g.maxScore, correct: g.correct, total: g.total, minutes: g.minutes, at: g.createdAt })));
    files['reported_mistakes.json'] = json(reports.map((r) => ({ kind: r.kind, topic: r.topic, comment: r.comment, status: r.status, at: r.createdAt })));
    const [tg] = await this.db.select().from(telegramLinks).where(eq(telegramLinks.userId, userId));
    files['telegram.json'] = json(tg ? { chatId: tg.chatId, linkedAt: tg.linkedAt, notifications: tg.notifications } : null);
    const [paid, orders, used] = await Promise.all([
      this.db.select().from(studentPlanPayments).where(eq(studentPlanPayments.studentId, userId)).orderBy(studentPlanPayments.createdAt),
      this.db.select().from(studentPlanOrders).where(eq(studentPlanOrders.studentId, userId)).orderBy(studentPlanOrders.createdAt),
      this.db.select().from(studentPlanLessons).where(eq(studentPlanLessons.studentId, userId)).orderBy(studentPlanLessons.startedAt),
    ]);
    files['lesson_sets.json'] = json({
      payments: paid.map((p) => ({ kind: p.method, amountKzt: p.amountKzt, lessons: p.lessons, clubPasses: p.clubPasses, from: p.periodFrom, to: p.periodTo, at: p.createdAt })),
      orders: orders.map((o) => ({ code: o.code, lessons: o.lessons, amountKzt: o.amountKzt, status: o.status, at: o.createdAt })),
      lessonsUsed: used.map((l) => ({ lesson: l.lessonId, at: l.startedAt })),
    });
    files['labels.json'] = json((await this.db.select({ label: studentTags.tag, at: studentTags.createdAt }).from(studentTags).where(eq(studentTags.studentId, userId))));
    const offers = await this.db
      .select()
      .from(lessonOffers)
      .where(or(eq(lessonOffers.studentId, userId), eq(lessonOffers.tutorId, userId)))
      .orderBy(lessonOffers.createdAt);
    files['lesson_offers.json'] = json(
      offers.map((o) => ({ myRole: o.tutorId === userId ? 'tutor' : 'student', startsAt: o.startsAt, status: o.status, bookingId: o.bookingId, at: o.createdAt })),
    );
    const zip = zipSync(files, { level: 6, mtime: now });
    await this.db.insert(dataRequests).values({ userId, kind: 'export', status: 'completed', completedAt: now, createdAt: now, updatedAt: now });
    return { filename: `lso-my-data-${now.toISOString().slice(0, 10)}.zip`, zip };
  }

  private ownDestinationHashes(user: { phoneE164: string | null; email: string | null }) {
    const own = [user.phoneE164, user.email].filter((d): d is string => Boolean(d));
    return own.length ? own.map((d) => this.challenges.destinationHash(d)) : ['-'];
  }
}

const json = (v: unknown) => strToU8(JSON.stringify(v, null, 2));

/** CSV with a BOM so Excel opens Cyrillic correctly. */
function csv(rows: Record<string, string>[]): Uint8Array {
  if (!rows.length) return strToU8('﻿');
  const cols = Object.keys(rows[0]!);
  const cell = (v: string) => (/[",\n;]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return strToU8('﻿' + [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c] ?? '')).join(','))].join('\r\n'));
}

const README_RU = `Ваши данные в UiLearn

account.json           — аккаунт: имя, телефон, email, дата рождения, язык, роли, когда создан.
learning_profile.json  — анкета и настройки обучения: цели, время в день, уровень.
consents.json / .csv   — какие документы и согласия вы принимали или отзывали, версии и даты.
sessions.csv           — входы с устройств: когда, с какого IP и браузера.
codes_sent.csv         — когда и куда отправлялись коды (без самих кодов).
lessons.csv            — уроки с преподавателем: время, ваша роль, статус, отмены.
lesson_plans.json      — ваши планы уроков (для преподавателей).
tutor_schedule.json    — «о себе», расписание недели и отпуск (для преподавателей).
lesson_recordings.json — записи уроков (если оба согласились): когда, сколько длились, когда удалятся.
lesson_notes.json — конспекты уроков: слова, ошибки, слайды и игры, которые отметил преподаватель, и когда.
course_steps.json — путь по курсу: какие уроки платформы пройдены, где остановились и заметки преподавателя.
lesson_ratings.json — оценки уроков: которые вы поставили (ученик) или получили (преподаватель).
lesson_quizzes.json — квизы после уроков: результат, лучший результат, число попыток и что не получилось.
study_sets.json — наборы для практики: которые вы сделали (преподаватель) и которые вам дали или вы дали ученикам.
                         Само видео смотрите и скачивайте в «Мои уроки».
my_words.json / my_mistakes.json / level_tests.json / practice_days.json — слова, ошибки, тесты уровня, минуты по дням.
my_books.json          — ваши книги: истории и главы.
games_played.json      — сыгранные игры: тема, очки, сколько минут.
reported_mistakes.json — ваши сообщения об ошибках в играх и историях.
ai_usage.json          — когда вы пользовались ИИ (без текстов).
labels.json            — метки, которые школа поставила вам для бесплатных уроков.
lesson_sets.json       — наборы уроков с Асель: оплаты, выбранные наборы, пройденные уроки.
telegram.json          — подключённый Telegram: номер чата с ботом и когда подключён.
lesson_offers.json     — время уроков, которое предложил преподаватель, и ответы.

Файлы .csv открываются в Excel, файлы .json — в любом текстовом редакторе.
Пароль хранится только в виде необратимого отпечатка, поэтому его в выгрузке нет.
Когда появятся диалоги с ИИ, слова и платежи, они тоже будут в этом архиве.
Вопросы: поддержка UiLearn.
`;

const README_KK = `UiLearn платформасындағы деректеріңіз

account.json           — аккаунт: аты, телефон, email, туған күні, тілі, рөлдері, қашан ашылғаны.
learning_profile.json  — сауалнама және оқу баптаулары: мақсаттар, күніне уақыт, деңгей.
consents.json / .csv   — қандай құжаттар мен келісімдерді қабылдағаныңыз немесе қайтарып алғаныңыз, нұсқалары мен күндері.
sessions.csv           — құрылғылардан кірулер: қашан, қай IP және браузерден.
codes_sent.csv         — кодтар қашан және қайда жіберілгені (кодтардың өзі жоқ).
lessons.csv            — мұғаліммен сабақтар: уақыты, сіздің рөліңіз, мәртебесі, болдырмаулар.
lesson_plans.json      — сіздің сабақ жоспарларыңыз (мұғалімдер үшін).
tutor_schedule.json    — «өзім туралы», апта кестесі және демалыс (мұғалімдер үшін).
lesson_recordings.json — сабақ жазбалары (екеуі келіскен болса): қашан, қанша уақыт, қашан өшіріледі.
lesson_notes.json — сабақ конспектілері: мұғалім белгілеген сөздер, қателер, слайдтар мен ойындар және уақыты.
course_steps.json — курс бойынша жол: платформаның қай сабақтары өтілді, қай жерде тоқтады және мұғалімнің жазбалары.
lesson_ratings.json — сабақ бағалары: сіз қойған (оқушы) немесе алған (мұғалім).
lesson_quizzes.json — сабақтан кейінгі квиздер: нәтиже, ең жақсы нәтиже, әрекет саны және не шықпады.
study_sets.json — жаттығу жиындары: сіз жасағандар (мұғалім) және сізге берілген не сіз оқушыларға бергендер.
                         Бейненің өзін «Менің сабақтарым» бөлімінде көріп, жүктеп алыңыз.
my_words.json / my_mistakes.json / level_tests.json / practice_days.json — сөздер, қателер, деңгей тесттері, күндік минуттар.
my_books.json          — кітаптарыңыз: әңгімелер мен тараулар.
games_played.json      — ойналған ойындар: тақырып, ұпай, неше минут.
reported_mistakes.json — ойындар мен әңгімелердегі қателер туралы хабарламаларыңыз.
ai_usage.json          — ЖИ-ді қашан қолданғаныңыз (мәтінсіз).
labels.json            — тегін сабақтар үшін мектеп сізге қойған белгілер.
lesson_sets.json       — Әсельмен сабақтар жинақтары: төлемдер, таңдалған жинақтар, өтілген сабақтар.
telegram.json          — қосылған Telegram: ботпен чат нөмірі және қашан қосылғаны.
lesson_offers.json     — оқытушы ұсынған сабақ уақыттары және жауаптар.

.csv файлдары Excel-де, .json файлдары кез келген мәтіндік редакторда ашылады.
Құпиясөз тек қайтымсыз із түрінде сақталады, сондықтан ол мұнда жоқ.
ЖИ-мен диалогтар, сөздер және төлемдер пайда болғанда, олар да осы мұрағатта болады.
Сұрақтар: UiLearn қолдау қызметі.
`;
