/**
 * Reading one sitemap page (#75 §"Sitemaps and crawling") — the ONE place a
 * collection is paged and the ONE place its size is counted.
 *
 * Separated from `sitemap.ts` for the reason `document.ts` is separated from
 * `visible-facts.ts`: the rendering and the membership rule are pure and
 * testable without a database, and this is the thin layer that hands them rows.
 */

import type {
  SeoSitemapCollection,
  SeoSitemapEntry,
  SeoSitemapIndexEntry,
} from '@mercaria/shared-types';
import { SEO_SITEMAP_COLLECTIONS } from '@mercaria/shared-types';
import { config } from '../../config/index.js';
import { getDb, type DatabaseOrTransaction } from '../../db/postgres.js';
import { withStatementTimeout } from '../../db/seo/statementTimeout.js';
import { countSecondHandListings } from '../../db/seo/hubRepository.js';
import { listTopLevelCategories } from '../../db/seo/seoRepository.js';
import { readBrandDirectory, readStoreDirectory } from './directory.js';
import { readPriceTracker } from './price-tracker.js';
import { log } from '../../lib/logger.js';
import { SEO_STALE_MS, seoReadCache } from '../../lib/swr-cache.js';
import {
  MIN_DESCRIPTION_CHARACTERS,
  MIN_SECOND_HAND_ENTRIES,
  assessCatalogueContent,
} from './indexability.js';
import {
  countBrandsForSitemap,
  countCategoriesForSitemap,
  countCanonicalProductsForSitemap,
  countIndexableProductsForSitemap,
  countListingsForSitemap,
  countShopsForSitemap,
  latestProductLastmod,
  listBrandSitemapPage,
  listCategorySitemapPage,
  listCanonicalProductSitemapPage,
  listIndexableProductSitemapPage,
  listListingSitemapPage,
  listShopSitemapPage,
  type SeoSitemapCandidateRow,
} from '../../db/seo/seoRepository.js';
import { indexingCategoryScope, indexingPermittedFor } from './rollout.js';
import { routeServesDocument } from './seo.service.js';
import { buildRoutePath, publicRoute } from './routes.js';
import {
  classifySitemapRows,
  ROUTE_BY_COLLECTION,
  sitemapEntriesFor,
  sitemapPageCount,
  sitemapPagePath,
  STATIC_LEGAL_PATHS,
} from './sitemap.js';

type CollectionReader = {
  readonly count: () => Promise<number>;
  readonly page: (offset: number, limit: number) => Promise<SeoSitemapCandidateRow[]>;
};

/**
 * The rows a collection lists, or `null` when it lists nothing.
 *
 * ## Why resolvability gates this, and #256
 *
 * A sitemap entry is an INVITATION TO CRAWL a URL. If this domain publishes no
 * document for that route, the crawler is handed the bare SPA shell at 200 —
 * the generic title, the generic canonical, no `noindex` — which is a thin
 * duplicate advertised by the very policy built to refuse one.
 *
 * That is not hypothetical: #72 shipped the brand screens, the route registry's
 * gate correctly forced `brand` to `live`, and the dormant `brands` collection
 * woke up while `seo.service.ts` still answered `no_document` for it. Route
 * AVAILABILITY and document RESOLVABILITY are different facts, and membership
 * depends on the second.
 *
 * So the reader is `null` unless the collection's route actually resolves a
 * document, and `assertSitemapCollectionsResolve` below makes that a BOOT
 * failure rather than a quiet empty page — the `redirects.ts` precedent. A
 * reader that exists but whose route cannot serve is unrepresentable rather
 * than merely unlikely.
 *
 * `categories` needs no special case any more: its route is `planned`, so it
 * has no resolver, so it has no reader. What used to be a hardcoded exception
 * now falls out of the rule.
 */
