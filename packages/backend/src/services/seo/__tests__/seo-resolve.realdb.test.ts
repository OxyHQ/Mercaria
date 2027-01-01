/**
 * `resolveSeoUrl` over a REAL PostgreSQL database (SEO M1/M2).
 *
 * The unit tests hold the policy and the renderers in isolation; this holds the
 * wiring no mock can: that a real listing and a real store come out of the
 * resolver as an indexable page WITH a server-rendered body, that the same
 * entities flagged demo come out `noindex` with no structured data, and that an
 * address naming nothing is a 404 rather than a soft one.
 *
 * Ids carry a per-run suffix — the database is shared across parallel files.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { uuidv7 } from '@oxy.so/db';
import { closePostgres, connectPostgres, type Database } from '../../../db/postgres.js';
import { listings } from '../../../db/schema/catalog.js';
import { stores } from '../../../db/schema/stores.js';
import { insertListing, type NewListing } from '../../../db/catalog/listingRepository.js';
import { insertStore } from '../../../db/stores/storeRepository.js';
import { deleteTestStores } from '../../../db/__tests__/store-teardown.js';
import { resolveSeoUrl } from '../seo.service.js';

let db: Database;
const RUN = uuidv7().slice(-12);
const listingIds: string[] = [];
const storeIds: string[] = [];

beforeAll(async () => {
  db = await connectPostgres();
}, 120_000);

afterAll(async () => {
  if (listingIds.length > 0) await db.delete(listings).where(inArray(listings.id, listingIds));
  await deleteTestStores(db, storeIds);
  await closePostgres();
});

const DESCRIPTION =
  'A hand-finished ceramic mug, glazed in three colours and dishwasher safe, made in small batches.';

async function makeStore(name: string, isDemo = false): Promise<{ id: string; handle: string }> {
  const handle = `seo-resolve-${RUN}-${uuidv7().slice(-8)}`;
  const store = await insertStore({
    oxyAccountId: `oxy-user-seo-${RUN}`,
    handle,
    name,
    description: '',
    brandColor: '#204060',
    defaultCurrency: 'FAIR',
  });
  storeIds.push(store.id);
  if (isDemo) await db.update(stores).set({ isDemo }).where(eq(stores.id, store.id));
  return { id: store.id, handle };
}

async function makeListing(input: {
  storeId: string;
  title?: string;
  isDemo?: boolean;
  status?: 'active' | 'sold';
}): Promise<string> {
  const values: NewListing = {
    ownerType: 'store',
    oxyUserId: null,
    storeId: input.storeId,
    productTypeDefinitionId: null,
    title: input.title ?? 'Hand-finished ceramic mug',
    description: DESCRIPTION,
    condition: 'new',
    conditionAssertion: 'seller_declared',
    conditionSourceLabel: null,
    conditionAcknowledgedAt: null,
    status: input.status ?? 'active',
    categoryId: null,
    categorySlugs: [],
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
    ...(input.isDemo === true ? { isDemo: true } : {}),
  };
  // One real photo: a listing with none is `noindex` (SEO M6), so the fixture a
  // test calls "real" carries one.
  const listing = await insertListing(
    values,
    [{ fileId: `seo-resolve-photo-${RUN}`, alt: 'The mug', position: 0 }],
    [],
  );
  listingIds.push(listing.id);
  return listing.id;
}

async function documentFor(pathname: string) {
  const resolution = await resolveSeoUrl({ pathname, query: new URLSearchParams() });
  expect(resolution.outcome).toBe('document');
  if (resolution.outcome !== 'document') throw new Error('unreachable');
  return resolution.document;
}

describe('a real listing', () => {
  it('is indexable, carries JSON-LD, and has a server-rendered body', async () => {
    const store = await makeStore(`Real Shop ${RUN}`);
    const id = await makeListing({ storeId: store.id });
    const document = await documentFor(`/products/${id}`);
    expect(document.robots).toMatch(/^index,follow/u);
    expect(document.structuredData.length).toBeGreaterThan(0);
    expect(document.bodyHtml).toContain('<h1>Hand-finished ceramic mug</h1>');
    expect(document.bodyHtml).toContain(DESCRIPTION);
    // The visible price is the JSON-LD price: 12.50 EUR.
    expect(document.bodyHtml).toContain('<td>12.50</td><td>EUR</td>');
    const product = document.structuredData.find((node) => node['@type'] === 'Product');
    const offer = product?.offers as { price: string } | undefined;
    expect(offer?.price).toBe('12.50');
  });
});

describe('demo inventory', () => {
  it('a listing flagged demo is noindex with no structured data, and still has a body', async () => {
    const store = await makeStore(`Real Shop ${RUN}`);
    const id = await makeListing({ storeId: store.id, isDemo: true });
    const document = await documentFor(`/products/${id}`);
    expect(document.robots).toBe('noindex,follow');
    expect(document.structuredData).toEqual([]);
    expect(document.canonicalUrl).toMatch(new RegExp(`/products/${id}$`, 'u'));
    expect(document.bodyHtml).toContain('<h1>');
  });

  it('an unflagged listing in a flagged store is noindex too', async () => {
    const store = await makeStore(`Acme ${RUN}`, true);
    const id = await makeListing({ storeId: store.id });
    expect((await documentFor(`/products/${id}`)).robots).toBe('noindex,follow');
  });
});

describe('a shop page is judged by its real stock', () => {
  it('is indexable with two real listings', async () => {
    const store = await makeStore(`Stocked Shop ${RUN}`);
    await makeListing({ storeId: store.id });
    await makeListing({ storeId: store.id, title: 'A second mug' });
    const document = await documentFor(`/stores/${store.handle}`);
    expect(document.robots).toMatch(/^index,follow/u);
    expect(document.description).toContain('2 items for sale');
    expect(document.bodyHtml).toContain(`<h1>Stocked Shop ${RUN}</h1>`);
  });

  it('is noindex with no stock, however dressed', async () => {
    const store = await makeStore(`Empty Shop ${RUN}`);
    expect((await documentFor(`/stores/${store.handle}`)).robots).toBe('noindex,follow');
  });

  it('is noindex when its only stock is flagged demo', async () => {
    const store = await makeStore(`Preview Shop ${RUN}`);
    await makeListing({ storeId: store.id, isDemo: true });
    await makeListing({ storeId: store.id, isDemo: true });
    expect((await documentFor(`/stores/${store.handle}`)).robots).toBe('noindex,follow');
  });

  it('is noindex when the store itself is flagged', async () => {
    const store = await makeStore(`Acme Supply ${RUN}`, true);
    await makeListing({ storeId: store.id });
    await makeListing({ storeId: store.id });
    expect((await documentFor(`/stores/${store.handle}`)).robots).toBe('noindex,follow');
  });
});

describe('an address that names nothing', () => {
  it.each([
    `/products/${uuidv7()}`,
    `/stores/does-not-exist-${RUN}`,
    `/p/this-product-does-not-exist-${RUN}`,
    `/brands/does-not-exist-${RUN}`,
    `/categories/does-not-exist-${RUN}`,
    `/merchants/does-not-exist-${RUN}`,
  ])('%s is a 404, not a soft one', async (pathname) => {
    const resolution = await resolveSeoUrl({ pathname, query: new URLSearchParams() });
    expect(resolution.outcome).toBe('not_found');
  });
});
