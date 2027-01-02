/**
 * The reads the public routing and SEO surface needs (#75).
 *
 * READ ONLY. This domain owns no table, adds no projection and no materialized
 * view — the #71 precedent, for the same reason: #61 measured the canonical
 * graph at a million offers and adopted neither, and a sitemap is a keyset scan
 * over rows that already exist.
 *
 * ## `lastmod` is a MEANINGFUL change, and `updated_at` is not one
 *
 * #75 sitemap rule 2 asks for a `lastmod` from meaningful public changes rather
 * than from every offer poll, and the obvious column is a trap:
 * `canonical_products.updated_at` moves on EVERY source observation, because
 * `applyProductSourceObservation` always writes `last_seen_at`. A sitemap built
 * on it would tell a crawler that every product in the catalogue changed
 * whenever the feed ran, which is precisely how a large site loses its crawl
 * budget.
 *
 * So {@link productSitemapLastmod} is composed from four timestamps that move
 * only when something a VISITOR would see changed:
 *
 *  - `canonical_products.created_at` — the floor; the page came into existence.
 *  - `canonical_products.last_reviewed_at` — an operator correction. The only
 *    path that renames a product or changes its brand sets it, and nothing
 *    else does.
 *  - `max(canonical_field_provenance.selected_at)` — a source-applied field
 *    that actually CHANGED. `recordFieldProvenance` is called once per APPLIED
 *    field, so a re-delivered identical feed writes none.
 *  - `max(canonical_images.updated_at)` over the ACTIVE images — a new picture
 *    or a withdrawn one. `insertCanonicalImage` is `onConflictDoNothing`, so a
 *    repeat observation of the same image moves nothing.
 *
 * `canonical_variants` is deliberately absent from that list: a variant row's
 * `updated_at` does move on an observation, and including it would reintroduce
 * exactly the poll sensitivity the whole computation exists to avoid. A new
 * configuration therefore does not itself move `lastmod` — the field
 * provenance and image rows that arrive with it usually do, and a `lastmod`
 * that is occasionally early is a smaller error than one that is always wrong.
 *
 * A realdb test drives it: an observation that changes nothing must leave
 * `lastmod` where it was, and an operator correction must move it.
 */

import {
  type AnyColumn,
  type SQL,
  and,
  asc,
  count,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  max,
  or,
  sql,
} from 'drizzle-orm';
import { qualified } from '@oxy.so/db';
import type { DatabaseOrTransaction } from '../postgres.js';
import {
  canonicalFieldProvenance,
  canonicalImages,
  canonicalProducts,
  canonicalVariants,
  canonicalProductSourceLinks,
  productIdentifiers,
} from '../schema/canonicalCatalog.js';
import { categories, listingImages, listings } from '../schema/catalog.js';
import { listingIsPubliclyLive } from '../catalog/listingVisibility.js';
import { offerPriceSnapshots } from '../schema/priceHistory.js';
import {
  countCategoryListings,
  countCategoryProducts,
  hasActiveOffer,
  listingMayConsolidate,
} from './hubRepository.js';
import { nativeStoreLinks } from '../schema/merchants.js';
import { stores } from '../schema/stores.js';
import { offers } from '../schema/offers.js';
import { catalogSourceConfigs, catalogSourcePolicies } from '../schema/ingestion.js';
import { brands } from '../schema/organizations.js';
import { merchants } from '../schema/merchants.js';
import { sourceRecords } from '../schema/provenance.js';

/**
 * One candidate row for a sitemap, with everything the indexability policy
 * needs about it.
 *
 * The policy runs in TypeScript over these rows rather than as a SQL predicate,
 * because the same function decides what a document's `robots` tag says. Two
 * implementations of "is this indexable" would eventually disagree, and the
 * symptom — a sitemap full of `noindex` URLs — is invisible without a crawler
 * to report it.
 */
export interface SeoSitemapCandidateRow {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly status: string;
  readonly categoryId: string | null;
  readonly lastmod: Date | null;
  /** Whether every contributing catalogue source grants the `index` right. */
  readonly indexRightGranted: boolean;
  /** Demo, preview or test inventory (SEO M1): never in a sitemap. */
  readonly isDemo: boolean;
  /** What the entity's own content amounts to — a description length, a count. */
  readonly descriptionLength: number;
  readonly imageCount: number;
  readonly identifierCount: number;
  /** Products beneath a brand or merchant. Zero for a product row. */
  readonly catalogueEntryCount: number;
  /** Published, active child categories a category hub links to. Absent outside categories. */
  readonly subcategoryCount?: number;
  /** The route this row's URL is built from, when it is not its collection's own. */
  readonly routeId?: import('@mercaria/shared-types').PublicRouteId;
  /**
   * `false` when this page canonicalizes to ANOTHER page, so it is a duplicate
   * and not a sitemap URL. Absent means self-canonical.
   */
  readonly selfCanonical?: boolean;
  /** Whether the listing has a real asking price. Absent means it does. */
  readonly priced?: boolean;
}