function readerFor(
  collection: SeoSitemapCollection,
  db: DatabaseOrTransaction = getDb(),
): CollectionReader | null {
  if (!routeServesDocument(ROUTE_BY_COLLECTION[collection])) return null;
  switch (collection) {
    case 'static':
      // The static hubs are not database rows; they are read by resolving each
      // one (`readStaticEntries`), so there is no row reader.
      return null;
    case 'products':
      return {
        count: () => countCanonicalProductsForSitemap(db),
        page: (offset, limit) => listCanonicalProductSitemapPage(db, offset, limit),
      };
    case 'brands':
      return {
        count: () => countBrandsForSitemap(db),
        page: (offset, limit) => listBrandSitemapPage(db, offset, limit),
      };
    case 'shops':
      return {
        count: () => countShopsForSitemap(db),
        page: (offset, limit) => listShopSitemapPage(db, offset, limit),
      };
    case 'listings':
      return {
        count: () => countListingsForSitemap(db),
        page: (offset, limit) => listListingSitemapPage(db, offset, limit),
      };
    case 'categories':
      return {
        count: () => countCategoriesForSitemap(db),
        page: (offset, limit) => listCategorySitemapPage(db, offset, limit),
      };
  }
}

/**
 * The static hubs a sitemap lists: the home page, `/explore`, `/brands`,
 * `/stores`, the second-hand hub and the price tracker, then the static legal pages
 * (`STATIC_LEGAL_PATHS`).
 *
 * Each is judged by RESOLVING it — the document's own verdict — so a hub that is
 * `noindex` today (an empty directory, a tracker with nothing tracked yet) is
 * simply absent until it qualifies, and a sitemap never advertises a page its own
 * `<head>` refuses. `/deals` is not listed: whether it has a real deal is a
 * discovery-feed read this collection does not make, and it is linked from the
 * home page.
 */
const STATIC_ROUTES = [
  'home',
  'category_index',
  'brand_index',
  'store_index',
  'second_hand',
  'price_tracker',
] as const;

/**
 * Would this static hub's page be `index`? Decided by the SAME counts and the SAME
 * `assessCatalogueContent` thresholds the hub's resolver uses, WITHOUT rendering
 * the page.
 *
 * The first version resolved each hub (`resolveSeoUrl`): six full page
 * compositions, including the home page's product selection and the price
 * tracker's window queries, per sitemap fetch — the static sitemap did not answer
 * within 20 s. A probe is one cheap count per hub, and `static-sitemap` in the
 * realdb suite pins that a probe and its page agree.
 */
async function staticHubIsIndexable(routeId: (typeof STATIC_ROUTES)[number]): Promise<boolean> {
  // The front page is not catalogue inventory and is always indexable.
  if (routeId === 'home') return true;
  if (!indexingPermittedFor(null)) return false;
  const db = getDb();
  switch (routeId) {
    case 'category_index':
      return (
        assessCatalogueContent('Explore', (await listTopLevelCategories(db)).length, 1) ===
        'sufficient'
      );
    case 'brand_index':
      return (await readBrandDirectory()).entries.length >= 1;
    case 'store_index':
      return (await readStoreDirectory()).entries.length >= 1;
    case 'second_hand':
      return (
        assessCatalogueContent(
          'Second-hand',
          await countSecondHandListings(db),
          MIN_SECOND_HAND_ENTRIES,
        ) === 'sufficient'
      );
    case 'price_tracker':
      return (
        assessCatalogueContent('Price tracker', (await readPriceTracker()).tracked.length) ===
        'sufficient'
      );
  }
}

export async function readStaticEntries(origin: string): Promise<SeoSitemapEntry[]> {
  const entries: SeoSitemapEntry[] = [];
  for (const routeId of STATIC_ROUTES) {
    if (!(await staticHubIsIndexable(routeId))) continue;
    entries.push({ loc: new URL(buildRoutePath(routeId), origin).toString() });
  }
  // The static legal pages are always listed: they are not judged by a resolver (see
  // `STATIC_LEGAL_PATHS`), and their own `<head>` sets the same canonical.
  for (const path of STATIC_LEGAL_PATHS) {
    entries.push({ loc: new URL(path, origin).toString() });
  }
  return entries;
}

