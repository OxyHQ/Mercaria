/**
 * Rebuild the DAC7 quarterly totals of one calendar year from `orders` and
 * `order_fee_outcomes`. Idempotent: the year's derived rows are replaced in one
 * transaction, so two runs give the same rows and a crash leaves the old ones. Reads
 * money; writes none of the ledger's tables, and converts nothing.
 */

import { assertSafeMoneyAmount } from '@mercaria/shared-types';
import { getDb } from '../../db/postgres.js';
import { aggregateOrdersForYear, replaceQuartersForYear } from '../../db/dac7/dac7Repository.js';

export async function rebuildYear(year: number, now: Date = new Date()): Promise<{ rows: number }> {
  const aggregates = await aggregateOrdersForYear(year);
  for (const row of aggregates) {
    assertSafeMoneyAmount(row.considerationAmount, 'dac7 rollup consideration');
    assertSafeMoneyAmount(row.feesAmount, 'dac7 rollup fees');
  }
  await getDb().transaction((tx) => replaceQuartersForYear(tx, year, aggregates, now));
  return { rows: aggregates.length };
}
