/**
 * The second-hand listing lifecycle, the sitemaps and the second-hand hub over a
 * REAL PostgreSQL database (SEO M5/M6).
 *
 * The cases the spec names: active, sold with a product, sold without one,
 * expired, restricted, relisted — plus the listing and shop sitemaps, which must
 * say what the page's own `<head>` says. Fixtures carry a per-run suffix because
 * the database is shared across files.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { uuidv7 } from '@oxy.so/db';
import { closePostgres, connectPostgres, type Database } from '../../../db/postgres.js';
import { canonicalProducts, canonicalVariants } from '../../../db/schema/canonicalCatalog.js';
import { categories, listings, productVariants } from '../../../db/schema/catalog.js';
import { merchants, nativeStoreLinks } from '../../../db/schema/merchants.js';
import { nativeListingLinks } from '../../../db/schema/offers.js';
import { stores } from '../../../db/schema/stores.js';
import { insertListing, type NewListing } from '../../../db/catalog/listingRepository.js';
import { insertStore } from '../../../db/stores/storeRepository.js';
import { deleteTestCanonicalRows } from '../../../db/__tests__/canonical-teardown.js';
import { deleteTestStores } from '../../../db/__tests__/store-teardown.js';
import { seoReadCache } from '../../../lib/swr-cache.js';
import { readSitemapPage } from '../sitemap.service.js';
import { resolveSeoUrl } from '../seo.service.js';

let db: Database;
const RUN = uuidv7().slice(-12);
const ORIGIN = 'https://mercaria.co';

const listingIds: string[] = [];
const storeIds: string[] = [];
const productIds: string[] = [];
const variantIds: string[] = [];
const merchantIds: string[] = [];
const categoryIds: string[] = [];

const DESCRIPTION =
  'A barely used field recorder with two condenser microphones, a built-in limiter and a full day of battery.';

function digest(): string {
  return uuidv7().replace(/-/gu, '').padEnd(64, '0').slice(0, 64);
}

beforeAll(async () => {
  db = await connectPostgres();
}, 120_000);

afterAll(async () => {
  const none = (ids: readonly string[]) => (ids.length === 0 ? ['__none__'] : [...ids]);
  await db.delete(nativeStoreLinks).where(inArray(nativeStoreLinks.merchantId, none(merchantIds)));
  await db
    .delete(nativeListingLinks)
    .where(inArray(nativeListingLinks.listingId, none(listingIds)));
  await db.delete(productVariants).where(inArray(productVariants.listingId, none(listingIds)));
  await db.delete(listings).where(inArray(listings.id, none(listingIds)));
  await deleteTestStores(db, storeIds);
  await db.delete(categories).where(inArray(categories.id, none(categoryIds)));
  await deleteTestCanonicalRows(db, { variantIds, productIds });
  await db.delete(merchants).where(inArray(merchants.id, none(merchantIds)));
  await closePostgres();
}, 60_000);

async function mintStore(label: string) {
  const handle = `sh-${label}-${RUN}`;
  const store = await insertStore({
    oxyAccountId: `oxy-user-sh-${RUN}`,
    handle,
    name: `Second-hand Shop ${label} ${RUN}`,
    description: '',
    brandColor: '#204060',
    defaultCurrency: 'FAIR',
  });
  storeIds.push(store.id);
  return { id: store.id, handle };
}

async function mintListing(input: {
  storeId: string;
  title?: string;
  condition?: NewListing['condition'];
  status?: NewListing['status'];
  photo?: boolean;
  description?: string;
}): Promise<string> {
  const values: NewListing = {
    ownerType: 'store',
    oxyUserId: null,
    storeId: input.storeId,
    productTypeDefinitionId: null,
    title: input.title ?? `Field recorder ${RUN}`,
    description: input.description ?? DESCRIPTION,
    condition: input.condition ?? 'used_good',
    conditionAssertion: 'seller_declared',
    conditionSourceLabel: null,
    conditionAcknowledgedAt: null,
    status: input.status ?? 'active',
    categoryId: null,
    categorySlugs: [],
    tags: [],
    priceRangeMinAmount: 8_900,
    priceRangeMinCurrency: 'EUR',
    priceRangeMaxAmount: 8_900,
    priceRangeMaxCurrency: 'EUR',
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
  };
  const listing = await insertListing(
    values,
    input.photo === false
      ? []
      : [{ fileId: `sh-photo-${uuidv7()}`, alt: 'The recorder', position: 0 }],
    [],
  );
  listingIds.push(listing.id);
  return listing.id;
}

/** A canonical product and a link from a native listing to one of its variants. */
async function attachToProduct(listingId: string, label: string) {
  const slug = `sh-product-${label}-${RUN}`;
  const [product] = await db
    .insert(canonicalProducts)
    .values({
      name: `SH Product ${label} ${RUN}`,
      normalizedName: `sh product ${label} ${RUN}`,
      slug,
      description: DESCRIPTION,
    })
    .returning({ id: canonicalProducts.id });
  if (!product) throw new Error('product not written');
  productIds.push(product.id);
  const [variant] = await db
    .insert(canonicalVariants)
    .values({ productId: product.id, name: 'Standard', signature: digest() })
    .returning({ id: canonicalVariants.id });
  if (!variant) throw new Error('variant not written');
  variantIds.push(variant.id);
  const [nativeVariant] = await db
    .insert(productVariants)
    .values({ listingId, title: 'Default', position: 0, priceAmount: 8_900, priceCurrency: 'EUR' })
    .returning({ id: productVariants.id });
  if (!nativeVariant) throw new Error('native variant not written');
  await db.insert(nativeListingLinks).values({
    listingId,
    productVariantId: nativeVariant.id,
    canonicalVariantId: variant.id,
    method: 'operator',
    matchRule: 'seo-fixture',
    decidedByOxyUserId: `operator-${RUN}`,
  });
  return { slug, productId: product.id };
}

