/**
 * The reads behind the hub pages (SEO M4): what a category, a brand, a shop and
 * the directories LIST, so that a hub is its assortment and a crawler can follow
 * a plain link to every page worth indexing.
 *
 * READ ONLY, and every list has the same three rules:
 *
 *  - **Real inventory only.** Demo products and demo listings (and every
 *    listing of a demo store) are never listed (`listingIsDemoExpression`).
 *  - **Something to buy.** A product is listed only while it has an ACTIVE offer,
 *    and a listing only while it is `active` — a hub that links to a page with
 *    nothing on it is a dead end for a shopper and a thin page for a crawler.
 *  - **Canonical URLs.** A listing that is attached to a canonical product is
 *    NOT listed separately: its address is the product's, and a hub linking to
 *    both would link the same thing twice through two URLs.
 *
 * Bounded (`limit`) and ordered by the most recently confirmed first, then id,
 * so a block is stable between two crawls unless the catalogue moved.
 */

import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { qualified } from '@oxy.so/db';
import type { ItemConditionKey } from '@mercaria/shared-types';
import type { DatabaseOrTransaction } from '../postgres.js';
import { listingIsPubliclyLive } from '../catalog/listingVisibility.js';
import { canonicalProducts, canonicalVariants } from '../schema/canonicalCatalog.js';
import { categories, listings, productVariants } from '../schema/catalog.js';
import { nativeStoreLinks } from '../schema/merchants.js';
import { nativeListingLinks, offers } from '../schema/offers.js';
import { brands } from '../schema/organizations.js';
import { stores } from '../schema/stores.js';

/** A named page a hub links to. */
export interface HubEntry {
  readonly slug: string;
  readonly name: string;
}

/** A native listing a hub links to (its address is `/products/:id`). */
export interface HubListingEntry {
  readonly id: string;
  readonly title: string;
}

/** A product has at least one ACTIVE offer. */
export function hasActiveOffer() {
  return sql`exists (
    select 1 from ${canonicalVariants}
    join ${offers} on ${qualified(offers.canonicalVariantId)} = ${qualified(canonicalVariants.id)}
    where ${qualified(canonicalVariants.productId)} = ${qualified(canonicalProducts.id)}
      and ${qualified(offers.status)} = 'active'
  )`;
}

/** Published, active child categories of one category, in the taxonomy's order. */
export async function listChildCategories(
  db: DatabaseOrTransaction,
  parentId: string,
): Promise<(HubEntry & { readonly id: string })[]> {
  return db
    .select({ id: categories.id, slug: categories.slug, name: categories.name })
    .from(categories)
    .where(
      and(
        eq(categories.parentId, parentId),
        eq(categories.lifecycle, 'published'),
        eq(categories.isActive, true),
      ),
    )
    .orderBy(asc(categories.position), asc(categories.name));
}

/** Every published, active category, root first — the `/explore` tree. */
export async function listAllPublishedCategories(
  db: DatabaseOrTransaction,
): Promise<(HubEntry & { readonly parentId: string | null; readonly id: string })[]> {
  return db
    .select({
      id: categories.id,
      slug: categories.slug,
      name: categories.name,
      parentId: categories.parentId,
    })
    .from(categories)
    .where(and(eq(categories.lifecycle, 'published'), eq(categories.isActive, true)))
    .orderBy(asc(categories.position), asc(categories.name));
}

/** Canonical products filed in a category or any descendant, with something to buy. */
export async function listCategoryProducts(
  db: DatabaseOrTransaction,
  input: { readonly categoryId: string; readonly limit: number },
): Promise<HubEntry[]> {
  return db
    .select({ slug: canonicalProducts.slug, name: canonicalProducts.name })
    .from(canonicalProducts)
    .innerJoin(categories, eq(categories.id, canonicalProducts.categoryId))
    .where(
      and(
        eq(canonicalProducts.status, 'active'),
        eq(canonicalProducts.isDemo, false),
        sql`(${categories.id} = ${input.categoryId} or ${input.categoryId} = any(${categories.ancestorIds}))`,
        hasActiveOffer(),
      ),
    )
    .orderBy(sql`${canonicalProducts.lastSeenAt} desc nulls last`, asc(canonicalProducts.id))
    .limit(input.limit);
}

