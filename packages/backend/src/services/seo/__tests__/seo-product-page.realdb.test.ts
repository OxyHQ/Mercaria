/**
 * The canonical product page's SEO document over a REAL PostgreSQL database
 * (SEO M3).
 *
 * The pure pieces — copy, history sections, structured data — have unit tests.
 * What only a server proves is the wiring: that a real product with real
 * offers and recorded observations comes out with a comparison title, offers
 * grouped and priced in the seller's own currency, a price-history table built
 * from RECORDED points only, JSON-LD whose prices equal the visible ones, and
 * that a merged product is a 301 and a product nobody sells still renders.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { uuidv7 } from '@oxy.so/db';
import { closePostgres, connectPostgres, type Database } from '../../../db/postgres.js';
import { canonicalProducts, canonicalVariants } from '../../../db/schema/canonicalCatalog.js';
import { merchants, storefronts } from '../../../db/schema/merchants.js';
import { offers } from '../../../db/schema/offers.js';
import { catalogSources, sourceRecords } from '../../../db/schema/provenance.js';
import { insertOffer } from '../../../db/offers/offerRepository.js';
import { recordExternalOffer } from '../../offers/offer.service.js';
import { deleteTestCanonicalRows } from '../../../db/__tests__/canonical-teardown.js';
import { recordOfferPriceObservation } from '../../price-history/record.service.js';
import { findProductSeoFacts } from '../../../db/seo/seoRepository.js';
import { readPriceTracker } from '../price-tracker.js';
import { seoReadCache } from '../../../lib/swr-cache.js';
import { resolveSeoUrl } from '../seo.service.js';

let db: Database;
const RUN = uuidv7().slice(-12);

const productIds: string[] = [];
const variantIds: string[] = [];
const merchantIds: string[] = [];
const storefrontIds: string[] = [];
const sourceIds: string[] = [];

function digest(): string {
  return uuidv7().replace(/-/gu, '').padEnd(64, '0').slice(0, 64);
}

beforeAll(async () => {
  db = await connectPostgres();
}, 120_000);

afterAll(async () => {
  const none = (ids: readonly string[]) => (ids.length === 0 ? ['__none__'] : [...ids]);
  await db.delete(offers).where(inArray(offers.canonicalVariantId, none(variantIds)));
  await db.delete(sourceRecords).where(inArray(sourceRecords.sourceId, none(sourceIds)));
  await db.delete(catalogSources).where(inArray(catalogSources.id, none(sourceIds)));
  await db.delete(storefronts).where(inArray(storefronts.id, none(storefrontIds)));
  await deleteTestCanonicalRows(db, { variantIds, productIds });
  if (merchantIds.length > 0) await db.delete(merchants).where(inArray(merchants.id, merchantIds));
  await closePostgres();
}, 60_000);

async function mintProduct(label: string, description?: string) {
  const slug = `seo-page-${label}-${RUN}`;
  const [product] = await db
    .insert(canonicalProducts)
    .values({
      name: `SEO Page ${label} ${RUN}`,
      normalizedName: `seo page ${label} ${RUN}`,
      slug,
      ...(description === undefined ? {} : { description }),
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
  return { productId: product.id, slug, variantId: variant.id };
}

async function mintSeller(label: string) {
  const [merchant] = await db
    .insert(merchants)
    .values({ name: `Seller ${label} ${RUN}`, slug: `seller-${label}-${RUN}` })
    .returning({ id: merchants.id });
  if (!merchant) throw new Error('merchant not written');
  merchantIds.push(merchant.id);
  const [storefront] = await db
    .insert(storefronts)
    .values({
      merchantId: merchant.id,
      name: `Channel ${label} ${RUN}`,
      slug: `channel-${label}-${RUN}`,
      channelKind: 'web',
      domain: `${label}-${RUN}.example.test`.toLowerCase(),
    })
    .returning({ id: storefronts.id });
  if (!storefront) throw new Error('storefront not written');
  storefrontIds.push(storefront.id);
  const [source] = await db
    .insert(catalogSources)
    .values({
      name: `Source ${label} ${RUN}`,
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
      externalId: `ext-${label}-${RUN}`,
      contentHash: digest(),
      observedAt: new Date(),
      payload: { price: 1 },
    })
    .returning({ id: sourceRecords.id });
  if (!record) throw new Error('record not written');
  return {
    merchantId: merchant.id,
    storefrontId: storefront.id,
    slug: `seller-${label}-${RUN}`,
    sourceId: source.id,
    recordId: record.id,
  };
}

async function mintOffer(input: {
  label: string;
  variantId: string;
  priceMinor: number | null;
  currency?: 'EUR' | 'USD';
  condition?: 'new' | 'used_good';
  /** A quote with no place to buy it (`kind: 'informational'`, no destination). */
  informational?: boolean;
}) {
  const seller = await mintSeller(input.label);
  const now = new Date();
  const row = await insertOffer(db, {
    kind: input.informational === true ? 'informational' : 'external',
    status: 'active',
    canonicalVariantId: input.variantId,
    merchantId: seller.merchantId,
    storefrontId: seller.storefrontId,
    sourceRecordId: seller.recordId,
    provider: `seo-${input.label}-${RUN}`.toLowerCase().slice(0, 64),
    externalOfferId: `ext-${input.label}-${RUN}`,
    ...(input.informational === true
      ? {}
      : { destinationUrl: `https://${input.label}-${RUN}.example.test/item`.toLowerCase() }),
    ...(input.priceMinor === null
      ? {}
      : { priceAmount: input.priceMinor, priceCurrency: input.currency ?? 'EUR' }),
    // A price quote says nothing about stock, so it is recorded `unknown`.
    availability: input.informational === true ? 'unknown' : 'in_stock',
    condition: input.condition ?? 'new',
    conditionMappingState: 'declared',
    customerEligibility: 'anyone',
    country: 'ES',
    observedAt: now,
    firstSeenAt: now,
    lastSeenAt: now,
    lastConfirmedAt: now,
    staleAt: new Date(now.getTime() + 3_600_000),
  });
  return { offer: row, seller };
}

