import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, isNull, lte, or } from 'drizzle-orm';
import type { Clock } from '../../common/clock.js';
import { CLOCK, DB } from '../../common/tokens.js';
import type { Db } from '../../infra/db/db.js';
import { tariffLimits, tariffPrices, tariffs } from '../../infra/db/schema.js';
import { toApiLimits } from '../me/entitlements.js';
import { priceTotal } from './pricing.js';

@Injectable()
export class TariffsService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async list(audience?: 'individual' | 'business') {
    const now = this.clock.now();
    const rows = await this.db
      .select()
      .from(tariffs)
      .where(and(eq(tariffs.active, true), eq(tariffs.public, true), audience ? eq(tariffs.audience, audience) : undefined))
      .orderBy(asc(tariffs.sort));
    if (!rows.length) return [];
    const codes = rows.map((r) => r.code);
    const [prices, limits] = await Promise.all([
      this.db
        .select()
        .from(tariffPrices)
        .where(
          and(
            inArray(tariffPrices.tariffCode, codes),
            lte(tariffPrices.validFrom, now),
            or(isNull(tariffPrices.validTo), gt(tariffPrices.validTo, now)),
          ),
        )
        .orderBy(asc(tariffPrices.sort)),
      this.db.select().from(tariffLimits).where(inArray(tariffLimits.tariffCode, codes)),
    ]);

    return rows.map((t) => ({
      code: t.code,
      audience: t.audience as 'individual' | 'business',
      kind: t.kind,
      title: t.title,
      ...(t.description ? { description: t.description } : {}),
      prices: t.priceOnRequest
        ? []
        : prices
            .filter((p) => p.tariffCode === t.code)
            .map((p) => ({
              id: p.id,
              period: p.period,
              months: p.months,
              packSize: p.packSize,
              basePriceTenge: p.priceTenge,
              discountPercent: p.discountPercent,
              ...priceTotal(p),
              perSeat: p.perSeat,
              minSeats: p.minSeats,
            })),
      priceOnRequest: t.priceOnRequest,
      minSeats: t.minSeats,
      includedTutorLessonsPerMonth: t.includedTutorLessonsPerMonth,
      limits: toApiLimits(limits.filter((l) => l.tariffCode === t.code)),
      highlighted: t.highlighted,
    }));
  }
}