/** Conditions that make a listing a SECOND-HAND one (its own page, its own photos). */
const SECOND_HAND_CONDITIONS = [
  'refurbished_manufacturer',
  'refurbished_seller',
  'used_like_new',
  'used_good',
  'used_fair',
  'used_poor',
] as const;

/**
 * Could this listing's page canonicalize into a canonical product's? (SEO M6)
 *
 * A NEW, interchangeable listing consolidates into the product it is an instance
 * of; a second-hand one never does. "Is an instance of" has two sources — a
 * barcode that resolves to a product's GTIN, and an active `native_listing_links`
 * attachment — and resolving the first exactly needs the GTIN normaliser, so this
 * says "MAY": any barcode or any active link on a non-second-hand listing. The
 * direction is the safe one for a list and a sitemap: a listing that might be
 * another page's duplicate is left off them, never listed twice.
 */
export function listingMayConsolidate() {
  return sql`(
    ${qualified(listings.condition)} not in (${sql.join(
      SECOND_HAND_CONDITIONS.map((key) => sql`${key}`),
      sql`, `,
    )})
    and (
      exists (
        select 1 from ${productVariants}
        where ${qualified(productVariants.listingId)} = ${qualified(listings.id)}
          and ${qualified(productVariants.barcode)} is not null
          and btrim(${qualified(productVariants.barcode)}) <> ''
      )
      or exists (
        select 1 from ${nativeListingLinks}
        where ${qualified(nativeListingLinks.listingId)} = ${qualified(listings.id)}
          and ${qualified(nativeListingLinks.status)} = 'active'
      )
    )
  )`;
}

/**
 * The canonical product a listing is attached to through the offer graph's own
 * `native_listing_links`, when every active link names the SAME product.
 */
export async function findProductIdViaListingLinks(
  db: DatabaseOrTransaction,
  listingId: string,
): Promise<string | null> {
  const rows = await db
    .selectDistinct({ productId: canonicalVariants.productId })
    .from(nativeListingLinks)
    .innerJoin(canonicalVariants, eq(canonicalVariants.id, nativeListingLinks.canonicalVariantId))
    .where(
      and(eq(nativeListingLinks.listingId, listingId), eq(nativeListingLinks.status, 'active')),
    );
  return rows.length === 1 ? (rows[0]?.productId ?? null) : null;
}

/** Native listings in a category that are NOT attached to a canonical product. */
export async function listCategoryListings(
  db: DatabaseOrTransaction,
  input: { readonly categorySlug: string; readonly limit: number },
): Promise<HubListingEntry[]> {
  return db
    .select({ id: listings.id, title: listings.title })
    .from(listings)
    .where(
      and(
        listingIsPubliclyLive(),
        sql`${listings.categorySlugs} @> array[${input.categorySlug}]::text[]`,
        sql`not ${listingMayConsolidate()}`,
      ),
    )
    .orderBy(sql`${listings.publishedAt} desc nulls last`, asc(listings.id))
    .limit(input.limit);
}

/** A brand's canonical products with something to buy. */
export async function listBrandProducts(
  db: DatabaseOrTransaction,
  input: { readonly brandId: string; readonly limit: number },
): Promise<HubEntry[]> {
  return db
    .select({ slug: canonicalProducts.slug, name: canonicalProducts.name })
    .from(canonicalProducts)
    .where(
      and(
        eq(canonicalProducts.brandId, input.brandId),
        eq(canonicalProducts.status, 'active'),
        eq(canonicalProducts.isDemo, false),
        hasActiveOffer(),
      ),
    )
    .orderBy(sql`${canonicalProducts.lastSeenAt} desc nulls last`, asc(canonicalProducts.id))
    .limit(input.limit);
}

/** The canonical products one merchant currently has an active offer for. */
export async function listMerchantProducts(
  db: DatabaseOrTransaction,
  input: { readonly merchantId: string; readonly limit: number },
): Promise<HubEntry[]> {
  return db
    .select({ slug: canonicalProducts.slug, name: canonicalProducts.name })
    .from(canonicalProducts)
    .where(
      and(
        eq(canonicalProducts.status, 'active'),
        eq(canonicalProducts.isDemo, false),
        sql`exists (
          select 1 from ${canonicalVariants}
          join ${offers} on ${qualified(offers.canonicalVariantId)} = ${qualified(canonicalVariants.id)}
          where ${qualified(canonicalVariants.productId)} = ${qualified(canonicalProducts.id)}
            and ${qualified(offers.status)} = 'active'
            and ${qualified(offers.merchantId)} = ${input.merchantId}
        )`,
      ),
    )
    .orderBy(sql`${canonicalProducts.lastSeenAt} desc nulls last`, asc(canonicalProducts.id))
    .limit(input.limit);
}