async function resolve(pathname: string, query = '') {
  return resolveSeoUrl({ pathname, query: new URLSearchParams(query) });
}

async function documentFor(pathname: string) {
  const resolution = await resolve(pathname);
  expect(resolution.outcome).toBe('document');
  if (resolution.outcome !== 'document') throw new Error('unreachable');
  return resolution.document;
}

/** Every URL a sitemap collection lists, by paging it. */
async function sitemapLocs(collection: 'listings' | 'shops' | 'static'): Promise<Set<string>> {
  // A sitemap page is cached in memory; this test just changed the data.
  seoReadCache.clear();
  const locs = new Set<string>();
  for (let page = 1; ; page += 1) {
    const entries = await readSitemapPage(collection, page, ORIGIN);
    if (entries === undefined) break;
    for (const entry of entries) locs.add(entry.loc);
  }
  return locs;
}

describe('an active second-hand listing', () => {
  it('is its OWN page: self-canonical, titled used, a shop seller in JSON-LD', async () => {
    const store = await mintStore('active');
    const id = await mintListing({ storeId: store.id });
    const document = await documentFor(`/products/${id}`);
    expect(document.canonicalUrl).toBe(`${ORIGIN}/products/${id}`);
    expect(document.robots).toMatch(/^index,follow/u);
    expect(document.title).toBe(`Field recorder ${RUN} — used | Mercaria`);
    expect(document.description).toContain('used, 89.00 EUR.');
    const product = document.structuredData.find((node) => node['@type'] === 'Product');
    const offer = product?.offers as Record<string, unknown> | undefined;
    expect(offer?.itemCondition).toBe('https://schema.org/UsedCondition');
    expect(offer?.seller).toEqual({
      '@type': 'Organization',
      name: `Second-hand Shop active ${RUN}`,
    });
    expect(document.bodyHtml).toContain('Listed on ');
  });

  it('stays self-canonical even when it is attached to a product, and links both ways', async () => {
    const store = await mintStore('both');
    const id = await mintListing({ storeId: store.id, title: `Both ways ${RUN}` });
    const product = await attachToProduct(id, 'both');
    const document = await documentFor(`/products/${id}`);
    expect(document.canonicalUrl).toBe(`${ORIGIN}/products/${id}`);
    expect(document.bodyHtml).toContain(`<a href="/p/${product.slug}">Compare every offer for`);
    // …and the product page links to its second-hand listing.
    const productPage = await resolve(`/p/${product.slug}`);
    if (productPage.outcome === 'document') {
      expect(productPage.document.bodyHtml).toContain(`<a href="/products/${id}">`);
    }
  });

  it('a NEW listing attached to a product consolidates into it', async () => {
    const store = await mintStore('new');
    const id = await mintListing({ storeId: store.id, condition: 'new', title: `New ${RUN}` });
    const product = await attachToProduct(id, 'new');
    const document = await documentFor(`/products/${id}`);
    expect(document.canonicalUrl).toBe(`${ORIGIN}/p/${product.slug}`);
  });

  it('is noindex, with no structured data, while it is incomplete', async () => {
    const store = await mintStore('thin');
    const noPhoto = await mintListing({ storeId: store.id, photo: false });
    const shortText = await mintListing({ storeId: store.id, description: 'Works fine.' });
    for (const id of [noPhoto, shortText]) {
      const document = await documentFor(`/products/${id}`);
      expect(document.robots).toBe('noindex,follow');
      expect(document.structuredData).toEqual([]);
    }
  });
});

