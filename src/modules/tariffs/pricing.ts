/**
 * Price math lives on the server so the site and the checkout always agree.
 * total = price × months × (100 − discount) / 100, rounded down to whole tenge.
 */
export function priceTotal(p: { priceTenge: number; months: number; discountPercent: number; period: string }) {
  const units = p.period === 'pack' ? 1 : p.months;
  const totalTenge = Math.floor((p.priceTenge * units * (100 - p.discountPercent)) / 100);
  const perMonthTenge = p.period === 'pack' ? null : Math.floor(totalTenge / p.months);
  return { totalTenge, perMonthTenge };
}