/** A native store's real active listings, newest first. */
export async function listStoreListings(
  db: DatabaseOrTransaction,
  input: { readonly storeId: string; readonly limit: number },
): Promise<HubListingEntry[]> {
  return db
    .select({ id: listings.id, title: listings.title })
    .from(listings)
    .where(and(eq(listings.storeId, input.storeId), listingIsPubliclyLive()))
    .orderBy(sql`${listings.publishedAt} desc nulls last`, asc(listings.id))
    .limit(input.limit);
}

/** The categories a store's real active listings are filed under, biggest first. */
export async function listStoreCategories(
  db: DatabaseOrTransaction,
  storeId: string,
): Promise<HubEntry[]> {
  return db
    .select({ slug: categories.slug, name: categories.name })
    .from(listings)
    .innerJoin(categories, eq(categories.id, listings.categoryId))
    .where(
      and(
        eq(listings.storeId, storeId),
        listingIsPubliclyLive(),
        eq(categories.lifecycle, 'published'),
        eq(categories.isActive, true),
      ),
    )
    .groupBy(categories.id, categories.slug, categories.name)
    .orderBy(sql`count(*) desc`, asc(categories.slug))
    .limit(8);
}

/**
 * Brands worth a directory entry: active, with at least `min` REAL products —
 * active, non-demo and with something to buy, the count the brand page is
 * judged by (not the `product_count` rollup).
 *
 * ONE grouped statement over the products, joined to the brands that clear the
 * bar — not a subquery per brand, which cost a scan of the products per brand.
 */
export async function listDirectoryBrands(
  db: DatabaseOrTransaction,
  input: { readonly min: number; readonly limit: number },
): Promise<(HubEntry & { readonly productCount: number })[]> {
  const counts = await db
    .select({ brandId: canonicalProducts.brandId, total: sql<number>`count(*)::int` })
    .from(canonicalProducts)
    .where(
      and(
        sql`${canonicalProducts.brandId} is not null`,
        eq(canonicalProducts.status, 'active'),
        eq(canonicalProducts.isDemo, false),
        hasActiveOffer(),
      ),
    )
    .groupBy(canonicalProducts.brandId)
    .having(sql`count(*) >= ${input.min}`);
  if (counts.length === 0) return [];
  const totals = new Map(counts.map((row) => [row.brandId ?? '', Number(row.total)]));
  const rows = await db
    .select({ id: brands.id, slug: brands.slug, name: brands.name })
    .from(brands)
    .where(and(eq(brands.status, 'active'), inArray(brands.id, [...totals.keys()])))
    .orderBy(asc(brands.name), asc(brands.slug))
    .limit(input.limit);
  return rows.map((row) => ({
    slug: row.slug,
    name: row.name,
    productCount: totals.get(row.id) ?? 0,
  }));
}

/**
 * Shops worth a directory entry: active, real, with at least `min` real
 * listings. One grouped statement over the listings, joined to the stores that
 * clear the bar.
 */
export async function listDirectoryStores(
  db: DatabaseOrTransaction,
  input: { readonly min: number; readonly limit: number },
): Promise<(HubEntry & { readonly listingCount: number })[]> {
  const counts = await db
    .select({ storeId: listings.storeId, total: sql<number>`count(*)::int` })
    .from(listings)
    .where(and(sql`${listings.storeId} is not null`, listingIsPubliclyLive()))
    .groupBy(listings.storeId)
    .having(sql`count(*) >= ${input.min}`);
  if (counts.length === 0) return [];
  const totals = new Map(counts.map((row) => [row.storeId ?? '', Number(row.total)]));
  const rows = await db
    .select({ id: stores.id, slug: stores.handle, name: stores.name })
    .from(stores)
    .where(
      and(
        eq(stores.status, 'active'),
        eq(stores.isDemo, false),
        inArray(stores.id, [...totals.keys()]),
      ),
    )
    .orderBy(asc(stores.handle))
    .limit(input.limit);
  return rows.map((row) => ({
    slug: row.slug,
    name: row.name,
    listingCount: totals.get(row.id) ?? 0,
  }));
}