/**
 * Per-product SEO aggregates for a CONTIGUOUS RANGE of product ids — the page of
 * a sitemap, or one product.
 *
 * ## Why this is not a correlated subquery per row
 *
 * The first version computed `lastmod`, the index right and the counts as scalar
 * subqueries beside each product row. Its offer and price-snapshot components join
 * `offers` from the variant, and every index on `offers.canonical_variant_id` is
 * PARTIAL (`where status = 'active'`), so a component that also wants RETIRED
 * offers cannot use one: the planner scanned the whole offers table once per
 * product. Measured on 60,000 products, 2,000 rows took 27.6 s; a 25,000-row
 * sitemap page was minutes, and the runaway query held its connection while every
 * other sitemap queued behind it.
 *
 * Here each component is ONE grouped statement over the range, so the offers scan
 * happens once per page and every other component is an index range scan. A
 * sitemap page is `ORDER BY id LIMIT n OFFSET m`, so its rows are exactly the
 * products whose id lies between the page's first and last id — the range IS the
 * page, and no id list (25,000 bind parameters) is needed.
 *
 * ## Meaning is unchanged
 *
 * `lastmod` is the latest of: created, operator-reviewed, a field that actually
 * CHANGED (`canonical_field_provenance.selected_at`), an active image change, an
 * offer first seen or retired, and a price-history observation whose change
 * reasons include `initial`, `price`, `availability` or `condition` (an unchanged
 * re-observation and the daily anchor move nothing). Postgres `greatest` ignores
 * NULL, and so does the fold below. The index right is `not exists` a
 * contributing source whose ACTIVE policy withholds it (`docs/seo.md` §"Source
 * display rights"): a source with no ingestion CONFIG is not governed by one, a
 * configured source with no active policy permits nothing.
 */
interface ProductSeoAggregate {
  readonly lastmod: Date | null;
  readonly indexRightGranted: boolean;
  readonly imageCount: number;
  readonly identifierCount: number;
}

/**
 * Products in a range with at least one contributing source that withholds the
 * `index` right.
 *
 * The SOURCES that withhold are decided first, from the few dozen rows of the
 * registry (production: 67 configs). Only when there is one does the read touch a
 * product's source links, and then only through records of those sources. Joining
 * every link to its record first — the obvious shape — is a join of the two
 * largest tables in the system (tens of millions of rows each) to learn, on
 * production today, that nothing is withheld: the statement was cancelled at 45 s.
 */
async function withholdingSourceIds(db: DatabaseOrTransaction): Promise<string[]> {
  const withholding = await db
    .select({ sourceId: catalogSourceConfigs.sourceId })
    .from(catalogSourceConfigs)
    .leftJoin(
      catalogSourcePolicies,
      and(
        eq(catalogSourcePolicies.sourceId, catalogSourceConfigs.sourceId),
        eq(catalogSourcePolicies.status, 'active'),
      ),
    )
    .where(
      or(
        isNull(catalogSourcePolicies.id),
        eq(catalogSourcePolicies.mayIndex, false),
        sql`${catalogSourceConfigs.status} not in ('active', 'paused', 'failed')`,
      ),
    );
  return withholding.map((row) => row.sourceId);
}

async function withheldProductIds(
  db: DatabaseOrTransaction,
  linkScope: SQL | undefined,
): Promise<{ productId: string | null }[]> {
  const sourceIds = await withholdingSourceIds(db);
  if (sourceIds.length === 0) return [];

  return db
    .selectDistinct({ productId: canonicalProductSourceLinks.productId })
    .from(canonicalProductSourceLinks)
    .innerJoin(sourceRecords, eq(sourceRecords.id, canonicalProductSourceLinks.sourceRecordId))
    .where(
      and(
        linkScope,
        eq(canonicalProductSourceLinks.status, 'active'),
        inArray(sourceRecords.sourceId, sourceIds),
      ),
    );
}

/** The reasons an observation moved what a visitor sees. */
const PRICE_CHANGE_REASONS = ['initial', 'price', 'availability', 'condition'] as const;

function latest(...values: readonly (Date | null | undefined)[]): Date | null {
  let best: Date | null = null;
  for (const value of values) {
    if (value === null || value === undefined) continue;
    if (best === null || value.getTime() > best.getTime()) best = value;
  }
  return best;
}

/**
 * Which products an aggregate read covers: a CONTIGUOUS id range (a page of the
 * whole catalogue, or one product) or an explicit id list (a page of the FILTERED
 * catalogue, whose ids are sparse across the range).
 */
type ProductScope =
  | { readonly kind: 'range'; readonly minId: string; readonly maxId: string }
  | { readonly kind: 'ids'; readonly ids: readonly string[] };