/**
 * How long ONE sitemap read may hold the database before Postgres cancels it.
 *
 * Far inside the edge Worker's own sitemap deadline, so a read that cannot finish
 * fails quickly and loudly (a 5xx the Worker turns into its last good copy or a
 * 503) instead of pinning a pooled connection while everything else queues.
 */
export const SITEMAP_QUERY_BUDGET_MS = 20_000;

/** How long a computed page is served from memory: a listing page is shorter-lived. */
function cacheTtlMs(collection: SeoSitemapCollection): number {
  const seconds =
    collection === 'listings'
      ? Math.min(config.seo.sitemapCacheSeconds, 300)
      : config.seo.sitemapCacheSeconds;
  return seconds * 1_000;
}

/** A listing sitemap page is smaller, so it can be refreshed on its own. */
const LISTING_PAGE_SIZE = 5_000;

/** URLs per page for one collection. */
export function pageSizeFor(collection: SeoSitemapCollection): number {
  return collection === 'listings'
    ? Math.min(config.seo.sitemapPageSize, LISTING_PAGE_SIZE)
    : config.seo.sitemapPageSize;
}

/**
 * Every sitemap collection's route must resolve a document — asserted at MODULE
 * LOAD, so the process refuses to boot rather than advertising a URL it serves
 * no metadata for.
 *
 * A boot failure and not a test-only gate for the reason `redirects.ts` states
 * about its own loop proof: the two facts live in different files and drift
 * silently, and the visible symptom here is a crawler indexing thin pages,
 * which nobody sees without a crawler telling them.
 */
export function assertSitemapCollectionsResolve(): void {
  for (const collection of SEO_SITEMAP_COLLECTIONS) {
    const routeId = ROUTE_BY_COLLECTION[collection];
    const route = publicRoute(routeId);
    if (route.availability === 'live' && !routeServesDocument(routeId)) {
      throw new Error(
        `Sitemap collection '${collection}' lists '${routeId}', which is live but has no ` +
          'document resolver — every URL it advertises would be served as a bare shell. ' +
          'Add a resolver to ROUTE_RESOLVERS in seo.service.ts.',
      );
    }
  }
}

assertSitemapCollectionsResolve();

/**
 * How many candidate rows one scan batch reads. A scan is a sequence of ordinary
 * bounded page reads, each its own statement under the sitemap's time budget.
 */
const SCAN_BATCH_ROWS = 5_000;

/**
 * Every INDEXABLE entry of a small collection, in its natural order — the
 * "packed" set a page is sliced from.
 *
 * Categories, brands, shops and listings are judged from per-row counts the
 * policy needs in TypeScript, and they are small enough to walk in full: the walk
 * is cached and single-flight like every page (`seoReadCache`), so it happens
 * once per TTL however many crawlers ask. The PRODUCT collection is the one that
 * is not small, and it filters in SQL instead (`indexableProductWhere`).
 *
 * Opens its OWN bounded transaction: the result is shared between requests
 * through the cache, so it must not ride on the transaction of whichever
 * request happened to start it.
 */
async function readIndexableEntries(
  collection: SeoSitemapCollection,
  origin: string,
): Promise<readonly SeoSitemapEntry[]> {
  return seoReadCache.get(
    `sitemap-pack:${collection}:${origin}`,
    { ttlMs: cacheTtlMs(collection), staleMs: SEO_STALE_MS },
    () =>
      withStatementTimeout(SITEMAP_QUERY_BUDGET_MS, async (db) => {
        const reader = readerFor(collection, db);
        if (reader === null) return [] as SeoSitemapEntry[];
        const total = await reader.count();
        const entries: SeoSitemapEntry[] = [];
        for (let offset = 0; offset < total; offset += SCAN_BATCH_ROWS) {
          const rows = await reader.page(offset, SCAN_BATCH_ROWS);
          entries.push(...sitemapEntriesFor(collection, rows, origin, indexingPermittedFor));
        }
        return entries;
      }),
  );
}

