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
  consentDocuments,
  dataRequests,
  otpRequests,
  studentProfiles,
  userConsents,
  userRoles,
  users,
} from '../../infra/db/schema.js';
import { ChallengeService } from '../auth/challenge.service.js';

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
    const [roles, [profile], consents, sessions, codes] = await Promise.all([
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
    ]);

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
    };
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

const README_RU = `Ваши данные в LSO English

account.json           — аккаунт: имя, телефон, email, дата рождения, язык, роли, когда создан.
learning_profile.json  — анкета и настройки обучения: цели, время в день, уровень.
consents.json / .csv   — какие документы и согласия вы принимали или отзывали, версии и даты.
sessions.csv           — входы с устройств: когда, с какого IP и браузера.
codes_sent.csv         — когда и куда отправлялись коды (без самих кодов).

Файлы .csv открываются в Excel, файлы .json — в любом текстовом редакторе.
Пароль хранится только в виде необратимого отпечатка, поэтому его в выгрузке нет.
Когда появятся уроки, диалоги с ИИ, слова и платежи, они тоже будут в этом архиве.
Вопросы: поддержка LSO English.
`;

const README_KK = `LSO English-тегі деректеріңіз

account.json           — аккаунт: аты, телефон, email, туған күні, тілі, рөлдері, қашан ашылғаны.
learning_profile.json  — сауалнама және оқу баптаулары: мақсаттар, күніне уақыт, деңгей.
consents.json / .csv   — қандай құжаттар мен келісімдерді қабылдағаныңыз немесе қайтарып алғаныңыз, нұсқалары мен күндері.
sessions.csv           — құрылғылардан кірулер: қашан, қай IP және браузерден.
codes_sent.csv         — кодтар қашан және қайда жіберілгені (кодтардың өзі жоқ).

.csv файлдары Excel-де, .json файлдары кез келген мәтіндік редакторда ашылады.
Құпиясөз тек қайтымсыз із түрінде сақталады, сондықтан ол мұнда жоқ.
Сабақтар, ЖИ-мен диалогтар, сөздер және төлемдер пайда болғанда, олар да осы мұрағатта болады.
Сұрақтар: LSO English қолдау қызметі.
`;
