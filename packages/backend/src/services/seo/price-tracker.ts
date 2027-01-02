/**
 * The price tracker hub's data (SEO M3) and the page composed from it.
 *
 * `readPriceTracker` is the ONE read; the SEO document and the storefront
 * screen's API both call it, so the page a crawler reads and the page a shopper
 * sees name the same products and the same drops.
 */

import type {
  PriceTrackerDrop,
  PriceTrackerRead,
  SeoBodySection,
  SeoVisibleFacts,
} from '@mercaria/shared-types';
import { listPriceDrops, listTrackedProducts } from '../../db/seo/priceTrackerRepository.js';
import { listTopLevelCategories } from '../../db/seo/seoRepository.js';
import { withStatementTimeout } from '../../db/seo/statementTimeout.js';
import { SEO_STALE_MS, seoReadCache } from '../../lib/swr-cache.js';
import { buildRoutePath } from './routes.js';
import { formatSchemaPrice } from './structured-data.js';

/** How far back a drop or a tracked product is looked for. */
export const PRICE_TRACKER_WINDOW_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1_000;
/** The longest one tracker read may run; the edge waits for a sitemap up to 25 s. */
const PRICE_TRACKER_QUERY_BUDGET_MS = 20_000;
const DROP_LIMIT = 12;
const TRACKED_LIMIT = 48;

/** How long a tracker read is reused: prices move by the hour, not by the request. */
const PRICE_TRACKER_TTL_MS = 10 * 60 * 1_000;

/**
 * The tracker's data, cached and single-flight (`read-cache.ts`).
 *
 * It scans snapshot history per active offer, so it is shared by the page, its
 * API, the static sitemap's probe and every crawler's render — and none of them
 * should pay for it more than once per window.
 */
export async function readPriceTracker(now: Date = new Date()): Promise<PriceTrackerRead> {
  return seoReadCache.get(
    'price-tracker',
    { ttlMs: PRICE_TRACKER_TTL_MS, staleMs: SEO_STALE_MS },
    async () => {
      const since = new Date(now.getTime() - PRICE_TRACKER_WINDOW_DAYS * DAY_MS);
      // Bounded: a tracker read that cannot finish must fail and free its
      // connection, not run on while every other request queues for the pool.
      return withStatementTimeout(PRICE_TRACKER_QUERY_BUDGET_MS, async (db) => {
        const [drops, tracked, categories] = await Promise.all([
          listPriceDrops(db, { since, limit: DROP_LIMIT }),
          listTrackedProducts(db, { since, limit: TRACKED_LIMIT }),
          listTopLevelCategories(db),
        ]);
        return { windowDays: PRICE_TRACKER_WINDOW_DAYS, drops, tracked, categories };
      });
    },
  );
}

function dropNote(drop: PriceTrackerDrop): string {
  const from = `${formatSchemaPrice(drop.fromAmount, drop.currency)} ${drop.currency}`;
  const to = `${formatSchemaPrice(drop.toAmount, drop.currency)} ${drop.currency}`;
  return `${from} → ${to} (−${drop.percent.toFixed(1)}%), ${drop.since} to ${drop.until}`;
}

/** The hub's sections, from the read and the top-level categories. */
export function priceTrackerSections(read: PriceTrackerRead): SeoBodySection[] {
  const sections: SeoBodySection[] = [
    {
      id: 'how-it-works',
      heading: 'How price tracking works',
      paragraphs: [
        "Every time a seller's price, stock or condition changes, Mercaria records what was observed and when. Prices stay in the currency the seller published them in.",
        'A product page shows the recorded history as a table and a chart for new, used and refurbished items. Nothing is estimated, days with no observation are gaps, and a price a seller has withdrawn is never presented as current.',
        'To be told when a price drops, set a personal price alert on a product. Alerts are private to you.',
      ],
    },
    {
      id: 'recent-drops',
      heading: `Recent price drops (last ${read.windowDays} days)`,
      ...(read.drops.length === 0
        ? { paragraphs: ['No price drops have been recorded recently.'] }
        : {
            links: read.drops.map((drop) => ({
              name: drop.name,
              path: buildRoutePath('canonical_product', drop.slug),
              note: dropNote(drop),
            })),
          }),
    },
    {
      id: 'tracked-products',
      heading: 'Products with recorded price history',
      ...(read.tracked.length === 0
        ? { paragraphs: ['No product has recorded price history yet.'] }
        : {
            links: read.tracked.map((product) => ({
              name: product.name,
              path: buildRoutePath('canonical_product', product.slug),
              note: `${product.observations} observations since ${product.since}`,
            })),
          }),
    },
  ];
  if (read.categories.length > 0) {
    sections.push({
      id: 'categories',
      heading: 'Browse by category',
      links: read.categories.map((category) => ({
        name: category.name,
        path: buildRoutePath('category_browse', category.slug),
      })),
    });
  }
  return sections;
}

/** The hub's visible facts. */
export function priceTrackerFacts(
  read: PriceTrackerRead,
  title: string,
  description: string,
): SeoVisibleFacts {
  return {
    title,
    description,
    imageUrls: [],
    breadcrumbs: [
      { name: 'Home', path: buildRoutePath('home') },
      { name: title, path: buildRoutePath('price_tracker') },
    ],
    entityName: title,
    gtins: [],
    offers: [],
    variantNames: [],
    sections: priceTrackerSections(read),
  };
}