async function productDocument(slug: string) {
  const resolution = await resolveSeoUrl({
    pathname: `/p/${slug}`,
    query: new URLSearchParams(),
  });
  expect(resolution.outcome).toBe('document');
  if (resolution.outcome !== 'document') throw new Error('unreachable');
  return resolution.document;
}

const LONG_DESCRIPTION =
  'A compact field recorder with two condenser microphones, a built-in limiter and a battery that lasts a full day of shooting.';

describe('a product with offers', () => {
  it('leads with a comparison title and snippet, priced in the sellers’ own currency', async () => {
    const product = await mintProduct('offers', LONG_DESCRIPTION);
    await mintOffer({ label: 'a', variantId: product.variantId, priceMinor: 14_900 });
    await mintOffer({ label: 'b', variantId: product.variantId, priceMinor: 12_900 });

    const document = await productDocument(product.slug);
    expect(document.title).toMatch(/: prices and price history \| Mercaria$/u);
    expect(document.description).toBe(
      `Compare 2 current offers for SEO Page offers ${RUN} from 129.00 EUR to 149.00 EUR.`,
    );
    expect(document.robots).toMatch(/^index,follow/u);

    // Offers grouped by condition, each with its seller linked to a hub.
    expect(document.bodyHtml).toContain('<h3>New</h3>');
    expect(document.bodyHtml).toContain(`<a href="/merchants/seller-a-${RUN}">`);
    expect(document.bodyHtml).toContain('<td>129.00</td><td>EUR</td>');

    // Every JSON-LD price equals a visible price.
    const productNode = document.structuredData.find((node) => node['@type'] === 'Product');
    const aggregate = productNode?.offers as {
      '@type': string;
      lowPrice: string;
      highPrice: string;
      offerCount: number;
    };
    expect(aggregate['@type']).toBe('AggregateOffer');
    expect(aggregate.lowPrice).toBe('129.00');
    expect(aggregate.highPrice).toBe('149.00');
    expect(aggregate.offerCount).toBe(2);
    expect(document.bodyHtml).toContain('<td>149.00</td><td>EUR</td>');
  });

  it('never states a bound across two currencies', async () => {
    const product = await mintProduct('mixed', LONG_DESCRIPTION);
    await mintOffer({ label: 'eur', variantId: product.variantId, priceMinor: 10_000 });
    await mintOffer({
      label: 'usd',
      variantId: product.variantId,
      priceMinor: 11_000,
      currency: 'USD',
    });
    const document = await productDocument(product.slug);
    const productNode = document.structuredData.find((node) => node['@type'] === 'Product');
    expect(Array.isArray(productNode?.offers)).toBe(true);
    expect(document.description).toContain('across');
  });

  it('does not put an UNPRICED offer into a price, a title or a bound', async () => {
    const product = await mintProduct('unpriced', LONG_DESCRIPTION);
    await mintOffer({ label: 'nop', variantId: product.variantId, priceMinor: null });
    const document = await productDocument(product.slug);
    expect(document.title).toMatch(/: details and sellers \| Mercaria$/u);
    expect(document.bodyHtml).toContain('Price not published');
    expect(JSON.stringify(document.structuredData)).not.toMatch(/"price":/u);
  });
});