/**
 * The native store an EXTERNAL merchant record is the same business as, by the
 * verified `native_store_links` (ADR 0002 D4 / #54). Keyed by merchant id.
 *
 * One business has ONE canonical URL: `/stores/:handle` when it has a native
 * shop, `/merchants/:handle` only for an external merchant with none.
 */
export async function findNativeStoreHandlesForMerchants(
  db: DatabaseOrTransaction,
  merchantIds: readonly string[],
): Promise<ReadonlyMap<string, string>> {
  if (merchantIds.length === 0) return new Map();
  const rows = await db
    .select({ merchantId: nativeStoreLinks.merchantId, handle: stores.handle })
    .from(nativeStoreLinks)
    .innerJoin(stores, eq(stores.id, nativeStoreLinks.storeId))
    .where(
      and(
        inArray(nativeStoreLinks.merchantId, [...merchantIds]),
        eq(nativeStoreLinks.status, 'active'),
        eq(stores.status, 'active'),
        isNull(nativeStoreLinks.revokedAt),
      ),
    );
  return new Map(rows.map((row) => [row.merchantId, row.handle]));
}

/** The merchants that have an active offer for some product, for a directory. */
export async function countMerchantProducts(
  db: DatabaseOrTransaction,
  merchantId: string,
): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`count(distinct ${canonicalProducts.id})::int` })
    .from(canonicalProducts)
    .innerJoin(canonicalVariants, eq(canonicalVariants.productId, canonicalProducts.id))
    .innerJoin(offers, eq(offers.canonicalVariantId, canonicalVariants.id))
    .where(
      and(
        eq(offers.status, 'active'),
        eq(offers.merchantId, merchantId),
        eq(canonicalProducts.status, 'active'),
        eq(canonicalProducts.isDemo, false),
      ),
    );
  return Number(row?.total ?? 0);
}

/** How many canonical products a category (and its descendants) lists. */
export async function countCategoryProducts(
  db: DatabaseOrTransaction,
  categoryId: string,
): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(canonicalProducts)
    .innerJoin(categories, eq(categories.id, canonicalProducts.categoryId))
    .where(
      and(
        eq(canonicalProducts.status, 'active'),
        eq(canonicalProducts.isDemo, false),
        sql`(${categories.id} = ${categoryId} or ${categoryId} = any(${categories.ancestorIds}))`,
        hasActiveOffer(),
      ),
    );
  return Number(row?.total ?? 0);
}

/** How many unattached native listings a category lists. */
export async function countCategoryListings(
  db: DatabaseOrTransaction,
  categorySlug: string,
): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(listings)
    .where(
      and(
        listingIsPubliclyLive(),
        sql`${listings.categorySlugs} @> array[${categorySlug}]::text[]`,
        sql`not ${listingMayConsolidate()}`,
      ),
    );
  return Number(row?.total ?? 0);
}

/** How many of a brand's canonical products have something to buy. */
export async function countBrandProducts(
  db: DatabaseOrTransaction,
  brandId: string,
): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(canonicalProducts)
    .where(
      and(
        eq(canonicalProducts.brandId, brandId),
        eq(canonicalProducts.status, 'active'),
        eq(canonicalProducts.isDemo, false),
        hasActiveOffer(),
      ),
    );
  return Number(row?.total ?? 0);
}

/** A selection of real products for the home page and the directories. */
export async function listFeaturedProducts(
  db: DatabaseOrTransaction,
  limit: number,
): Promise<HubEntry[]> {
  return db
    .select({ slug: canonicalProducts.slug, name: canonicalProducts.name })
    .from(canonicalProducts)
    .where(
      and(
        eq(canonicalProducts.status, 'active'),
        eq(canonicalProducts.isDemo, false),
        hasActiveOffer(),
      ),
    )
    .orderBy(sql`${canonicalProducts.lastSeenAt} desc nulls last`, asc(canonicalProducts.id))
    .limit(limit);
}

/**
 * The same owner's exact replacement for a listing that is gone (SEO M6): live,
 * by the same owner, the same normalised title and the same condition, newest
 * first. "Exact" is the point — a redirect to a merely SIMILAR listing would send
 * a buyer and a crawler to a different thing.
 */