async function aggregatesForProductRange(
  db: DatabaseOrTransaction,
  scope: ProductScope,
): Promise<{
  readonly provenance: ReadonlyMap<string, Date | null>;
  readonly images: ReadonlyMap<string, { readonly updatedAt: Date | null; readonly count: number }>;
  readonly identifiers: ReadonlyMap<string, number>;
  readonly offerEvents: ReadonlyMap<string, Date | null>;
  readonly priceChanges: ReadonlyMap<string, Date | null>;
  readonly withheld: ReadonlySet<string>;
}> {
  const inRange = (column: AnyColumn) =>
    scope.kind === 'range'
      ? and(gte(column, scope.minId), lte(column, scope.maxId))
      : inArray(column, [...scope.ids]);

  const [provenance, images, identifiers, offerEvents, priceChanges, withheld] = await Promise.all([
    db
      .select({
        productId: canonicalFieldProvenance.productId,
        at: max(canonicalFieldProvenance.selectedAt),
      })
      .from(canonicalFieldProvenance)
      .where(inRange(canonicalFieldProvenance.productId))
      .groupBy(canonicalFieldProvenance.productId),
    db
      .select({
        productId: canonicalImages.productId,
        at: max(canonicalImages.updatedAt),
        total: count(),
      })
      .from(canonicalImages)
      .where(
        and(
          inRange(canonicalImages.productId),
          eq(canonicalImages.status, 'active'),
          eq(canonicalImages.kind, 'image'),
        ),
      )
      .groupBy(canonicalImages.productId),
    db
      .select({ productId: productIdentifiers.productId, total: count() })
      .from(productIdentifiers)
      .where(and(inRange(productIdentifiers.productId), eq(productIdentifiers.status, 'active')))
      .groupBy(productIdentifiers.productId),
    // An offer appearing or disappearing is a change a visitor sees.
    db
      .select({
        productId: canonicalVariants.productId,
        firstSeen: max(offers.firstSeenAt),
        retired: max(offers.retiredAt),
      })
      .from(canonicalVariants)
      .innerJoin(offers, eq(offers.canonicalVariantId, canonicalVariants.id))
      .where(inRange(canonicalVariants.productId))
      .groupBy(canonicalVariants.productId),
    // A price, availability or condition CHANGE, from the recorded observations.
    db
      .select({
        productId: canonicalVariants.productId,
        at: max(offerPriceSnapshots.observedAt),
      })
      .from(canonicalVariants)
      .innerJoin(offers, eq(offers.canonicalVariantId, canonicalVariants.id))
      .innerJoin(offerPriceSnapshots, eq(offerPriceSnapshots.offerId, offers.id))
      .where(
        and(
          inRange(canonicalVariants.productId),
          sql`${offerPriceSnapshots.changeReasons} && array[${sql.join(
            PRICE_CHANGE_REASONS.map((reason) => sql`${reason}`),
            sql`, `,
          )}]::text[]`,
        ),
      )
      .groupBy(canonicalVariants.productId),
    withheldProductIds(db, inRange(canonicalProductSourceLinks.productId)),
  ]);

  const toDate = (value: Date | string | null): Date | null =>
    value === null ? null : new Date(value);
  return {
    provenance: new Map(provenance.map((row) => [row.productId ?? '', toDate(row.at)])),
    images: new Map(
      images.map((row) => [
        row.productId ?? '',
        { updatedAt: toDate(row.at), count: Number(row.total) },
      ]),
    ),
    identifiers: new Map(identifiers.map((row) => [row.productId ?? '', Number(row.total)])),
    offerEvents: new Map(
      offerEvents.map((row) => [row.productId, latest(toDate(row.firstSeen), toDate(row.retired))]),
    ),
    priceChanges: new Map(priceChanges.map((row) => [row.productId, toDate(row.at)])),
    withheld: new Set(withheld.map((row) => row.productId ?? '')),
  };
}

/** A product row as the aggregates need it. */
interface ProductBaseRow {
  readonly id: string;
  readonly createdAt: Date;
  readonly lastReviewedAt: Date | null;
}

function aggregateFor(
  row: ProductBaseRow,
  parts: Awaited<ReturnType<typeof aggregatesForProductRange>>,
): ProductSeoAggregate {
  return {
    lastmod: latest(
      row.createdAt,
      row.lastReviewedAt,
      parts.provenance.get(row.id),
      parts.images.get(row.id)?.updatedAt,
      parts.offerEvents.get(row.id),
      parts.priceChanges.get(row.id),
    ),
    indexRightGranted: !parts.withheld.has(row.id),
    imageCount: parts.images.get(row.id)?.count ?? 0,
    identifierCount: parts.identifiers.get(row.id) ?? 0,
  };
}

/** How many products in this ordered page of the catalogue. */
export async function countCanonicalProductsForSitemap(db: DatabaseOrTransaction): Promise<number> {
  const [row] = await db.select({ total: count() }).from(canonicalProducts);
  return row?.total ?? 0;
}

/**
 * Which categories the rollout lever lets a product be indexed under.
 *
 * `all` (indexing on), `none` (indexing off, or a canary that named nothing) or a
 * CANARY's explicit category list — the SQL-side statement of
 * `indexingPermittedFor(product.categoryId)`.
 */
export type IndexingCategoryScope =
  | { readonly kind: 'all' }
  | { readonly kind: 'none' }
  | { readonly kind: 'categories'; readonly ids: readonly string[] };

/**
 * What the indexability policy asks of a product, stated as data so this module
 * needs no import from the service that owns the policy: the rollout scope and
 * the shortest description that counts as content (`MIN_DESCRIPTION_CHARACTERS`).
 */
export interface IndexableProductCriteria {
  readonly scope: IndexingCategoryScope;
  readonly minDescriptionCharacters: number;
}

/** What `btrim` must strip to agree with JavaScript's `String.prototype.trim` on ordinary text. */
const TRIM_SET = sql.raw(`E' \t\n\r\f\v'`);

/**
 * The SQL statement of "this product is on a sitemap": every input
 * `classifySitemapRows` hands `decideIndexability` for a product, expressed as a
 * `where` clause so a page can be the Nth slice of the FILTERED set.
 *
 * The packing bug this exists for: a page used to be `rows N..N+25000` of the
 * WHOLE catalogue with the policy applied afterwards, so the URL count of page N
 * was whatever fraction of its slice happened to be indexable — some pages held a
 * few hundred URLs and others none (`/sitemaps/products/2.xml` and `6.xml`
 * rendered empty `<urlset>`s while the index advertised them). Filtering here,
 * before the offset, makes page N exactly the Nth slice of the indexable set.
 *
 * It is NOT a second authority. `classifySitemapRows` still runs over every row
 * this returns and drops any the policy refuses (logged as drift), and
 * `seo-sitemap-packing.realdb.test.ts` pins that the two agree row for row. The
 * rules, in the policy's own order: rollout permission, active (not merged,
 * discontinued or suppressed), real inventory, no contributing source withholding
 * the `index` right, and sufficient content (a description of at least
 * `minDescriptionCharacters`, or an image beside an identifier). A
 * product with no current offer stays in — `offerInformation` is `historical`.
 *
 * Returns `null` when nothing can be indexable (rollout `none`).
 */