/** How many URLs a collection will list: the size of its FILTERED, indexable set. */
async function indexableCount(collection: SeoSitemapCollection, origin: string): Promise<number> {
  if (collection === 'static') return 1;
  if (!routeServesDocument(ROUTE_BY_COLLECTION[collection])) return 0;
  if (collection === 'products') {
    return withStatementTimeout(SITEMAP_QUERY_BUDGET_MS, (db) =>
      countIndexableProductsForSitemap(db, productCriteria()),
    );
  }
  return (await readIndexableEntries(collection, origin)).length;
}

function productCriteria() {
  return {
    scope: indexingCategoryScope(),
    minDescriptionCharacters: MIN_DESCRIPTION_CHARACTERS,
  };
}

/**
 * One page of one collection: the Nth slice of the FILTERED set.
 *
 * Returns `undefined` for a page number past the end, which the controller
 * answers 404 — a crawler asking for page 40 of a 12-page collection has a
 * stale index and should be told so rather than handed an empty document it
 * will keep re-fetching. A page that EXISTS is never empty by construction: the
 * count that sizes the set is the count of what the page slices.
 */
export async function readSitemapPage(
  collection: SeoSitemapCollection,
  page: number,
  origin: string,
): Promise<readonly SeoSitemapEntry[] | undefined> {
  if (page < 1) return undefined;
  // Cached and single-flight (`read-cache.ts`): a crawl of every page, or two
  // crawlers at once, computes each page once, and a page that is stale is served
  // at once while ONE refresh runs.
  const { value } = await seoReadCache.get(
    `sitemap:${collection}:${page}:${origin}`,
    { ttlMs: cacheTtlMs(collection), staleMs: SEO_STALE_MS },
    async () => ({ value: await computeSitemapPage(collection, page, origin) }),
  );
  return value;
}

/** Every database read of one sitemap page, each inside a bounded transaction. */
async function computeSitemapPage(
  collection: SeoSitemapCollection,
  page: number,
  origin: string,
): Promise<readonly SeoSitemapEntry[] | undefined> {
  if (collection === 'static') {
    return page === 1 ? readStaticEntries(origin) : undefined;
  }
  if (!routeServesDocument(ROUTE_BY_COLLECTION[collection])) return undefined;

  const pageSize = pageSizeFor(collection);
  const offset = (page - 1) * pageSize;

  if (collection === 'products') {
    return withStatementTimeout(SITEMAP_QUERY_BUDGET_MS, async (db) => {
      const criteria = productCriteria();
      const total = await countIndexableProductsForSitemap(db, criteria);
      if (page > sitemapPageCount(total, pageSize)) return undefined;
      const rows = await listIndexableProductSitemapPage(db, criteria, offset, pageSize);
      const entries = sitemapEntriesFor(collection, rows, origin, indexingPermittedFor);
      if (entries.length !== rows.length) {
        // The SQL filter and the policy disagreed about a row. The policy wins
        // (it is the authority on what a page says), and the disagreement is a
        // bug to find, so it is loud.
        log.general.warn(
          { page, filtered: rows.length, listed: entries.length },
          '[seo] the product sitemap filter and the indexability policy disagree',
        );
      }
      return entries;
    });
  }

  const entries = await readIndexableEntries(collection, origin);
  if (page > sitemapPageCount(entries.length, pageSize)) return undefined;
  return entries.slice(offset, offset + pageSize);
}

/**
 * The sitemap index.
 *
 * ## Children are generated BEFORE the index is published
 *
 * The index names a child only after that child has been read and holds at least
 * one URL, so it lists exactly the files that exist and are worth fetching — never
 * an empty `<urlset>`, and never a page a crawler would then be told is missing.
 * Generating each child also warms the cache the child requests are answered from
 * (`readSitemapPage`), which makes a listed child cheap to serve.
 *
 * A child that FAILS to generate fails the index: the answer is a 5xx, which the
 * edge turns into the last good copy or a 503 with `Retry-After`. It is never a
 * shorter index, which would tell a crawler that part of the catalogue is gone.
 *
 * The page COUNT comes from the size of the FILTERED set (see
 * `readSitemapPage`), so the chunks are packed consecutively: chunk N is the Nth
 * slice of what is indexable.
 */
