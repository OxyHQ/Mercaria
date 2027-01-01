/**
 * Reading a product's RECORDED price history for its page (SEO M3).
 *
 * It derives the points LIVE from the immutable observations with the same pure
 * derivation the rebuild and `GET /price-history` use (`derivePointsForScope`),
 * rather than calling `readPriceHistory`. That read creates the stored series on
 * a miss — a write on a GET — and a crawler fetching every product would turn a
 * page view into a queued rebuild. Here nothing is written, and the answer is
 * the same function over the same rows, so the page and the public read cannot
 * disagree about a point.
 *
 * The default scope is the product (every configuration), no market filter, day
 * buckets, the `lowest_item_price` measure, over the last 90 days; the initial
 * HTML carries the latest 30 points per condition group. Interactive range
 * changes live in the app and create no URLs.
 */

import type { ConditionGroup } from '@mercaria/shared-types';
import { log } from '../../lib/logger.js';
import { derivePointsForScope } from '../price-history/rebuild.service.js';
import { DEFAULT_PRESENTMENT_CURRENCY } from '../user-preference.service.js';
import type { ProductHistoryGroup, ProductHistoryPeriod } from './product-sections.js';

/** How far back the page looks. */
export const PRODUCT_HISTORY_WINDOW_DAYS = 90;
/** How many daily points per condition group the initial HTML carries. */
export const PRODUCT_HISTORY_MAX_POINTS = 30;

const DAY_MS = 24 * 60 * 60 * 1_000;

function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export interface ProductHistory {
  readonly groups: readonly ProductHistoryGroup[];
  readonly period: ProductHistoryPeriod;
}

/**
 * Read the history, or `undefined` when the read failed.
 *
 * `undefined` and an empty `groups` are DIFFERENT: the first means "we could not
 * look" and the page omits the section, the second means "we looked and nothing
 * has been recorded" and the page says so. Saying "no history" for a failed
 * read would be a false statement.
 */
export async function readProductHistory(
  canonicalProductId: string,
  now: Date,
): Promise<ProductHistory | undefined> {
  const from = new Date(now.getTime() - PRODUCT_HISTORY_WINDOW_DAYS * DAY_MS);
  const period = { from: utcDay(from), to: utcDay(now) };
  try {
    const derived = await derivePointsForScope(
      {
        canonicalProductId,
        displayCurrency: DEFAULT_PRESENTMENT_CURRENCY,
        granularity: 'day',
      },
      { from, to: now },
      now,
    );

    const bySegment = new Map<ConditionGroup, Map<string, { amount: number; currency: string }>>();
    for (const point of derived.points) {
      if (point.measure !== 'lowest_item_price') continue;
      const days = bySegment.get(point.segment) ?? new Map();
      days.set(utcDay(point.bucketStart), {
        amount: point.native.amount,
        currency: point.native.currency,
      });
      bySegment.set(point.segment, days);
    }

    // Walk the window day by day: the points come out in date order because the
    // walk is in date order, so nothing is sorted and a missing day is a GAP.
    const days: string[] = [];
    for (let cursor = from.getTime(); cursor <= now.getTime(); cursor += DAY_MS) {
      days.push(utcDay(new Date(cursor)));
    }
    const groups: ProductHistoryGroup[] = [...bySegment.entries()].map(([segment, byDay]) => ({
      segment,
      points: days
        .flatMap((date) => {
          const value = byDay.get(date);
          return value === undefined
            ? []
            : [
                {
                  date,
                  amount: value.amount,
                  currency: value.currency as ProductHistoryGroup['points'][number]['currency'],
                },
              ];
        })
        .slice(-PRODUCT_HISTORY_MAX_POINTS),
    }));
    return { groups, period };
  } catch (error) {
    log.general.warn(
      { err: error, canonicalProductId },
      '[seo] price history could not be read; the section is omitted',
    );
    return undefined;
  }
}
