/**
 * The hub pages over a REAL PostgreSQL database (SEO M4): what a category, a
 * brand, a shop and the directories list and how they are judged, the one-URL-
 * per-business rule, and the lifecycle answers for a closed or suspended shop.
 *
 * Each fixture carries a per-run suffix — the database is shared across files —
 * and assertions are about THIS run's rows (presence, absence, and the verdict).
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { uuidv7 } from '@oxy.so/db';
import { closePostgres, connectPostgres, type Database } from '../../../db/postgres.js';
import { canonicalProducts, canonicalVariants } from '../../../db/schema/canonicalCatalog.js';
import { categories, listings } from '../../../db/schema/catalog.js';
import { merchants, nativeStoreLinks, storefronts } from '../../../db/schema/merchants.js';
import { offers } from '../../../db/schema/offers.js';
import { brands } from '../../../db/schema/organizations.js';
import { catalogSources, sourceRecords } from '../../../db/schema/provenance.js';
import { stores } from '../../../db/schema/stores.js';
import { insertOffer } from '../../../db/offers/offerRepository.js';
import { insertListing, type NewListing } from '../../../db/catalog/listingRepository.js';
import { insertStore } from '../../../db/stores/storeRepository.js';
import { deleteTestCanonicalRows } from '../../../db/__tests__/canonical-teardown.js';
import { deleteTestStores } from '../../../db/__tests__/store-teardown.js';
import { seoReadCache } from '../../../lib/swr-cache.js';
import { resolveSeoUrl } from '../seo.service.js';
import { readSitemapPage } from '../sitemap.service.js';

let db: Database;
const RUN = uuidv7().slice(-12);

const productIds: string[] = [];
const variantIds: string[] = [];
const merchantIds: string[] = [];
const storefrontIds: string[] = [];
const sourceIds: string[] = [];
const storeIds: string[] = [];
const listingIds: string[] = [];
const brandIds: string[] = [];
const categoryIds: string[] = [];

function digest(): string {
  return uuidv7().replace(/-/gu, '').padEnd(64, '0').slice(0, 64);
}

beforeAll(async () => {
  db = await connectPostgres();
}, 120_000);

afterAll(async () => {
  const none = (ids: readonly string[]) => (ids.length === 0 ? ['__none__'] : [...ids]);
  await db.delete(nativeStoreLinks).where(inArray(nativeStoreLinks.merchantId, none(merchantIds)));
  await db.delete(offers).where(inArray(offers.canonicalVariantId, none(variantIds)));
  await db.delete(listings).where(inArray(listings.id, none(listingIds)));
  await deleteTestStores(db, storeIds);
  await db.delete(sourceRecords).where(inArray(sourceRecords.sourceId, none(sourceIds)));
  await db.delete(catalogSources).where(inArray(catalogSources.id, none(sourceIds)));
  await db.delete(storefronts).where(inArray(storefronts.id, none(storefrontIds)));
  await deleteTestCanonicalRows(db, { variantIds, productIds });
  await db.delete(merchants).where(inArray(merchants.id, none(merchantIds)));
  await db.delete(brands).where(inArray(brands.id, none(brandIds)));
  await db.delete(categories).where(inArray(categories.id, none(categoryIds)));
  await closePostgres();
}, 60_000);

async function mintCategory(label: string, parentId?: string) {
  const slug = `hub-${label}-${RUN}`;
  const [row] = await db
    .insert(categories)
    .values({
      key: slug,
      name: `Hub ${label} ${RUN}`,
      slug,
      ...(parentId === undefined ? {} : { parentId, ancestorIds: [parentId] }),
    })
    .returning({ id: categories.id });
  if (!row) throw new Error('category not written');
  categoryIds.push(row.id);
  return { id: row.id, slug };
}

async function mintBrand(label: string) {
  const slug = `hub-brand-${label}-${RUN}`;
  const [row] = await db
    .insert(brands)
    .values({ slug, name: `Hub Brand ${label} ${RUN}`, normalizedName: slug })
    .returning({ id: brands.id });
  if (!row) throw new Error('brand not written');
  brandIds.push(row.id);
  return { id: row.id, slug };
}

async function mintSeller(label: string) {
  const [merchant] = await db
    .insert(merchants)
    .values({ name: `Hub Seller ${label} ${RUN}`, slug: `hub-seller-${label}-${RUN}` })
    .returning({ id: merchants.id });
  if (!merchant) throw new Error('merchant not written');
  merchantIds.push(merchant.id);
  const [storefront] = await db
    .insert(storefronts)
    .values({
      merchantId: merchant.id,
      name: `Channel ${label} ${RUN}`,
      slug: `hub-channel-${label}-${RUN}`,
      channelKind: 'web',
      domain: `hub-${label}-${RUN}.example.test`.toLowerCase(),
    })
    .returning({ id: storefronts.id });
  if (!storefront) throw new Error('storefront not written');
  storefrontIds.push(storefront.id);
  const [source] = await db
    .insert(catalogSources)
    .values({
      name: `Hub Source ${label} ${RUN}`,
      kind: 'feed',
      mayDisplay: true,
      mayStore: true,
      attributionRequired: false,
    })
    .returning({ id: catalogSources.id });
  if (!source) throw new Error('source not written');
  sourceIds.push(source.id);
  const [record] = await db
    .insert(sourceRecords)
    .values({
      sourceId: source.id,
      externalType: 'offer',
      externalId: `hub-${label}-${RUN}`,
      contentHash: digest(),
      observedAt: new Date(),
      payload: { price: 1 },
    })
    .returning({ id: sourceRecords.id });
  if (!record) throw new Error('record not written');
  return {
    merchantId: merchant.id,
    storefrontId: storefront.id,
    slug: `hub-seller-${label}-${RUN}`,
    recordId: record.id,
  };
}

/** A canonical product with ONE active offer from `seller`. */
async function mintProductWithOffer(input: {
  label: string;
  seller: Awaited<ReturnType<typeof mintSeller>>;
  brandId?: string;
  categoryId?: string;
  isDemo?: boolean;
}) {
  const slug = `hub-product-${input.label}-${RUN}`;
  const [product] = await db
    .insert(canonicalProducts)
    .values({
      name: `Hub Product ${input.label} ${RUN}`,
      normalizedName: `hub product ${input.label} ${RUN}`,
      slug,
      ...(input.brandId === undefined ? {} : { brandId: input.brandId }),
      ...(input.categoryId === undefined ? {} : { categoryId: input.categoryId }),
      ...(input.isDemo === true ? { isDemo: true } : {}),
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
  const now = new Date();
  await insertOffer(db, {
    kind: 'external',
    status: 'active',
    canonicalVariantId: variant.id,
    merchantId: input.seller.merchantId,
    storefrontId: input.seller.storefrontId,
    sourceRecordId: input.seller.recordId,
    provider: `hub-${input.label}-${RUN}`.toLowerCase().slice(0, 64),
    externalOfferId: `hub-ext-${input.label}-${RUN}`,
    destinationUrl: `https://hub-${input.label}-${RUN}.example.test/item`.toLowerCase(),
    priceAmount: 9_900,
    priceCurrency: 'EUR',
    availability: 'in_stock',
    condition: 'new',
    conditionMappingState: 'declared',
    customerEligibility: 'anyone',
    country: 'ES',
    observedAt: now,
    firstSeenAt: now,
    lastSeenAt: now,
    lastConfirmedAt: now,
    staleAt: new Date(now.getTime() + 3_600_000),
  });
  return { slug, productId: product.id, variantId: variant.id };
}

async function mintStore(label: string, status: 'active' | 'suspended' | 'closed' = 'active') {
  const handle = `hub-shop-${label}-${RUN}`;
  const store = await insertStore({
    oxyAccountId: `oxy-user-hub-${RUN}`,
    handle,
    name: `Hub Shop ${label} ${RUN}`,
    description: '',
    brandColor: '#204060',
    defaultCurrency: 'FAIR',
  });
  storeIds.push(store.id);
  if (status !== 'active') {
    await db.update(stores).set({ status }).where(eq(stores.id, store.id));
  }
  return { id: store.id, handle };
}

async function mintListing(storeId: string, title: string, categorySlug?: string) {
  const values: NewListing = {
    ownerType: 'store',
    oxyUserId: null,
    storeId,
    productTypeDefinitionId: null,
    title,
    description:
      'A hand-finished ceramic mug, glazed in three colours and dishwasher safe, made in small batches.',
    condition: 'new',
    conditionAssertion: 'seller_declared',
    conditionSourceLabel: null,
    conditionAcknowledgedAt: null,
    status: 'active',
    categoryId: null,
    categorySlugs: categorySlug === undefined ? [] : [categorySlug],
    tags: [],
    priceRangeMinAmount: 1_250,
    priceRangeMinCurrency: 'EUR',
    priceRangeMaxAmount: 1_250,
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
  const listing = await insertListing(values, [], []);
  listingIds.push(listing.id);
  return listing.id;
}

async function documentFor(pathname: string) {
  const resolution = await resolveSeoUrl({ pathname, query: new URLSearchParams() });
  expect(resolution.outcome).toBe('document');
  if (resolution.outcome !== 'document') throw new Error('unreachable');
  return resolution.document;
}

describe('a category hub', () => {
  it('lists its subcategories and real products, and is indexable from three entries', async () => {
    const parent = await mintCategory('parent');
    const child = await mintCategory('child', parent.id);
    const seller = await mintSeller('cat');
    const products = [];
    for (const label of ['c1', 'c2', 'c3']) {
      products.push(await mintProductWithOffer({ label, seller, categoryId: child.id }));
    }
    const demo = await mintProductWithOffer({
      label: 'cdemo',
      seller,
      categoryId: child.id,
      isDemo: true,
    });

    const document = await documentFor(`/categories/${parent.slug}`);
    // Descendants' products count toward the parent's shelf.
    for (const product of products) {
      expect(document.bodyHtml).toContain(`<a href="/p/${product.slug}">`);
    }
    expect(document.bodyHtml).not.toContain(`/p/${demo.slug}`);
    expect(document.bodyHtml).toContain(`<a href="/categories/${child.slug}">`);
    expect(document.robots).toMatch(/^index,follow/u);

    // JSON-LD: a CollectionPage whose ItemList carries URLs only.
    const collection = document.structuredData.find((node) => node['@type'] === 'CollectionPage');
    const list = collection?.mainEntity as { itemListElement: { url: string }[] } | undefined;
    expect(list?.itemListElement.map((item) => item.url)).toContain(
      `https://mercaria.co/p/${products[0]?.slug}`,
    );
    expect(JSON.stringify(collection)).not.toContain('"price"');
  });

  it('does not count links to empty subcategories: a hub of empty shelves stays noindex', async () => {
    const parent = await mintCategory('empty-group');
    const children = [];
    for (const label of ['e1', 'e2', 'e3']) children.push(await mintCategory(label, parent.id));

    const document = await documentFor(`/categories/${parent.slug}`);
    expect(document.robots).toBe('noindex,follow');
    // The empty shelves are not advertised either.
    for (const child of children)
      expect(document.bodyHtml).not.toContain(`/categories/${child.slug}`);
    expect(document.description).toBe(`Browse Hub empty-group ${RUN} on Mercaria.`);
  });

  it('lists and names only the subcategories that hold real products, and is a sitemap URL', async () => {
    const parent = await mintCategory('stocked');
    const stocked = await mintCategory('s1', parent.id);
    const empty = await mintCategory('s2', parent.id);
    const seller = await mintSeller('stocked');
    for (const label of ['sp1', 'sp2', 'sp3']) {
      await mintProductWithOffer({ label, seller, categoryId: stocked.id });
    }

    const document = await documentFor(`/categories/${parent.slug}`);
    expect(document.robots).toMatch(/^index,follow/u);
    expect(document.bodyHtml).toContain(`<a href="/categories/${stocked.slug}">`);
    expect(document.bodyHtml).not.toContain(`/categories/${empty.slug}`);
    expect(document.description).toContain(`Hub s1 ${RUN}`);
    expect(document.description).not.toContain(`Hub s2 ${RUN}`);

    seoReadCache.clear();
    const urls = ((await readSitemapPage('categories', 1, 'https://mercaria.co')) ?? []).map(
      (entry) => entry.loc,
    );
    expect(urls).toContain(`https://mercaria.co/categories/${parent.slug}`);
    expect(urls).toContain(`https://mercaria.co/categories/${stocked.slug}`);
    expect(urls).not.toContain(`https://mercaria.co/categories/${empty.slug}`);
  });

  it('is noindex with fewer than three entries', async () => {
    const category = await mintCategory('thin');
    const seller = await mintSeller('thin');
    await mintProductWithOffer({ label: 't1', seller, categoryId: category.id });
    await mintProductWithOffer({ label: 't2', seller, categoryId: category.id });
    expect((await documentFor(`/categories/${category.slug}`)).robots).toBe('noindex,follow');
  });
});

describe('a product filed under no category', () => {
  it('still links onward: its brand, the same brand’s other products and the directories', async () => {
    const brand = await mintBrand('rel');
    const seller = await mintSeller('rel');
    const subject = await mintProductWithOffer({ label: 'rel-a', seller, brandId: brand.id });
    const sibling = await mintProductWithOffer({ label: 'rel-b', seller, brandId: brand.id });
    const lonely = await mintProductWithOffer({ label: 'rel-lone', seller });

    const document = await documentFor(`/p/${subject.slug}`);
    expect(document.bodyHtml).toContain(`<a href="/brands/${brand.slug}">`);
    expect(document.bodyHtml).toContain(`<a href="/p/${sibling.slug}">`);
    expect(document.bodyHtml).not.toContain(`<a href="/p/${subject.slug}">`);
    // The site's own way in, on every page.
    expect(document.bodyHtml).toContain('<a href="/explore">');
    expect(document.bodyHtml).toContain('<a href="/brands">');
    expect(document.bodyHtml).toContain('<a href="/stores">');

    // No category and no brand means no honest neighbours: no invented list.
    const alone = await documentFor(`/p/${lonely.slug}`);
    expect(alone.bodyHtml).not.toContain(`/p/${sibling.slug}`);
    expect(alone.bodyHtml).toContain('<a href="/explore">');
  });
});

describe('a brand hub and the brand directory', () => {
  it('lists its products, and the directory lists it only from three', async () => {
    const big = await mintBrand('big');
    const small = await mintBrand('small');
    const seller = await mintSeller('brand');
    const products = [];
    for (const label of ['b1', 'b2', 'b3']) {
      products.push(await mintProductWithOffer({ label, seller, brandId: big.id }));
    }
    await mintProductWithOffer({ label: 's1', seller, brandId: small.id });

    const document = await documentFor(`/brands/${big.slug}`);
    expect(document.bodyHtml).toContain(`<a href="/p/${products[0]?.slug}">`);
    expect(document.robots).toMatch(/^index,follow/u);
    expect((await documentFor(`/brands/${small.slug}`)).robots).toBe('noindex,follow');

    const directory = await documentFor('/brands');
    expect(directory.bodyHtml).toContain(`<a href="/brands/${big.slug}">`);
    expect(directory.bodyHtml).not.toContain(`/brands/${small.slug}`);
  });
});

describe('one URL per business', () => {
  it('a merchant that is a native shop 301s to /stores/:handle, and its offers link there', async () => {
    const seller = await mintSeller('linked');
    const store = await mintStore('linked');
    await db.insert(nativeStoreLinks).values({
      merchantId: seller.merchantId,
      storeId: store.id,
      verificationMethod: 'operator',
      verifiedByOxyUserId: `operator-${RUN}`,
      verifiedAt: new Date(),
    });

    const resolution = await resolveSeoUrl({
      pathname: `/merchants/${seller.slug}`,
      query: new URLSearchParams('utm_source=newsletter'),
    });
    expect(resolution.outcome).toBe('redirect');
    if (resolution.outcome !== 'redirect') return;
    expect(resolution.redirect.status).toBe(301);
    expect(resolution.redirect.location).toBe(`/stores/${store.handle}?utm_source=newsletter`);

    // The product page's seller link goes to the chosen URL, never the duplicate.
    const product = await mintProductWithOffer({ label: 'linked', seller });
    const document = await documentFor(`/p/${product.slug}`);
    expect(document.bodyHtml).toContain(`<a href="/stores/${store.handle}">`);
    expect(document.bodyHtml).not.toContain(`/merchants/${seller.slug}`);
  });

  it('an external merchant with no native shop keeps /merchants/:handle', async () => {
    const seller = await mintSeller('external');
    for (const label of ['e1', 'e2', 'e3']) await mintProductWithOffer({ label, seller });
    const document = await documentFor(`/merchants/${seller.slug}`);
    expect(document.canonicalUrl).toBe(`https://mercaria.co/merchants/${seller.slug}`);
    expect(document.bodyHtml).toContain('<a href="/p/hub-product-e1-');
  });
});

describe('a shop hub, its lifecycle and the directory', () => {
  it('lists its real stock and main categories, and appears in the directory', async () => {
    const category = await mintCategory('shopcat');
    const store = await mintStore('stocked');
    const first = await mintListing(store.id, 'First mug', category.slug);
    await mintListing(store.id, 'Second mug', category.slug);
    await db.update(listings).set({ categoryId: category.id }).where(eq(listings.id, first));

    const document = await documentFor(`/stores/${store.handle}`);
    expect(document.bodyHtml).toContain(`<a href="/products/${first}">First mug</a>`);
    expect(document.bodyHtml).toContain(`<a href="/categories/${category.slug}">`);
    expect(document.structuredData.some((node) => node['@type'] === 'OnlineStore')).toBe(true);
    const onlineStore = document.structuredData.find((node) => node['@type'] === 'OnlineStore');
    expect(String(onlineStore?.['@id'])).toBe(
      `https://mercaria.co/stores/${store.handle}#organization`,
    );

    const directory = await documentFor('/stores');
    expect(directory.bodyHtml).toContain(`<a href="/stores/${store.handle}">`);
  });

  it('a closed shop is 410 and a suspended one is excluded as if it did not exist', async () => {
    const closed = await mintStore('closed', 'closed');
    const suspended = await mintStore('suspended', 'suspended');
    expect(
      (await resolveSeoUrl({ pathname: `/stores/${closed.handle}`, query: new URLSearchParams() }))
        .outcome,
    ).toBe('gone');
    expect(
      (
        await resolveSeoUrl({
          pathname: `/stores/${suspended.handle}`,
          query: new URLSearchParams(),
        })
      ).outcome,
    ).toBe('not_found');
  });
});

describe('the home page', () => {
  it('links every top-level category, the hubs and real products', async () => {
    const category = await mintCategory('homecat');
    const seller = await mintSeller('home');
    const product = await mintProductWithOffer({ label: 'home', seller, categoryId: category.id });
    // The front page links the most recently confirmed products; this run's is
    // the newest, whatever else the shared database holds.
    await db
      .update(canonicalProducts)
      .set({ lastSeenAt: new Date(Date.now() + 60_000) })
      .where(eq(canonicalProducts.id, product.productId));
    const document = await documentFor('/');
    expect(document.robots).toMatch(/^index,follow/u);
    expect(document.title).toBe('Mercaria — compare prices, buy new and secondhand');
    for (const path of ['/explore', '/brands', '/stores', '/price-tracker']) {
      expect(document.bodyHtml).toContain(`<a href="${path}">`);
    }
    expect(document.bodyHtml).toContain(`<a href="/categories/${category.slug}">`);
    expect(document.bodyHtml).toContain(`<a href="/p/${product.slug}">`);
    // Sections only: the page keeps its own H1.
    expect(document.bodyHtml).not.toContain('<h1>');
  });
});