export async function findReplacementListing(
  db: DatabaseOrTransaction,
  gone: {
    readonly id: string;
    readonly storeId: string | null;
    readonly oxyUserId: string | null;
    readonly title: string;
    readonly condition: string;
  },
): Promise<string | undefined> {
  const owner =
    gone.storeId !== null
      ? eq(listings.storeId, gone.storeId)
      : gone.oxyUserId !== null
        ? eq(listings.oxyUserId, gone.oxyUserId)
        : undefined;
  if (owner === undefined) return undefined;
  const [row] = await db
    .select({ id: listings.id })
    .from(listings)
    .where(
      and(
        owner,
        listingIsPubliclyLive(),
        sql`${listings.id} <> ${gone.id}`,
        sql`lower(btrim(${listings.title})) = lower(btrim(${gone.title}))`,
        sql`${listings.condition} = ${gone.condition}`,
      ),
    )
    .orderBy(sql`${listings.publishedAt} desc nulls last`, asc(listings.id))
    .limit(1);
  return row?.id;
}

/** Live second-hand listings attached to one canonical product, newest first. */
export async function listSecondHandListingsForProduct(
  db: DatabaseOrTransaction,
  input: { readonly productId: string; readonly limit: number },
): Promise<HubListingEntry[]> {
  return db
    .select({ id: listings.id, title: listings.title })
    .from(listings)
    .where(
      and(
        listingIsPubliclyLive(),
        inArray(listings.condition, [...SECOND_HAND_CONDITIONS]),
        sql`exists (
          select 1 from ${nativeListingLinks}
          join ${canonicalVariants} on ${qualified(canonicalVariants.id)} = ${qualified(nativeListingLinks.canonicalVariantId)}
          where ${qualified(nativeListingLinks.listingId)} = ${qualified(listings.id)}
            and ${qualified(nativeListingLinks.status)} = 'active'
            and ${qualified(canonicalVariants.productId)} = ${input.productId}
        )`,
      ),
    )
    .orderBy(sql`${listings.publishedAt} desc nulls last`, asc(listings.id))
    .limit(input.limit);
}

/** The condition keys a second-hand page is about — one list, for the hub and the sitemap. */
export const SECOND_HAND_CONDITION_KEYS: readonly ItemConditionKey[] = SECOND_HAND_CONDITIONS;

/** Live second-hand listings, optionally within one category, newest first. */
export async function listSecondHandListings(
  db: DatabaseOrTransaction,
  input: { readonly categorySlug?: string; readonly limit: number },
): Promise<HubListingEntry[]> {
  return db
    .select({ id: listings.id, title: listings.title })
    .from(listings)
    .where(
      and(
        listingIsPubliclyLive(),
        inArray(listings.condition, [...SECOND_HAND_CONDITIONS]),
        input.categorySlug === undefined
          ? undefined
          : sql`${listings.categorySlugs} @> array[${input.categorySlug}]::text[]`,
      ),
    )
    .orderBy(sql`${listings.publishedAt} desc nulls last`, asc(listings.id))
    .limit(input.limit);
}

/** How many live second-hand listings (optionally within one category). */
export async function countSecondHandListings(
  db: DatabaseOrTransaction,
  categorySlug?: string,
): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(listings)
    .where(
      and(
        listingIsPubliclyLive(),
        inArray(listings.condition, [...SECOND_HAND_CONDITIONS]),
        categorySlug === undefined
          ? undefined
          : sql`${listings.categorySlugs} @> array[${categorySlug}]::text[]`,
      ),
    );
  return Number(row?.total ?? 0);
}

/** Categories that have live second-hand listings, with how many, biggest first. */
export async function listSecondHandCategories(
  db: DatabaseOrTransaction,
  input: { readonly min: number; readonly limit: number },
): Promise<(HubEntry & { readonly count: number })[]> {
  const rows = await db
    .select({
      slug: categories.slug,
      name: categories.name,
      total: sql<number>`count(*)::int`,
    })
    .from(listings)
    .innerJoin(categories, eq(categories.id, listings.categoryId))
    .where(
      and(
        listingIsPubliclyLive(),
        inArray(listings.condition, [...SECOND_HAND_CONDITIONS]),
        eq(categories.lifecycle, 'published'),
        eq(categories.isActive, true),
      ),
    )
    .groupBy(categories.id, categories.slug, categories.name)
    .having(sql`count(*) >= ${input.min}`)
    .orderBy(sql`count(*) desc`, asc(categories.slug))
    .limit(input.limit);
  return rows.map((row) => ({ slug: row.slug, name: row.name, count: Number(row.total) }));
}