describe('a listing that is gone', () => {
  it('sold, with no product and no replacement, is 410 — never the home page', async () => {
    const store = await mintStore('sold');
    const id = await mintListing({ storeId: store.id, status: 'sold', title: `Sold alone ${RUN}` });
    expect((await resolve(`/products/${id}`)).outcome).toBe('gone');
  });

  it('sold, attached to an indexable product, is a 301 to the product', async () => {
    const store = await mintStore('soldp');
    const id = await mintListing({ storeId: store.id, title: `Sold with product ${RUN}` });
    const product = await attachToProduct(id, 'soldp');
    await db.update(listings).set({ status: 'sold' }).where(eq(listings.id, id));
    const resolution = await resolve(`/products/${id}`, 'utm_source=newsletter');
    expect(resolution.outcome).toBe('redirect');
    if (resolution.outcome !== 'redirect') return;
    expect(resolution.redirect.status).toBe(301);
    expect(resolution.redirect.reason).toBe('listing_removed');
    expect(resolution.redirect.location).toBe(`/p/${product.slug}?utm_source=newsletter`);
  });

  it('sold, with the same seller’s EXACT replacement, is a 301 to it', async () => {
    const store = await mintStore('repl');
    const title = `Replaceable ${RUN}`;
    const old = await mintListing({ storeId: store.id, status: 'sold', title });
    const replacement = await mintListing({ storeId: store.id, title });
    // A different title by the same seller is NOT a replacement.
    await mintListing({ storeId: store.id, title: `Something else ${RUN}` });
    const resolution = await resolve(`/products/${old}`);
    expect(resolution.outcome).toBe('redirect');
    if (resolution.outcome !== 'redirect') return;
    expect(resolution.redirect.location).toBe(`/products/${replacement}`);
  });

  it('a private seller’s untouched listing is derived-expired, and retired like a sold one', async () => {
    const [row] = await db
      .insert(listings)
      .values({
        ownerType: 'user',
        oxyUserId: `oxy-user-expired-${RUN}`,
        title: `Expired ${RUN}`,
        description: DESCRIPTION,
        condition: 'used_good',
        conditionAssertion: 'seller_declared',
        status: 'active',
      })
      .returning({ id: listings.id });
    if (!row) throw new Error('listing not written');
    listingIds.push(row.id);
    expect((await resolve(`/products/${row.id}`)).outcome).not.toBe('gone');
    await db
      .update(listings)
      .set({ updatedAt: new Date(Date.now() - 200 * 24 * 60 * 60 * 1_000) })
      .where(eq(listings.id, row.id));
    expect((await resolve(`/products/${row.id}`)).outcome).toBe('gone');
  });

  it('draft and restricted listings are 404: never public, never confirmed', async () => {
    const store = await mintStore('hidden');
    const draft = await mintListing({ storeId: store.id, status: 'draft' });
    const restricted = await mintListing({ storeId: store.id, status: 'restricted' });
    expect((await resolve(`/products/${draft}`)).outcome).toBe('not_found');
    expect((await resolve(`/products/${restricted}`)).outcome).toBe('not_found');
  });

  it('relisting the SAME record restores the URL', async () => {
    const store = await mintStore('relist');
    const id = await mintListing({ storeId: store.id, status: 'sold', title: `Relist ${RUN}` });
    expect((await resolve(`/products/${id}`)).outcome).toBe('gone');
    await db.update(listings).set({ status: 'active' }).where(eq(listings.id, id));
    expect((await resolve(`/products/${id}`)).outcome).toBe('document');
  });
});

