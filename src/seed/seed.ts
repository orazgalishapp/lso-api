import { and, eq } from 'drizzle-orm';
import type { Db } from '../infra/db/db.js';
import { consentDocuments, courseLessons, tariffLimits, tariffPrices, tariffs, testQuestions } from '../infra/db/schema.js';
import { COURSES } from './course/index.js';
import { testQuestionsSeed } from './test-questions.js';
import { consentDocumentsSeed, tariffsSeed } from './data.js';

/** Seeded prices are valid from a fixed date, not from the moment the seed ran. */
const PRICES_VALID_FROM = new Date('2026-12-01T00:00:00Z');

/**
 * Idempotent: safe to run many times. Existing tariffs keep their prices
 * (prices are history; the admin changes them), only missing rows are added.
 */
export async function seedReferenceData(db: Db) {
  await db.transaction(async (tx) => {
    for (const doc of consentDocumentsSeed) {
      await tx.insert(consentDocuments).values(doc).onConflictDoNothing();
    }
    for (const t of tariffsSeed) {
      const { prices, limits, ...row } = t;
      const inserted = await tx.insert(tariffs).values(row).onConflictDoNothing().returning({ code: tariffs.code });
      if (inserted.length > 0) {
        let sort = 0;
        for (const p of prices) {
          await tx.insert(tariffPrices).values({ tariffCode: t.code, sort: sort++, validFrom: PRICES_VALID_FROM, ...p });
        }
      }
      for (const [feature, value] of Object.entries(limits)) {
        const existing = await tx
          .select()
          .from(tariffLimits)
          .where(and(eq(tariffLimits.tariffCode, t.code), eq(tariffLimits.feature, feature)));
        if (existing.length === 0) await tx.insert(tariffLimits).values({ tariffCode: t.code, feature, value });
      }
    }
    // Platform course: the code is the source (copied from the methodology vault), so edits replace what is stored.
    for (const c of COURSES)
      for (const raw of c.lessons) {
        const l = raw as { lso_lesson: string; lso_module: string; level: string; lesson_number: number; title_en: string; objective_ru: string; objective_kk: string | null };
        const row = {
          course: c.id,
          level: l.level,
          module: l.lso_module,
          moduleTitle: c.modules[l.lso_module]!,
          position: l.lesson_number,
          title: l.title_en,
          objective: { ru: l.objective_ru, kk: l.objective_kk },
          content: raw,
          active: true,
        };
        await tx
          .insert(courseLessons)
          .values({ id: l.lso_lesson, ...row })
          .onConflictDoUpdate({ target: courseLessons.id, set: { ...row, updatedAt: new Date() } });
      }
    // Level test bank: missing questions are added by code; edited ones are kept (the methodist owns them).
    for (const q of testQuestionsSeed) {
      await tx
        .insert(testQuestions)
        .values({
          code: q.code,
          section: q.section,
          level: q.level,
          type: 'choice',
          body: { question: q.q, options: q.o, answer: q.a, explain: { kk: q.kk, ru: q.ru } },
          grammarTags: q.tags ?? [],
        })
        .onConflictDoNothing();
    }
  });
}