export async function indexableProductWhere(
  db: DatabaseOrTransaction,
  criteria: IndexableProductCriteria,
): Promise<SQL | null> {
  const { scope, minDescriptionCharacters } = criteria;
  if (scope.kind === 'none') return null;
  if (scope.kind === 'categories' && scope.ids.length === 0) return null;

  const withheldSources = await withholdingSourceIds(db);
  const hasDescription = sql`char_length(btrim(coalesce(${canonicalProducts.description}, ''), ${TRIM_SET})) >= ${minDescriptionCharacters}`;
  const hasImage = sql`exists (
    select 1 from ${canonicalImages}
    where ${qualified(canonicalImages.productId)} = ${qualified(canonicalProducts.id)}
      and ${qualified(canonicalImages.status)} = 'active'
      and ${qualified(canonicalImages.kind)} = 'image'
  )`;
  const hasIdentifier = sql`(
    ${canonicalProducts.modelCode} is not null
    or exists (
      select 1 from ${productIdentifiers}
      where ${qualified(productIdentifiers.productId)} = ${qualified(canonicalProducts.id)}
        and ${qualified(productIdentifiers.status)} = 'active'
    )
  )`;

  return (
    and(
      scope.kind === 'categories'
        ? inArray(canonicalProducts.categoryId, [...scope.ids])
        : undefined,
      eq(canonicalProducts.status, 'active'),
      eq(canonicalProducts.isDemo, false),
      sql`btrim(${canonicalProducts.name}, ${TRIM_SET}) <> ''`,
      withheldSources.length === 0
        ? undefined
        : sql`not exists (
            select 1 from ${canonicalProductSourceLinks}
            join ${sourceRecords}
              on ${qualified(sourceRecords.id)} = ${qualified(canonicalProductSourceLinks.sourceRecordId)}
            where ${qualified(canonicalProductSourceLinks.productId)} = ${qualified(canonicalProducts.id)}
              and ${qualified(canonicalProductSourceLinks.status)} = 'active'
              and ${qualified(sourceRecords.sourceId)} in (${sql.join(
                withheldSources.map((id) => sql`${id}`),
                sql`, `,
              )})
          )`,
      or(hasDescription, and(hasImage, hasIdentifier)),
    ) ?? null
  );
}

/** How many products the sitemap LISTS: the size of the filtered, indexable set. */
export async function countIndexableProductsForSitemap(
  db: DatabaseOrTransaction,
  criteria: IndexableProductCriteria,
): Promise<number> {
  const where = await indexableProductWhere(db, criteria);
  if (where === null) return 0;
  const [row] = await db.select({ total: count() }).from(canonicalProducts).where(where);
  return row?.total ?? 0;
}

/** One page of the FILTERED, indexable product set, ordered by id. */
export async function listIndexableProductSitemapPage(
  db: DatabaseOrTransaction,
  criteria: IndexableProductCriteria,
  offset: number,
  limit: number,
): Promise<SeoSitemapCandidateRow[]> {
  const where = await indexableProductWhere(db, criteria);
  if (where === null) return [];
  return listCanonicalProductSitemapPage(db, offset, limit, where);
}

/**
 * One page of product sitemap candidates, ordered by id.
 *
 * `ORDER BY id` with `OFFSET` rather than a keyset cursor: a sitemap index has
 * to name its children by a stable, addressable URL, and a cursor changes the
 * moment a row is inserted. The order is the primary key's, so page N holds the
 * same rows across a regeneration unless the catalogue itself changed — which
 * is what makes a failed fetch of `/seo/sitemaps/products/7.xml` resumable by
 * fetching that one URL again, with no job state anywhere.
 *
 * With no `filter` this is a page of the WHOLE catalogue (the operator coverage
 * read, which wants the refused rows too); with one — {@link indexableProductWhere}
 * — it is a page of that filtered set, and the aggregates are read for exactly
 * the page's own ids because they are sparse across the id range.
 */
export async function listCanonicalProductSitemapPage(
  db: DatabaseOrTransaction,
  offset: number,
  limit: number,
  filter?: SQL,
): Promise<SeoSitemapCandidateRow[]> {
  const rows = await db
    .select({
      id: canonicalProducts.id,
      slug: canonicalProducts.slug,
      name: canonicalProducts.name,
      status: canonicalProducts.status,
      categoryId: canonicalProducts.categoryId,
      description: canonicalProducts.description,
      modelCode: canonicalProducts.modelCode,
      isDemo: canonicalProducts.isDemo,
      createdAt: canonicalProducts.createdAt,
      lastReviewedAt: canonicalProducts.lastReviewedAt,
    })
    .from(canonicalProducts)
    .where(filter)
    .orderBy(asc(canonicalProducts.id))
    .limit(limit)
    .offset(offset);
  const first = rows[0];
  const last = rows[rows.length - 1];
  if (first === undefined || last === undefined) return [];

  // An unfiltered page IS the id range between its first and last row (see
  // `aggregatesForProductRange`); a filtered one is sparse across that range.
  const parts = await aggregatesForProductRange(
    db,
    filter === undefined
      ? { kind: 'range', minId: first.id, maxId: last.id }
      : { kind: 'ids', ids: rows.map((row) => row.id) },
  );
  return rows.map((row) => {
    const aggregate = aggregateFor(row, parts);
    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      status: row.status,
      categoryId: row.categoryId,
      lastmod: aggregate.lastmod,
      indexRightGranted: aggregate.indexRightGranted,
      isDemo: row.isDemo,
      descriptionLength: (row.description ?? '').trim().length,
      imageCount: aggregate.imageCount,
      identifierCount: aggregate.identifierCount + (row.modelCode === null ? 0 : 1),
      catalogueEntryCount: 0,
    };
  });
}