describe('the listing sitemap says what the page says', () => {
  it('lists a complete second-hand listing and drops sold, thin, demo and consolidated ones', async () => {
    const store = await mintStore('sitemap');
    const good = await mintListing({ storeId: store.id, title: `Sitemap good ${RUN}` });
    const sold = await mintListing({
      storeId: store.id,
      status: 'sold',
      title: `Sitemap sold ${RUN}`,
    });
    const thin = await mintListing({
      storeId: store.id,
      photo: false,
      title: `Sitemap thin ${RUN}`,
    });
    const demo = await mintListing({ storeId: store.id, title: `Sitemap demo ${RUN}` });
    await db.update(listings).set({ isDemo: true }).where(eq(listings.id, demo));
    const consolidated = await mintListing({
      storeId: store.id,
      condition: 'new',
      title: `Sitemap new ${RUN}`,
    });
    await attachToProduct(consolidated, 'sitemapnew');

    const locs = await sitemapLocs('listings');
    expect(locs.has(`${ORIGIN}/products/${good}`)).toBe(true);
    for (const id of [sold, thin, demo, consolidated]) {
      expect(locs.has(`${ORIGIN}/products/${id}`)).toBe(false);
    }
  });
});

describe('the shops sitemap lists one URL per business', () => {
  it('lists a native shop with stock at /stores/:handle, and not a merchant that IS that shop', async () => {
    const store = await mintStore('shopmap');
    await mintListing({ storeId: store.id, title: `Shop map one ${RUN}` });
    await mintListing({ storeId: store.id, title: `Shop map two ${RUN}` });
    const [merchant] = await db
      .insert(merchants)
      .values({ name: `Shop map merchant ${RUN}`, slug: `shop-map-merchant-${RUN}` })
      .returning({ id: merchants.id });
    if (!merchant) throw new Error('merchant not written');
    merchantIds.push(merchant.id);
    await db.insert(nativeStoreLinks).values({
      merchantId: merchant.id,
      storeId: store.id,
      verificationMethod: 'operator',
      verifiedByOxyUserId: `operator-${RUN}`,
      verifiedAt: new Date(),
    });

    const locs = await sitemapLocs('shops');
    expect(locs.has(`${ORIGIN}/stores/${store.handle}`)).toBe(true);
    expect(locs.has(`${ORIGIN}/merchants/shop-map-merchant-${RUN}`)).toBe(false);
  });

  it('a closed or suspended shop is not listed', async () => {
    const closed = await mintStore('shopclosed');
    await mintListing({ storeId: closed.id, title: `Closed one ${RUN}` });
    await mintListing({ storeId: closed.id, title: `Closed two ${RUN}` });
    await db.update(stores).set({ status: 'closed' }).where(eq(stores.id, closed.id));
    expect((await sitemapLocs('shops')).has(`${ORIGIN}/stores/${closed.handle}`)).toBe(false);
  });
});

describe('the static sitemap and the second-hand hub', () => {
  it('lists the home page, and a hub only while its own page is indexable', async () => {
    const locs = await sitemapLocs('static');
    expect(locs.has(`${ORIGIN}/`)).toBe(true);
    for (const path of ['/explore', '/brands', '/stores', '/second-hand', '/price-tracker']) {
      const document = await documentFor(path);
      expect(locs.has(`${ORIGIN}${path}`), path).toBe(document.indexable);
    }
  });

  it('lists the Buyer Terms and the Seller Terms at their canonical URLs, whatever the catalogue holds', async () => {
    const locs = await sitemapLocs('static');
    expect(locs.has(`${ORIGIN}/terms/buyers`)).toBe(true);
    expect(locs.has(`${ORIGIN}/terms/sellers`)).toBe(true);
    // A legal page is listed once, and nothing else under /terms is.
    const terms = [...locs].filter((loc) => loc.startsWith(`${ORIGIN}/terms/`));
    expect(terms.sort()).toEqual([`${ORIGIN}/terms/buyers`, `${ORIGIN}/terms/sellers`]);
  });

  it('a second-hand category page is indexable from five eligible listings', async () => {
    const store = await mintStore('shcat');
    const [category] = await db
      .insert(categories)
      .values({ key: `shcat-${RUN}`, name: `Recorders ${RUN}`, slug: `shcat-${RUN}` })
      .returning({ id: categories.id });
    if (!category) throw new Error('category not written');
    categoryIds.push(category.id);
    for (let index = 0; index < 5; index += 1) {
      const id = await mintListing({ storeId: store.id, title: `Recorder ${index} ${RUN}` });
      await db
        .update(listings)
        .set({ categoryId: category.id, categorySlugs: [`shcat-${RUN}`] })
        .where(eq(listings.id, id));
    }
    const document = await documentFor(`/second-hand/shcat-${RUN}`);
    expect(document.title).toBe(`Second-hand Recorders ${RUN} — Mercaria`);
    expect(document.robots).toMatch(/^index,follow/u);
    expect(document.canonicalUrl).toBe(`${ORIGIN}/second-hand/shcat-${RUN}`);
    expect(document.bodyHtml).toContain('<a href="/products/');
  });
});