describe('a product whose only offer is a price with no place to buy it', () => {
  it('still shows the price and emits an Offer for it — without inventing a URL or a stock state', async () => {
    const product = await mintProduct('quote', LONG_DESCRIPTION);
    await mintOffer({
      label: 'quote',
      variantId: product.variantId,
      priceMinor: 15,
      informational: true,
    });

    const document = await productDocument(product.slug);
    // Visible: the price, in the seller's own currency, and that it is not sold here.
    expect(document.bodyHtml).toContain('<td>0.15</td><td>EUR</td>');
    expect(document.bodyHtml).toContain('Not sold through Mercaria');
    expect(document.title).toMatch(/: prices and price history \| Mercaria$/u);
    expect(document.description).toContain('for 0.15 EUR');

    // Structured data: the SAME price and currency as an Offer…
    const productNode = document.structuredData.find((node) => node['@type'] === 'Product');
    const offer = productNode?.offers as Record<string, unknown>;
    expect(offer['@type']).toBe('Offer');
    expect(offer.price).toBe('0.15');
    expect(offer.priceCurrency).toBe('EUR');
    // …and nothing the page cannot say: no purchase address, no guessed availability.
    expect(offer.url).toBeUndefined();
    expect(offer.availableAtOrFrom).toBeUndefined();
    expect(offer.availability).toBeUndefined();
  });

  it('describes nothing for an offer that has neither a price nor a destination', async () => {
    const product = await mintProduct('blank', LONG_DESCRIPTION);
    await mintOffer({
      label: 'blank',
      variantId: product.variantId,
      priceMinor: null,
      informational: true,
    });
    const document = await productDocument(product.slug);
    const productNode = document.structuredData.find((node) => node['@type'] === 'Product');
    expect(productNode?.offers).toBeUndefined();
    expect(document.bodyHtml).not.toContain('Not sold through Mercaria');
  });
});

describe('recorded price history', () => {
  it('says so plainly when nothing has been recorded', async () => {
    const product = await mintProduct('nohistory', LONG_DESCRIPTION);
    const document = await productDocument(product.slug);
    expect(document.bodyHtml).toContain('id="price-history"');
    expect(document.bodyHtml).toContain('No price history has been recorded yet.');
    expect(document.bodyHtml).not.toContain('<td>0.00</td>');
  });

  it('shows ONE dated point as one dated point', async () => {
    const product = await mintProduct('onepoint', LONG_DESCRIPTION);
    const { offer } = await mintOffer({
      label: 'one',
      variantId: product.variantId,
      priceMinor: 12_900,
    });
    const observedAt = new Date(Date.now() - 3 * 24 * 60 * 60 * 1_000);
    await recordOfferPriceObservation(db, offer, { observedAt, freshnessLevel: 'current' });

    const document = await productDocument(product.slug);
    const day = observedAt.toISOString().slice(0, 10);
    expect(document.bodyHtml).toContain(`One price has been recorded: 129.00 EUR on ${day}.`);
    expect(document.bodyHtml).toContain(`<td>${day}</td><td>129.00</td><td>EUR</td>`);
    expect(document.description).toContain(`See its recorded price history since ${day}.`);
  });

  it('never interpolates across a gap, and computes its extremes from recorded points', async () => {
    const product = await mintProduct('gap', LONG_DESCRIPTION);
    const { offer } = await mintOffer({
      label: 'gap',
      variantId: product.variantId,
      priceMinor: 12_900,
    });
    const dayMs = 24 * 60 * 60 * 1_000;
    const first = new Date(Date.now() - 20 * dayMs);
    const last = new Date(Date.now() - 2 * dayMs);
    await recordOfferPriceObservation(db, offer, { observedAt: first, freshnessLevel: 'current' });
    await recordOfferPriceObservation(
      db,
      { ...offer, priceAmount: 10_900 },
      { observedAt: last, freshnessLevel: 'current' },
    );

    const document = await productDocument(product.slug);
    const rows =
      document.bodyHtml.match(/<tr><td>\d{4}-\d{2}-\d{2}<\/td><td>[\d.]+<\/td><td>EUR<\/td>/gu) ??
      [];
    // Two recorded days, and NOTHING for the 17 days between them.
    expect(rows).toHaveLength(2);
    expect(document.bodyHtml).toContain('lowest recorded 109.00 EUR');
    expect(document.bodyHtml).toContain('highest recorded 129.00 EUR');
    expect(document.bodyHtml).toMatch(/\(−20\.00 EUR, −15\.5%\)/u);
    expect(document.bodyHtml).toContain('<svg role="img"');
  });
});

