/**
 * What a seller's year adds up to, and whether DAC7 reports them (Annex V, Section I.B).
 *
 * Pure: quarters in, summary out, so the threshold is a table-testable rule. A goods
 * seller is NOT reported when they made FEWER than 30 sales AND received NO MORE than
 * EUR 2,000; either line crossed and they are. The EUR test can only be made from EUR:
 * Mercaria holds no FX rate for the period it could defend, so a seller with
 * consideration in another currency is `goodsExempt: null` and reported. Reporting a
 * seller who was exempt is the recoverable mistake; not reporting one who was not is
 * the other kind.
 */

import {
  DAC7_GOODS_CONSIDERATION_THRESHOLD_EUR_MINOR,
  DAC7_GOODS_SALES_THRESHOLD,
  assertSafeMoneyAmount,
  type Dac7QuarterDTO,
  type Dac7YearSummaryDTO,
} from '@mercaria/shared-types';

export function toQuarterDTO(row: {
  quarter: number;
  currency: string;
  salesCount: number;
  considerationAmount: number;
  feesAmount: number;
}): Dac7QuarterDTO {
  assertSafeMoneyAmount(row.considerationAmount, 'dac7 consideration');
  assertSafeMoneyAmount(row.feesAmount, 'dac7 fees');
  return {
    quarter: row.quarter as 1 | 2 | 3 | 4,
    currency: row.currency,
    salesCount: row.salesCount,
    considerationAmount: row.considerationAmount,
    feesAmount: row.feesAmount,
  };
}

function sumBy(rows: readonly Dac7QuarterDTO[], pick: (row: Dac7QuarterDTO) => number) {
  const totals: Record<string, number> = {};
  for (const row of rows) totals[row.currency] = (totals[row.currency] ?? 0) + pick(row);
  return totals;
}

export function buildYearSummary(
  year: number,
  quarters: readonly Dac7QuarterDTO[],
  profileOnFile: boolean,
): Dac7YearSummaryDTO {
  const totalSales = quarters.reduce((sum, row) => sum + row.salesCount, 0);
  const consideration = sumBy(quarters, (row) => row.considerationAmount);
  const fees = sumBy(quarters, (row) => row.feesAmount);

  const currencies = Object.keys(consideration).filter((currency) => consideration[currency]! > 0);
  const onlyEur = currencies.every((currency) => currency === 'EUR');
  let goodsExempt: boolean | null;
  if (!onlyEur) goodsExempt = null;
  else {
    goodsExempt =
      totalSales < DAC7_GOODS_SALES_THRESHOLD &&
      (consideration.EUR ?? 0) <= DAC7_GOODS_CONSIDERATION_THRESHOLD_EUR_MINOR;
  }
  return {
    year,
    quarters,
    totalSales,
    considerationByCurrency: consideration,
    feesByCurrency: fees,
    goodsExempt,
    reportable: totalSales > 0 && goodsExempt !== true,
    profileOnFile,
  };
}