export async function readSitemapIndex(origin: string): Promise<SeoSitemapIndexEntry[]> {
  return seoReadCache.get(
    `sitemap-index:${origin}`,
    { ttlMs: config.seo.sitemapCacheSeconds * 1_000, staleMs: SEO_STALE_MS },
    async () => {
      const lastmod = await withStatementTimeout(SITEMAP_QUERY_BUDGET_MS, (db) =>
        latestProductLastmod(db),
      );
      const entries: SeoSitemapIndexEntry[] = [];

      for (const collection of SEO_SITEMAP_COLLECTIONS) {
        const pages = sitemapPageCount(
          await indexableCount(collection, origin),
          pageSizeFor(collection),
        );
        for (let page = 1; page <= pages; page += 1) {
          // Generate the child first; list it only if it holds a URL.
          const children = await readSitemapPage(collection, page, origin);
          if (children === undefined || children.length === 0) continue;
          entries.push({
            collection,
            page,
            loc: new URL(sitemapPagePath(collection, page), origin).toString(),
            // The catalogue's own most recent meaningful change. A per-page value
            // would need the page read, which is the cost the index avoids; a
            // per-collection one is still a true statement about every child, and
            // it is what tells a crawler whether re-fetching is worth it at all.
            ...(collection === 'products' && lastmod !== null
              ? { lastmod: lastmod.toISOString() }
              : {}),
          });
        }
      }
      return entries;
    },
  );
}

/**
 * What the indexability policy said about ONE page of one collection.
 *
 * Bounded to a page ON PURPOSE. "How many pages of the whole catalogue are
 * indexable" is a full scan of every row of every collection, which is the one
 * thing the paginated design exists to avoid — offering it would be offering an
 * operator a request that times out on the catalogue it matters for. So the
 * answer states the collection's TOTAL row count exactly, and tallies the
 * verdicts for the page that was asked for.
 */
export interface SeoSitemapCoverage {
  readonly collection: SeoSitemapCollection;
  readonly page: number;
  /** Rows in the whole collection, before any policy is applied. */
  readonly totalRows: number;
  readonly totalPages: number;
  /** Rows on THIS page. */
  readonly pageRows: number;
  readonly indexable: number;
  /**
   * How many rows each reason refused, on this page.
   *
   * Only the reasons that actually fired appear. A zero for every other reason
   * would read as a measurement of them, and the policy answers with the FIRST
   * failing reason — so a row refused for two reasons is counted under one.
   */
  readonly refusedByReason: Readonly<Record<string, number>>;
}

/**
 * Read one collection page's coverage.
 *
 * Returns `undefined` for a collection with no reader or a page past the end —
 * the same two answers the public page read gives, from the same functions, so
 * an operator cannot be told a page exists that a crawler cannot fetch.
 */
export async function readSitemapCoverage(
  collection: SeoSitemapCollection,
  page: number,
  origin: string,
): Promise<SeoSitemapCoverage | undefined> {
  const reader = readerFor(collection);
  if (reader === null || page < 1) return undefined;

  const pageSize = pageSizeFor(collection);
  const totalRows = await reader.count();
  const totalPages = sitemapPageCount(totalRows, pageSize);
  if (page > totalPages) return undefined;

  const rows = await reader.page((page - 1) * pageSize, pageSize);
  const verdicts = classifySitemapRows(collection, rows, origin, indexingPermittedFor);

  const refusedByReason: Record<string, number> = {};
  let indexable = 0;
  for (const verdict of verdicts) {
    if (verdict.indexability.outcome === 'indexable') {
      indexable += 1;
      continue;
    }
    const reason = verdict.indexability.reason;
    refusedByReason[reason] = (refusedByReason[reason] ?? 0) + 1;
  }

  return {
    collection,
    page,
    totalRows,
    totalPages,
    pageRows: rows.length,
    indexable,
    refusedByReason,
  };
}