describe('a product nobody sells', () => {
  it('still renders an honest page: details, no price, no offers', async () => {
    const product = await mintProduct('nooffers', LONG_DESCRIPTION);
    const document = await productDocument(product.slug);
    expect(document.title).toMatch(/: details and sellers \| Mercaria$/u);
    expect(document.bodyHtml).toContain(`<h1>SEO Page nooffers ${RUN}</h1>`);
    expect(document.bodyHtml).not.toContain('<h2>Offers</h2>');
    expect(JSON.stringify(document.structuredData)).not.toContain('"offers"');
  });
});

describe('canonical variants', () => {
  it('canonicalizes a ?variant= URL to the parent product', async () => {
    const product = await mintProduct('variantcanon', LONG_DESCRIPTION);
    const resolution = await resolveSeoUrl({
      pathname: `/p/${product.slug}`,
      query: new URLSearchParams({ variant: product.variantId }),
    });
    expect(resolution.outcome).toBe('document');
    if (resolution.outcome !== 'document') return;
    expect(resolution.document.canonicalUrl).toBe(`https://mercaria.co/p/${product.slug}`);
  });
});

describe('lifecycle', () => {
  it('a merged product is a 301 to the survivor, in one hop', async () => {
    const winner = await mintProduct('winner', LONG_DESCRIPTION);
    const loser = await mintProduct('loser', LONG_DESCRIPTION);
    await db
      .update(canonicalProducts)
      .set({ status: 'merged', mergedIntoId: winner.productId })
      .where(eq(canonicalProducts.id, loser.productId));
    const resolution = await resolveSeoUrl({
      pathname: `/p/${loser.slug}`,
      query: new URLSearchParams('utm_source=newsletter'),
    });
    expect(resolution.outcome).toBe('redirect');
    if (resolution.outcome !== 'redirect') return;
    expect(resolution.redirect.status).toBe(301);
    expect(resolution.redirect.reason).toBe('merged');
    expect(resolution.redirect.location).toBe(`/p/${winner.slug}?utm_source=newsletter`);
  });

  it('a discontinued product with no offer and no recorded history is 410, not a soft page', async () => {
    const product = await mintProduct('discontinued-empty', LONG_DESCRIPTION);
    await db
      .update(canonicalProducts)
      .set({ status: 'discontinued' })
      .where(eq(canonicalProducts.id, product.productId));
    const resolution = await resolveSeoUrl({
      pathname: `/p/${product.slug}`,
      query: new URLSearchParams(),
    });
    expect(resolution.outcome).toBe('gone');
  });

  it('a discontinued product that still has a current offer keeps an informative page', async () => {
    const product = await mintProduct('discontinued-offer', LONG_DESCRIPTION);
    await mintOffer({ label: 'disc', variantId: product.variantId, priceMinor: 9_900 });
    await db
      .update(canonicalProducts)
      .set({ status: 'discontinued' })
      .where(eq(canonicalProducts.id, product.productId));
    const document = await productDocument(product.slug);
    expect(document.bodyHtml).toContain('<td>99.00</td><td>EUR</td>');
  });
});

describe('an adapter that lists only new goods', () => {
  it('records its offers as declared `new`, not `unknown` beside a label nobody maps', async () => {
    const product = await mintProduct('declared', LONG_DESCRIPTION);
    const seller = await mintSeller('declared');
    const common = {
      kind: 'external' as const,
      canonicalVariantId: product.variantId,
      merchantId: seller.merchantId,
      sourceRecordId: seller.recordId,
      sourceId: seller.sourceId,
      provider: `seo-declared-${RUN}`.toLowerCase().slice(0, 64),
      price: { amount: 149, currency: 'EUR' },
      destinationUrl: `https://declared-${RUN}.example.test/item`.toLowerCase(),
      observedAt: new Date(),
      staleAt: new Date(Date.now() + 3_600_000),
    };
    const declaredId = await recordExternalOffer({
      ...common,
      externalOfferId: `declared-${RUN}`,
      declaredCondition: 'new',
    });
    const labelledId = await recordExternalOffer({
      ...common,
      externalOfferId: `labelled-${RUN}`,
      conditionSourceLabel: 'new',
    });
    const rows = await db
      .select()
      .from(offers)
      .where(inArray(offers.id, [declaredId, labelledId]));
    const declared = rows.find((row) => row.id === declaredId);
    const labelled = rows.find((row) => row.id === labelledId);
    expect(declared?.condition).toBe('new');
    expect(declared?.conditionMappingState).toBe('declared');
    expect(declared?.conditionSourceLabel).toBeNull();
    // A retailer's free text is STILL not turned into a key by an adapter.
    expect(labelled?.condition).toBe('unknown');
  });
});

