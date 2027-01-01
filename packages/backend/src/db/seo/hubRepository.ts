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
import type { DatabaseOrTransaction } from '../postgres.js';
import { listingIsDemoExpression } from '../catalog/demoInventoryRepository.js';
import { canonicalProducts, canonicalVariants } from '../schema/canonicalCatalog.js';
import { categories, listings } from '../schema/catalog.js';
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
): Promise<HubEntry[]> {
  return db
    .select({ slug: categories.slug, name: categories.name })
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
        eq(listings.status, 'active'),
        sql`not ${listingIsDemoExpression()}`,
        sql`${listings.categorySlugs} @> array[${input.categorySlug}]::text[]`,
        sql`not exists (
          select 1 from ${nativeListingLinks}
          where ${qualified(nativeListingLinks.listingId)} = ${qualified(listings.id)}
            and ${qualified(nativeListingLinks.status)} = 'active'
        )`,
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
    .where(
      and(
        eq(listings.storeId, input.storeId),
        eq(listings.status, 'active'),
        sql`not ${listingIsDemoExpression()}`,
      ),
    )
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
        eq(listings.status, 'active'),
        sql`not ${listingIsDemoExpression()}`,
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
 */
export async function listDirectoryBrands(
  db: DatabaseOrTransaction,
  input: { readonly min: number; readonly limit: number },
): Promise<(HubEntry & { readonly productCount: number })[]> {
  const realCount = sql<number>`(
    select count(*)::int from ${canonicalProducts}
    where ${qualified(canonicalProducts.brandId)} = ${qualified(brands.id)}
      and ${qualified(canonicalProducts.status)} = 'active'
      and ${qualified(canonicalProducts.isDemo)} = false
      and ${hasActiveOffer()}
  )`;
  const rows = await db
    .select({ slug: brands.slug, name: brands.name, productCount: realCount })
    .from(brands)
    .where(and(eq(brands.status, 'active'), sql`${realCount} >= ${input.min}`))
    .orderBy(asc(brands.name), asc(brands.slug))
    .limit(input.limit);
  return rows.map((row) => ({ ...row, productCount: Number(row.productCount) }));
}

/** Shops worth a directory entry: active, real, with at least `min` real listings. */
export async function listDirectoryStores(
  db: DatabaseOrTransaction,
  input: { readonly min: number; readonly limit: number },
): Promise<(HubEntry & { readonly listingCount: number })[]> {
  const rows = await db
    .select({
      slug: stores.handle,
      name: stores.name,
      listingCount: sql<number>`(
        select count(*)::int from ${listings}
        where ${qualified(listings.storeId)} = ${qualified(stores.id)}
          and ${qualified(listings.status)} = 'active'
          and not ${listingIsDemoExpression()}
      )`,
    })
    .from(stores)
    .where(and(eq(stores.status, 'active'), eq(stores.isDemo, false)))
    .orderBy(asc(stores.handle));
  return rows
    .filter((row) => Number(row.listingCount) >= input.min)
    .map((row) => ({ ...row, listingCount: Number(row.listingCount) }))
    .slice(0, input.limit);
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
        eq(listings.status, 'active'),
        sql`not ${listingIsDemoExpression()}`,
        sql`${listings.categorySlugs} @> array[${categorySlug}]::text[]`,
        sql`not exists (
          select 1 from ${nativeListingLinks}
          where ${qualified(nativeListingLinks.listingId)} = ${qualified(listings.id)}
            and ${qualified(nativeListingLinks.status)} = 'active'
        )`,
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