/** How many brands the sitemap considers. */
export async function countBrandsForSitemap(db: DatabaseOrTransaction): Promise<number> {
  const [row] = await db.select({ total: count() }).from(brands);
  return row?.total ?? 0;
}

/**
 * One page of brand sitemap candidates.
 *
 * A brand's own `updated_at` is safe here in a way a product's is not: nothing
 * polls a brand row per offer, and `applyBrandSourceObservation` writes only
 * when a field changes. Its content is judged by `product_count` — a brand page
 * IS its product list, and a brand with one product duplicates that product's
 * own page.
 */
export async function listBrandSitemapPage(
  db: DatabaseOrTransaction,
  offset: number,
  limit: number,
): Promise<SeoSitemapCandidateRow[]> {
  const rows = await db
    .select({
      id: brands.id,
      slug: brands.slug,
      name: brands.name,
      status: brands.status,
      description: brands.description,
      logoFileId: brands.logoFileId,
      updatedAt: brands.updatedAt,
      lastReviewedAt: brands.lastReviewedAt,
    })
    .from(brands)
    .orderBy(asc(brands.id))
    .limit(limit)
    .offset(offset);
  const first = rows[0];
  const last = rows[rows.length - 1];
  if (first === undefined || last === undefined) return [];

  // The REAL count the brand page is judged by: active, non-demo products with
  // something to buy — not the `product_count` rollup, which counts products
  // nobody can buy and demo data. One grouped statement over the page's id range
  // (see `aggregatesForProductRange` for why not a subquery per brand).
  const counts = await db
    .select({ brandId: canonicalProducts.brandId, total: count() })
    .from(canonicalProducts)
    .where(
      and(
        gte(canonicalProducts.brandId, first.id),
        lte(canonicalProducts.brandId, last.id),
        eq(canonicalProducts.status, 'active'),
        eq(canonicalProducts.isDemo, false),
        hasActiveOffer(),
      ),
    )
    .groupBy(canonicalProducts.brandId);
  const productCounts = new Map(counts.map((row) => [row.brandId ?? '', Number(row.total)]));

  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    status: row.status,
    categoryId: null,
    lastmod: row.lastReviewedAt ?? row.updatedAt,
    // A brand is Mercaria's own canonical organisation record; it carries no
    // per-source display right of its own, and the products beneath it carry
    // theirs on their own pages.
    indexRightGranted: true,
    isDemo: false,
    descriptionLength: (row.description ?? '').trim().length,
    imageCount: row.logoFileId === null ? 0 : 1,
    identifierCount: 0,
    catalogueEntryCount: productCounts.get(row.id) ?? 0,
  }));
}

/**
 * The `lastmod` and the source `index` right for ONE product.
 *
 * The same two expressions the sitemap page uses, so a document and the sitemap
 * entry beside it cannot disagree about either.
 */
export async function findProductSeoFacts(
  db: DatabaseOrTransaction,
  productId: string,
): Promise<{ lastmod: Date | null; indexRightGranted: boolean; isDemo: boolean } | undefined> {
  const [row] = await db
    .select({
      id: canonicalProducts.id,
      isDemo: canonicalProducts.isDemo,
      createdAt: canonicalProducts.createdAt,
      lastReviewedAt: canonicalProducts.lastReviewedAt,
    })
    .from(canonicalProducts)
    .where(eq(canonicalProducts.id, productId))
    .limit(1);
  if (!row) return undefined;
  const aggregate = aggregateFor(
    row,
    await aggregatesForProductRange(db, { kind: 'range', minId: row.id, maxId: row.id }),
  );
  return {
    lastmod: aggregate.lastmod,
    indexRightGranted: aggregate.indexRightGranted,
    isDemo: row.isDemo,
  };
}

/** One product, as a related-products link needs it. */
export interface RelatedProductRow {
  readonly slug: string;
  readonly name: string;
}

/**
 * Other products worth linking from a product page (SEO M3): the same category
 * (or, for a product filed under none, the same brand), active, real (not demo), and with at least one ACTIVE offer — a related link
 * to a product nobody sells is a dead end for a shopper and a thin page for a
 * crawler.
 *
 * Ordered by the most recently confirmed first, then id, so the block is stable
 * between two crawls unless the catalogue moved.
 */
export async function listRelatedProductsForSeo(
  db: DatabaseOrTransaction,
  input: {
    readonly productId: string;
    /** The product's category, when it has one. */
    readonly categoryId?: string;
    /** Its brand: what "related" means for a product filed under no category. */
    readonly brandId?: string;
    readonly limit: number;
  },
): Promise<RelatedProductRow[]> {
  // Nothing to relate on: a product with neither a category nor a brand has no
  // honest neighbours, and an unrelated list is a link farm.
  const sameGroup =
    input.categoryId !== undefined
      ? eq(canonicalProducts.categoryId, input.categoryId)
      : input.brandId !== undefined
        ? eq(canonicalProducts.brandId, input.brandId)
        : undefined;
  if (sameGroup === undefined) return [];
  return db
    .select({ slug: canonicalProducts.slug, name: canonicalProducts.name })
    .from(canonicalProducts)
    .where(
      and(
        sameGroup,
        eq(canonicalProducts.status, 'active'),
        eq(canonicalProducts.isDemo, false),
        sql`${canonicalProducts.id} <> ${input.productId}`,
        sql`exists (
          select 1 from ${canonicalVariants}
          join ${offers} on ${qualified(offers.canonicalVariantId)} = ${qualified(canonicalVariants.id)}
          where ${qualified(canonicalVariants.productId)} = ${qualified(canonicalProducts.id)}
            and ${qualified(offers.status)} = 'active'
        )`,
      ),
    )
    .orderBy(sql`${canonicalProducts.lastSeenAt} desc nulls last`, asc(canonicalProducts.id))
    .limit(input.limit);
}