describe('the price tracker hub', () => {
  const dayMs = 24 * 60 * 60 * 1_000;

  async function observe(
    offer: Awaited<ReturnType<typeof mintOffer>>['offer'],
    priceMinor: number,
    daysAgo: number,
  ) {
    await recordOfferPriceObservation(
      db,
      { ...offer, priceAmount: priceMinor },
      { observedAt: new Date(Date.now() - daysAgo * dayMs), freshnessLevel: 'current' },
    );
  }

  it('lists a real drop — one offer against itself — and the tracked product', async () => {
    const product = await mintProduct('tracked', LONG_DESCRIPTION);
    const { offer } = await mintOffer({
      label: 'tracked',
      variantId: product.variantId,
      priceMinor: 10_900,
    });
    await observe(offer, 12_900, 10);
    await observe(offer, 10_900, 2);

    seoReadCache.clear();
    const read = await readPriceTracker();
    const drop = read.drops.find((entry) => entry.slug === product.slug);
    expect(drop).toMatchObject({
      currency: 'EUR',
      fromAmount: 12_900,
      toAmount: 10_900,
      percent: 15.5,
    });
    expect(read.tracked.some((entry) => entry.slug === product.slug)).toBe(true);

    seoReadCache.clear();
    const resolution = await resolveSeoUrl({
      pathname: '/price-tracker',
      query: new URLSearchParams(),
    });
    expect(resolution.outcome).toBe('document');
    if (resolution.outcome !== 'document') return;
    expect(resolution.document.bodyHtml).toContain(`<a href="/p/${product.slug}">`);
    expect(resolution.document.bodyHtml).toContain('129.00 EUR → 109.00 EUR (−15.5%)');
    expect(resolution.document.robots).toMatch(/^index,follow/u);
  });

  it('does not list a price RISE, or a product flagged demo', async () => {
    const rising = await mintProduct('rising', LONG_DESCRIPTION);
    const risingOffer = await mintOffer({
      label: 'rising',
      variantId: rising.variantId,
      priceMinor: 12_900,
    });
    await observe(risingOffer.offer, 10_900, 10);
    await observe(risingOffer.offer, 12_900, 2);

    const demo = await mintProduct('demo', LONG_DESCRIPTION);
    await db
      .update(canonicalProducts)
      .set({ isDemo: true })
      .where(eq(canonicalProducts.id, demo.productId));
    const demoOffer = await mintOffer({
      label: 'demo',
      variantId: demo.variantId,
      priceMinor: 5_000,
    });
    await observe(demoOffer.offer, 9_000, 10);
    await observe(demoOffer.offer, 5_000, 2);

    seoReadCache.clear();
    const read = await readPriceTracker();
    expect(read.drops.some((entry) => entry.slug === rising.slug)).toBe(false);
    expect(read.drops.some((entry) => entry.slug === demo.slug)).toBe(false);
    expect(read.tracked.some((entry) => entry.slug === demo.slug)).toBe(false);
  });
});

describe('sitemap lastmod (SEO M5)', () => {
  it('moves on a real price change and NOT on an unchanged re-observation', async () => {
    const product = await mintProduct('lastmod', LONG_DESCRIPTION);
    const { offer } = await mintOffer({
      label: 'lastmod',
      variantId: product.variantId,
      priceMinor: 12_900,
    });
    const hour = 60 * 60 * 1_000;
    const t0 = new Date(Date.now() + 2 * hour);
    await recordOfferPriceObservation(db, offer, { observedAt: t0, freshnessLevel: 'current' });
    const first = (await findProductSeoFacts(db, product.productId))?.lastmod;
    expect(first?.getTime()).toBeGreaterThanOrEqual(t0.getTime());

    // The same price seen again an hour later is deduplicated: nothing changed.
    await recordOfferPriceObservation(db, offer, {
      observedAt: new Date(t0.getTime() + hour),
      freshnessLevel: 'current',
    });
    expect((await findProductSeoFacts(db, product.productId))?.lastmod?.getTime()).toBe(
      first?.getTime(),
    );

    // A different price is a change a visitor would notice.
    const t2 = new Date(t0.getTime() + 2 * hour);
    await recordOfferPriceObservation(
      db,
      { ...offer, priceAmount: 10_900 },
      { observedAt: t2, freshnessLevel: 'current' },
    );
    expect((await findProductSeoFacts(db, product.productId))?.lastmod?.getTime()).toBe(
      t2.getTime(),
    );
  });
});
