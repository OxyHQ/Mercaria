/**
 * Demo, preview and test inventory against a REAL PostgreSQL database (SEO M1).
 *
 * The flag is read through correlated SQL (`listing.is_demo OR its store's
 * is_demo`) in three places — the listing check, the offer check and the
 * category counts — and a drizzle column interpolated into a subquery whose
 * table is not in that statement's own FROM renders BARE and silently compares
 * two columns of the subquery to each other (`CONVENTIONS.md`). A mock cannot
 * tell that from a correct query, and the failure direction is permissive: a
 * demo listing would be counted as real.
 *
 * The database is SHARED across parallel files, so every id carries a per-run
 * suffix and counts are scoped to a category slug this file owns.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq, inArray, sql } from 'drizzle-orm';
import { uuidv7 } from '@oxy.so/db';
import { closePostgres, connectPostgres, type Database } from '../postgres.js';
import { listings } from '../schema/catalog.js';
import { stores } from '../schema/stores.js';
import { canonicalProducts } from '../schema/canonicalCatalog.js';
import { insertListing, type NewListing } from '../catalog/listingRepository.js';
import { insertStore } from '../stores/storeRepository.js';
import { findDemoOfferIds, findListingIsDemo } from '../catalog/demoInventoryRepository.js';
import {
  countActiveListingsInCategories,
  findProductSeoFacts,
  listCanonicalProductSitemapPage,
} from '../seo/seoRepository.js';
import { deleteTestCanonicalRows } from './canonical-teardown.js';
import { deleteTestStores } from './store-teardown.js';

let db: Database;

const RUN = uuidv7().slice(-12);
const CATEGORY_SLUG = `demo-inventory-${RUN}`;

const createdListingIds: string[] = [];
const createdStoreIds: string[] = [];
const createdProductIds: string[] = [];

beforeAll(async () => {
  db = await connectPostgres();
}, 120_000);

afterAll(async () => {
  if (createdListingIds.length > 0) {
    await db.delete(listings).where(inArray(listings.id, createdListingIds));
  }
  await deleteTestStores(db, createdStoreIds);
  if (createdProductIds.length > 0) {
    await deleteTestCanonicalRows(db, { productIds: createdProductIds });
  }
  await closePostgres();
});

async function makeStore(isDemo: boolean): Promise<string> {
  const store = await insertStore({
    oxyAccountId: `oxy-user-demo-${RUN}`,
    handle: `demo-inventory-${RUN}-${uuidv7().slice(-8)}`,
    name: `Demo Inventory ${isDemo ? 'Demo' : 'Real'}`,
    description: '',
    brandColor: '#204060',
    defaultCurrency: 'FAIR',
  });
  createdStoreIds.push(store.id);
  if (isDemo) await db.update(stores).set({ isDemo }).where(eq(stores.id, store.id));
  return store.id;
}

async function makeListing(input: {
  storeId: string;
  isDemo: boolean;
  categorySlug?: string;
}): Promise<string> {
  const values: NewListing = {
    ownerType: 'store',
    oxyUserId: null,
    storeId: input.storeId,
    productTypeDefinitionId: null,
    title: 'Demo inventory fixture',
    description: '',
    condition: 'new',
    conditionAssertion: 'seller_declared',
    conditionSourceLabel: null,
    conditionAcknowledgedAt: null,
    status: 'active',
    categoryId: null,
    categorySlugs: [input.categorySlug ?? CATEGORY_SLUG],
    tags: [],
    priceRangeMinAmount: 1000,
    priceRangeMinCurrency: 'FAIR',
    priceRangeMaxAmount: 1000,
    priceRangeMaxCurrency: 'FAIR',
    hasInventory: true,
    variantCount: 1,
    vendor: null,
    productType: null,
    handle: null,
    seoTitle: null,
    seoDescription: null,
    sourceConnectionId: null,
    sourceProvider: null,
    sourceExternalId: null,
    sourceExternalUpdatedAt: null,
    overriddenFields: [],
    rating: 0,
    reviewCount: 0,
    favoriteCount: 0,
    publishedAt: new Date(),
    isDemo: input.isDemo,
  };
  const listing = await insertListing(values, [], []);
  createdListingIds.push(listing.id);
  return listing.id;
}

describe('listing demo state', () => {
  it('is false for a real listing in a real store', async () => {
    const storeId = await makeStore(false);
    const listingId = await makeListing({ storeId, isDemo: false });
    expect(await findListingIsDemo(db, listingId)).toBe(false);
  });

  it('is true for a flagged listing in a real store', async () => {
    const storeId = await makeStore(false);
    const listingId = await makeListing({ storeId, isDemo: true });
    expect(await findListingIsDemo(db, listingId)).toBe(true);
  });

  it('is true for an UNflagged listing in a flagged store', async () => {
    const storeId = await makeStore(true);
    const listingId = await makeListing({ storeId, isDemo: false });
    expect(await findListingIsDemo(db, listingId)).toBe(true);
  });

  it('is undefined for a listing that does not exist', async () => {
    expect(await findListingIsDemo(db, uuidv7())).toBeUndefined();
  });

  it('names no offer when there are no offers to name', async () => {
    expect((await findDemoOfferIds(db, [])).size).toBe(0);
    expect((await findDemoOfferIds(db, [uuidv7()])).size).toBe(0);
  });
});

describe('category counts', () => {
  it('count only real listings — flagged listings and flagged stores do not make a shelf', async () => {
    const realStore = await makeStore(false);
    const demoStore = await makeStore(true);
    const categorySlug = `${CATEGORY_SLUG}-counts`;
    await makeListing({ storeId: realStore, isDemo: false, categorySlug });
    await makeListing({ storeId: realStore, isDemo: false, categorySlug });
    await makeListing({ storeId: realStore, isDemo: true, categorySlug });
    await makeListing({ storeId: demoStore, isDemo: false, categorySlug });
    await makeListing({ storeId: demoStore, isDemo: true, categorySlug });

    const counts = await countActiveListingsInCategories(db, [categorySlug]);
    expect(counts.get(categorySlug)).toBe(2);
  });
});

describe('canonical products', () => {
  it('carry the flag into the product SEO read and the sitemap candidate row', async () => {
    const id = uuidv7();
    const suffix = `${RUN}-${id.slice(-8)}`;
    await db.insert(canonicalProducts).values({
      id,
      slug: `demo-product-${suffix}`,
      name: `Demo Product ${suffix}`,
      normalizedName: `demo product ${suffix}`,
      isDemo: true,
    });
    createdProductIds.push(id);

    expect((await findProductSeoFacts(db, id))?.isDemo).toBe(true);

    // The sitemap page scans the whole table, so look for this run's row only.
    const [row] = await db
      .select({ isDemo: canonicalProducts.isDemo })
      .from(canonicalProducts)
      .where(eq(canonicalProducts.id, id));
    expect(row?.isDemo).toBe(true);

    let found = false;
    for (let offset = 0; !found; offset += 500) {
      const page = await listCanonicalProductSitemapPage(db, offset, 500);
      if (page.length === 0) break;
      const candidate = page.find((entry) => entry.id === id);
      if (candidate !== undefined) {
        expect(candidate.isDemo).toBe(true);
        found = true;
      }
    }
    expect(found).toBe(true);
  });
});

describe('the backfill in the migration', () => {
  /**
   * Runs the migration's own UPDATE statements (the ALTERs are already applied
   * by the harness) inside a transaction that is rolled back, so the shared
   * database is left as found. Scoped to this run's rows by checking only them.
   */
  it('flags the oxy-preview catalogue and the Acme test storefront, and nothing else', async () => {
    const dir = join(process.cwd(), 'drizzle');
    const file = readdirSync(dir).find((name) => name.endsWith('_seo_demo_inventory_flag.sql'));
    expect(file).toBeDefined();
    const updates = readFileSync(join(dir, file as string), 'utf8')
      .split('--> statement-breakpoint')
      .map((chunk) =>
        chunk
          .split('\n')
          .filter((line) => !line.startsWith('--'))
          .join('\n')
          .trim(),
      )
      .filter((statement) => statement.toUpperCase().startsWith('UPDATE'));
    expect(updates).toHaveLength(2);

    const acmeStoreId = await makeStore(false);
    await db.update(stores).set({ name: 'Acme Supply Co.' }).where(eq(stores.id, acmeStoreId));
    const realStoreId = await makeStore(false);
    const previewListing = await makeListing({ storeId: realStoreId, isDemo: false });
    await db
      .update(listings)
      .set({ tags: ['oxy-preview', 'home'] })
      .where(eq(listings.id, previewListing));
    const realListing = await makeListing({ storeId: realStoreId, isDemo: false });

    class Rollback extends Error {}
    let result: { acme: boolean; preview: boolean; real: boolean; realStore: boolean } | undefined;
    await db
      .transaction(async (tx) => {
        for (const statement of updates) await tx.execute(sql.raw(statement));
        const [acme] = await tx.select().from(stores).where(eq(stores.id, acmeStoreId));
        const [realStore] = await tx.select().from(stores).where(eq(stores.id, realStoreId));
        const [preview] = await tx.select().from(listings).where(eq(listings.id, previewListing));
        const [real] = await tx.select().from(listings).where(eq(listings.id, realListing));
        result = {
          acme: acme?.isDemo === true,
          realStore: realStore?.isDemo === true,
          preview: preview?.isDemo === true,
          real: real?.isDemo === true,
        };
        throw new Rollback();
      })
      .catch((error: unknown) => {
        if (!(error instanceof Rollback)) throw error;
      });

    expect(result).toEqual({ acme: true, realStore: false, preview: true, real: false });
  });
});
