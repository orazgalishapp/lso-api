import { and, eq } from 'drizzle-orm';
import type { Db } from '../infra/db/db.js';
import { consentDocuments, tariffLimits, tariffPrices, tariffs } from '../infra/db/schema.js';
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
  });
}