/**
 * How many products each of several brands has, in one round trip.
 *
 * Read from the products themselves rather than from `brands.product_count`
 * when a caller needs the live number — the rollup is maintained by the write
 * chokepoints and is the right thing for a sitemap scan, but a page rendering
 * "3 products" beside a count of 4 is the kind of disagreement a shopper
 * notices.
 */
export async function countProductsByBrand(
  db: DatabaseOrTransaction,
  brandIds: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  if (brandIds.length === 0) return new Map();
  const rows = await db
    .select({ brandId: canonicalProducts.brandId, total: count() })
    .from(canonicalProducts)
    .where(
      and(
        isNotNull(canonicalProducts.brandId),
        inArray(canonicalProducts.brandId, [...brandIds]),
        eq(canonicalProducts.status, 'active'),
      ),
    )
    .groupBy(canonicalProducts.brandId);
  return new Map(rows.map((row) => [row.brandId ?? '', row.total]));
}

/** The most recent meaningful change across the whole product catalogue. */
export async function latestProductLastmod(db: DatabaseOrTransaction): Promise<Date | null> {
  const [row] = await db
    .select({ latest: max(canonicalFieldProvenance.selectedAt) })
    .from(canonicalFieldProvenance)
    .where(isNotNull(canonicalFieldProvenance.productId));
  return row?.latest ?? null;
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Categories (#367 workstream 9)                                             */
/* ────────────────────────────────────────────────────────────────────────── */

/**
 * One category, as the SEO resolver needs it.
 *
 * A narrow projection rather than the taxonomy DTO: this domain composes a
 * title, a trail and an indexability verdict, and a row carrying a lifecycle it
 * does not read is a row somebody eventually reads.
 */
export interface CategorySeoRow {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly lifecycle: string;
  readonly isActive: boolean;
  /** Root-first, excluding this row — the taxonomy's own authority (ADR 0007 D2). */
  readonly ancestorIds: readonly string[];
  readonly mergedIntoCategoryId: string | null;
  readonly updatedAt: Date | null;
}

const CATEGORY_SEO_COLUMNS = {
  id: categories.id,
  slug: categories.slug,
  name: categories.name,
  lifecycle: categories.lifecycle,
  isActive: categories.isActive,
  ancestorIds: categories.ancestorIds,
  mergedIntoCategoryId: categories.mergedIntoCategoryId,
  updatedAt: categories.updatedAt,
} as const;

/**
 * One category by its public handle — its ID or its current SLUG.
 *
 * The id is tried FIRST and in its own statement. An id is opaque and a slug is
 * chosen, so one query `where id = $1 or slug = $1` would let a category whose
 * slug happened to equal another's id shadow it — and the shadowing row is the
 * one a shopper never asked for. Two statements make the precedence explicit
 * rather than dependent on which row the planner returned.
 *
 * Every lifecycle is returned, including `merged` and `suppressed`: the caller
 * decides what to do with a withdrawn category, and a read that hid them would
 * make a tombstone indistinguishable from an address that never existed.
 */
export async function findCategorySeoRow(
  db: DatabaseOrTransaction,
  handle: string,
): Promise<CategorySeoRow | undefined> {
  const [byId] = await db
    .select(CATEGORY_SEO_COLUMNS)
    .from(categories)
    .where(eq(categories.id, handle))
    .limit(1);
  if (byId) return byId;

  const [bySlug] = await db
    .select(CATEGORY_SEO_COLUMNS)
    .from(categories)
    .where(eq(categories.slug, handle))
    .limit(1);
  return bySlug;
}

/**
 * The ancestors of one category, root-first, for its breadcrumb trail.
 *
 * Ordered in TypeScript from `ancestorIds` rather than by any column: that
 * array IS the root-first order, and an `order by position` would re-derive it
 * from sibling ordering, which says nothing about depth. An ancestor row that
 * has gone missing is simply absent from the trail — a breadcrumb with a hole
 * is better than one that invents a level.
 */
export async function listCategoryBreadcrumb(
  db: DatabaseOrTransaction,
  ancestorIds: readonly string[],
): Promise<readonly { readonly id: string; readonly slug: string; readonly name: string }[]> {
  if (ancestorIds.length === 0) return [];
  const rows = await db
    .select({ id: categories.id, slug: categories.slug, name: categories.name })
    .from(categories)
    .where(inArray(categories.id, [...ancestorIds]));
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ancestorIds.flatMap((id) => {
    const row = byId.get(id);
    return row === undefined ? [] : [row];
  });
}

/**
 * How many active listings each of these categories' pages shows.
 *
 * Demo listings are NOT counted (SEO M1): a shelf made of preview items is not
 * a shelf.
 *
 * Counted on `category_slugs`, which carries the category's own slug plus every
 * ancestor's, because that is what the browse read filters on — so this is the
 * number a shopper sees rather than a different one computed from
 * `category_id`. A parent's page legitimately counts its descendants' listings;
 * counting only direct assignments would call every grouping level thin.
 */
export async function countActiveListingsInCategories(
  db: DatabaseOrTransaction,
  slugs: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  if (slugs.length === 0) return new Map();
  const totals = new Map<string, number>();
  for (const slug of slugs) {
    const [row] = await db
      .select({ total: count() })
      .from(listings)
      .where(
        and(listingIsPubliclyLive(), sql`${listings.categorySlugs} @> array[${slug}]::text[]`),
      );
    totals.set(slug, row?.total ?? 0);
  }
  return totals;
}

/** The published, active top-level categories, in the taxonomy's own order. */
export async function listTopLevelCategories(
  db: DatabaseOrTransaction,
): Promise<readonly { readonly slug: string; readonly name: string }[]> {
  return db
    .select({ slug: categories.slug, name: categories.name })
    .from(categories)
    .where(
      and(
        isNull(categories.parentId),
        eq(categories.lifecycle, 'published'),
        eq(categories.isActive, true),
      ),
    )
    .orderBy(asc(categories.position), asc(categories.name));
}

/**
 * How many active, real (not demo) listings one store has for sale.
 *
 * What a shop page is judged on: a shop with a logo and no stock is not a
 * result, and a flagged store's listings are never counted.
 */
export async function countActiveListingsForStore(
  db: DatabaseOrTransaction,
  storeId: string,
): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(listings)
    .where(and(eq(listings.storeId, storeId), listingIsPubliclyLive()));
  return row?.total ?? 0;
}

/** Every category the sitemap may consider. */
export async function countCategoriesForSitemap(db: DatabaseOrTransaction): Promise<number> {
  const [row] = await db.select({ total: count() }).from(categories);
  return row?.total ?? 0;
}

/**
 * One page of category sitemap candidates.
 *
 * `catalogueEntryCount` is the listing count its page shows, so the same
 * `assessCatalogueContent` that judges a brand judges a category — a shelf with
 * one item on it duplicates that item's own page, which is #75 policy rule 8
 * arriving through the taxonomy's door.
 *
 * `categoryId` is the row's OWN id, which is what makes a canary cohort able to
 * include a category at all: every other candidate type answers `null` there
 * unless it carries somebody else's category.
 */
export async function listCategorySitemapPage(
  db: DatabaseOrTransaction,
  offset: number,
  limit: number,
): Promise<SeoSitemapCandidateRow[]> {
  const rows = await db
    .select({
      id: categories.id,
      slug: categories.slug,
      name: categories.name,
      lifecycle: categories.lifecycle,
      isActive: categories.isActive,
      updatedAt: categories.updatedAt,
    })
    .from(categories)
    .orderBy(asc(categories.id))
    .limit(limit)
    .offset(offset);

  // The same two counts the category page is judged by: canonical products with
  // something to buy filed under it or a descendant, plus unattached listings.
  const entryCounts = new Map<string, number>();
  for (const row of rows) {
    const [products, unattached] = await Promise.all([
      countCategoryProducts(db, row.id),
      countCategoryListings(db, row.slug),
    ]);
    entryCounts.set(row.id, products + unattached);
  }

  // Published, active children per parent in this page's range: the links a hub
  // renders, counted the way `listChildCategories` lists them.
  const childCounts = new Map<string, number>();
  if (rows.length > 0) {
    const children = await db
      .select({ parentId: categories.parentId, total: count() })
      .from(categories)
      .where(
        and(
          inArray(
            categories.parentId,
            rows.map((row) => row.id),
          ),
          eq(categories.lifecycle, 'published'),
          eq(categories.isActive, true),
        ),
      )
      .groupBy(categories.parentId);
    for (const child of children) childCounts.set(child.parentId ?? '', Number(child.total));
  }

  return rows.map((row) => ({
    id: row.id,
    slug: row.slug,
    name: row.name,
    // The policy reads a `status`, and a category states its state in two
    // columns. `published AND is_active` is the conjunction the public
    // navigation read already uses (`docs/navigation.md`): the derived flag and
    // the lifecycle can disagree until the `post` migration lands, and a page
    // should be withheld when EITHER says withdrawn.
    status: row.lifecycle === 'published' && row.isActive ? 'active' : 'suppressed',
    categoryId: row.id,
    lastmod: row.updatedAt,
    // A category is Mercaria's own taxonomy record; the listings beneath it
    // carry their sources' rights on their own pages.
    indexRightGranted: true,
    isDemo: false,
    // A category has no description column, so its content IS its catalogue.
    descriptionLength: 0,
    imageCount: 0,
    identifierCount: 0,
    catalogueEntryCount: entryCounts.get(row.id) ?? 0,
    subcategoryCount: childCounts.get(row.id) ?? 0,
  }));
}

/* ────────────────────────────────────────────────────────────────────────── */
/* Shops and listings (SEO M5)                                                */
/* ────────────────────────────────────────────────────────────────────────── */

/** How many shops the sitemap lists: chosen native shops plus unlinked external merchants. */
export async function countShopsForSitemap(db: DatabaseOrTransaction): Promise<number> {
  const [row] = await db.execute<{ total: number }>(sql`
    select (
      (select count(*) from stores s where s.status = 'active' and not s.is_demo)
      +
      (select count(*) from merchants m
        where not exists (
          select 1 from native_store_links nl
          join stores ns on ns.id = nl.store_id
          where nl.merchant_id = m.id and nl.status = 'active' and ns.status = 'active'
        ))
    )::int as total
  `);
  return Number(row?.total ?? 0);
}

/**
 * One page of shop sitemap candidates: native shops first, then external
 * merchants that are NOT a native shop. One business appears once, at its chosen
 * canonical URL (`/stores/:handle` for a native shop, `/merchants/:slug`
 * otherwise).
 *
 * Two steps, for `aggregatesForProductRange`'s reason: a cheap ordered page of
 * rows, then ONE grouped statement per kind over the page's id range for the
 * counts and the `lastmod` — never a subquery per shop.
 */
export async function listShopSitemapPage(
  db: DatabaseOrTransaction,
  offset: number,
  limit: number,
): Promise<SeoSitemapCandidateRow[]> {
  const rows = await db.execute<{
    kind: string;
    id: string;
    slug: string;
    name: string;
    status: string;
    description: string | null;
    lastmod: Date | string | null;
  }>(sql`
    select * from (
      select 'native' as kind, s.id as id, s.handle as slug, s.name as name, s.status as status,
             s.description as description, null::timestamptz as lastmod
      from stores s
      where s.status = 'active' and not s.is_demo
      union all
      select 'merchant' as kind, m.id as id, m.slug as slug, m.name as name, m.status as status,
             m.description as description, coalesce(m.last_reviewed_at, m.updated_at) as lastmod
      from merchants m
      where not exists (
        select 1 from native_store_links nl
        join stores ns on ns.id = nl.store_id
        where nl.merchant_id = m.id and nl.status = 'active' and ns.status = 'active'
      )
    ) shops
    order by kind, id
    offset ${offset} limit ${limit}
  `);
  const page = [...rows];
  const natives = page.filter((row) => row.kind === 'native');
  const merchantRows = page.filter((row) => row.kind === 'merchant');

  // `order by kind, id` makes each kind's rows a contiguous id range.
  const [nativeStats, merchantCounts] = await Promise.all([
    natives.length === 0
      ? Promise.resolve([])
      : db
          .select({
            storeId: listings.storeId,
            total: count(),
            lastmod: max(listings.updatedAt),
          })
          .from(listings)
          .where(
            and(
              gte(listings.storeId, natives[0]?.id ?? ''),
              lte(listings.storeId, natives[natives.length - 1]?.id ?? ''),
              listingIsPubliclyLive(),
            ),
          )
          .groupBy(listings.storeId),
    merchantRows.length === 0
      ? Promise.resolve([])
      : db
          .select({
            merchantId: offers.merchantId,
            total: sql<number>`count(distinct ${canonicalProducts.id})`,
          })
          .from(offers)
          .innerJoin(canonicalVariants, eq(canonicalVariants.id, offers.canonicalVariantId))
          .innerJoin(canonicalProducts, eq(canonicalProducts.id, canonicalVariants.productId))
          .where(
            and(
              gte(offers.merchantId, merchantRows[0]?.id ?? ''),
              lte(offers.merchantId, merchantRows[merchantRows.length - 1]?.id ?? ''),
              eq(offers.status, 'active'),
              eq(canonicalProducts.status, 'active'),
              eq(canonicalProducts.isDemo, false),
            ),
          )
          .groupBy(offers.merchantId),
  ]);
  const nativeByStore = new Map(
    nativeStats.map((row) => [
      row.storeId ?? '',
      { total: Number(row.total), lastmod: row.lastmod === null ? null : new Date(row.lastmod) },
    ]),
  );
  const merchantProducts = new Map(
    merchantCounts.map((row) => [row.merchantId ?? '', Number(row.total)]),
  );

  return page.map((row) => {
    const isNative = row.kind === 'native';
    const stats = isNative ? nativeByStore.get(row.id) : undefined;
    return {
      id: row.id,
      slug: row.slug,
      name: row.name,
      status: row.status,
      categoryId: null,
      lastmod: isNative
        ? (stats?.lastmod ?? null)
        : row.lastmod === null
          ? null
          : new Date(row.lastmod),
      indexRightGranted: true,
      isDemo: false,
      descriptionLength: (row.description ?? '').trim().length,
      imageCount: 0,
      identifierCount: 0,
      catalogueEntryCount: isNative ? (stats?.total ?? 0) : (merchantProducts.get(row.id) ?? 0),
      routeId: isNative ? ('native_store' as const) : ('merchant' as const),
    };
  });
}

/**
 * Listings that are sitemap CANDIDATES: publicly live, and their own canonical —
 * a second-hand listing, or a listing attached to no canonical product. A new
 * listing attached to a product canonicalizes to it and is never a candidate.
 */
function listingSitemapWhere() {
  return and(listingIsPubliclyLive(), sql`not ${listingMayConsolidate()}`);
}

export async function countListingsForSitemap(db: DatabaseOrTransaction): Promise<number> {
  const [row] = await db.select({ total: count() }).from(listings).where(listingSitemapWhere());
  return row?.total ?? 0;
}

export async function listListingSitemapPage(
  db: DatabaseOrTransaction,
  offset: number,
  limit: number,
): Promise<SeoSitemapCandidateRow[]> {
  const rows = await db
    .select({
      id: listings.id,
      title: listings.title,
      status: listings.status,
      updatedAt: listings.updatedAt,
      descriptionLength: sql<number>`char_length(btrim(${qualified(listings.description)}))`,
      priced: sql<boolean>`${qualified(listings.priceRangeMinAmount)} is not null`,
    })
    .from(listings)
    .where(listingSitemapWhere())
    .orderBy(asc(listings.id))
    .limit(limit)
    .offset(offset);
  const first = rows[0];
  const last = rows[rows.length - 1];
  if (first === undefined || last === undefined) return [];

  // Photos: one grouped statement over the page's id range, not a subquery per row.
  const photos = await db
    .select({ listingId: listingImages.listingId, total: count() })
    .from(listingImages)
    .where(
      and(
        gte(listingImages.listingId, first.id),
        lte(listingImages.listingId, last.id),
        eq(listingImages.kind, 'image'),
      ),
    )
    .groupBy(listingImages.listingId);
  const imageCounts = new Map(photos.map((row) => [row.listingId, Number(row.total)]));

  return rows.map((row) => ({
    id: row.id,
    slug: row.id,
    name: row.title,
    status: row.status === 'active' ? 'active' : 'suppressed',
    categoryId: null,
    lastmod: row.updatedAt,
    indexRightGranted: true,
    isDemo: false,
    descriptionLength: Number(row.descriptionLength),
    imageCount: imageCounts.get(row.id) ?? 0,
    identifierCount: 0,
    catalogueEntryCount: 0,
    priced: row.priced,
  }));
}
