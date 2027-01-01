/**
 * `/search` and `/product-page/:slug` must agree about whether a product has
 * offers — against a REAL PostgreSQL server.
 *
 * ## The production bug
 *
 * About half of the canonical products `/search` marked as having offers
 * (`offerSummary.currentOfferCount > 0`) answered `/product-page/:slug` and
 * `/offer-comparison` with ZERO offers. Two readers, two opinions about the same
 * rows:
 *
 *  - The product page reads offers through `listOffersForComparison`, whose SQL
 *    serves only offers on a SHOPPER-VISIBLE configuration of a shopper-visible
 *    product (#367 line 366), then runs every offer through `#74`'s eligibility
 *    derivation.
 *  - Search's `rankProductOfferIds` joined `canonical_variants` but never looked
 *    at its status, so an offer the matcher attached to a `draft` variant (the
 *    status a matcher attaches to) counted — and search's private "contributes
 *    to the summary" test refused only freshness and two native block reasons,
 *    so an offer a source declared out of stock, withheld from display, or
 *    attached to a suppressed merchant counted too.
 *
 * ## The fix is ONE question asked twice
 *
 * Search applies the same visibility SQL and the same eligibility function. So
 * this file's assertion is not "search says N" and not "the page says M": it is
 * that for every fixture product the two AGREE, and that the products they
 * disagreed about before are the ones under test. Each case carries its own
 * control in the same file (a product that genuinely has an offer) so a fixture
 * that never produced an offer cannot make "both say zero" look like agreement.
 *
 * Every name, slug and provider is suffixed per run: the test database is shared
 * across parallel files.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { uuidv7 } from '@oxy.so/db';

let db: import('../../../db/postgres.js').Database;
let closePostgres: typeof import('../../../db/postgres.js').closePostgres;
let schema: typeof import('../../../db/schema/index.js');
let runCanonicalSearch: typeof import('../canonical-search.service.js').runCanonicalSearch;
let readCanonicalProductPage: typeof import('../../product-page/product-page.service.js').readCanonicalProductPage;
let recordExternalOffer: typeof import('../../offers/offer.service.js').recordExternalOffer;
let configureIngestionSource: typeof import('../../ingestion/source.service.js').configureIngestionSource;
let publishIngestionSourcePolicy: typeof import('../../ingestion/source.service.js').publishIngestionSourcePolicy;
let changeIngestionSourceStatus: typeof import('../../ingestion/source.service.js').changeIngestionSourceStatus;
let deleteTestCanonicalRows: typeof import('../../../db/__tests__/canonical-teardown.js').deleteTestCanonicalRows;
let withTriggerToggleLock: typeof import('../../../db/__tests__/trigger-toggle-lock.js').withTriggerToggleLock;

const RUN = uuidv7().replace(/-/gu, '').slice(-10);
const TERM = `Zqvxagree ${RUN}`;
const OPERATOR = `agreement-op-${RUN}`;

const createdSourceIds: string[] = [];
const createdMerchantIds: string[] = [];
const createdProductIds: string[] = [];
const createdVariantIds: string[] = [];
const createdOfferIds: string[] = [];

function safeIds(ids: readonly string[]): string[] {
  return ids.length === 0 ? ['__none__'] : [...ids];
}

function digest(): string {
  return uuidv7().replace(/-/gu, '').padEnd(64, '0').slice(0, 64);
}

const FULL_RIGHTS = {
  mayDisplay: true,
  mayStore: true,
  mayCache: true,
  cacheTtlSeconds: 86_400,
  mayDisplayPrice: true,
  mayDisplayMedia: true,
  mayLinkOut: true,
  mayAppendAffiliateParams: true,
  mayIndex: true,
  mayRefreshAutomatically: true,
  extractionMode: 'disallowed' as const,
  attributionRequired: true,
};

interface Seller {
  readonly sourceId: string;
  readonly provider: string;
  readonly merchantId: string;
}

async function bringUpSeller(label: string): Promise<Seller> {
  const provider = `agree-${label}-${RUN}`.toLowerCase();
  const [merchant] = await db
    .insert(schema.merchants)
    .values({ name: `Agree ${label} ${RUN}`, slug: `agree-${label}-${RUN}` })
    .returning({ id: schema.merchants.id });
  if (!merchant) throw new Error('the merchant was not written');
  createdMerchantIds.push(merchant.id);
  const resolved = await configureIngestionSource({
    name: `Agreement source ${label} ${RUN}`,
    kind: 'feed',
    provider,
    merchantId: merchant.id,
    fetchCadenceSeconds: 3_600,
    freshnessTtlSeconds: 3_600,
    pageSize: 50,
  });
  const sourceId = resolved.source.config.sourceId;
  createdSourceIds.push(sourceId);
  await publishIngestionSourcePolicy({
    sourceId,
    reviewedByOxyUserId: OPERATOR,
    ...FULL_RIGHTS,
  });
  await changeIngestionSourceStatus({
    sourceId,
    status: 'active',
    actorOxyUserId: OPERATOR,
    reason: 'search / product page agreement suite',
  });
  return { sourceId, provider, merchantId: merchant.id };
}

interface Fixture {
  readonly productId: string;
  readonly slug: string;
  readonly variantId: string;
}

/** One product (named by TERM, so search finds it) with ONE variant. */
async function mintProduct(
  label: string,
  status: { product?: 'active' | 'draft'; variant?: 'active' | 'draft' | 'suppressed' } = {},
): Promise<Fixture> {
  const name = `${TERM} ${label}`;
  const slug = `zqvxagree-${label}-${RUN}`;
  const [product] = await db
    .insert(schema.canonicalProducts)
    .values({
      name,
      normalizedName: name.toLowerCase(),
      slug,
      searchTokens: [],
      status: status.product ?? 'active',
    })
    .returning({ id: schema.canonicalProducts.id });
  if (!product) throw new Error('the canonical product was not written');
  createdProductIds.push(product.id);
  const [variant] = await db
    .insert(schema.canonicalVariants)
    .values({ productId: product.id, signature: digest(), status: status.variant ?? 'active' })
    .returning({ id: schema.canonicalVariants.id });
  if (!variant) throw new Error('the canonical variant was not written');
  createdVariantIds.push(variant.id);
  return { productId: product.id, slug, variantId: variant.id };
}

async function seedOffer(
  seller: Seller,
  fixture: Fixture,
  label: string,
  extra: { availability?: 'in_stock' | 'out_of_stock' | 'unavailable' } = {},
): Promise<string> {
  const externalOfferId = `ext-${label}-${RUN}`;
  const [record] = await db
    .insert(schema.sourceRecords)
    .values({
      sourceId: seller.sourceId,
      externalType: 'offer',
      externalId: externalOfferId,
      contentHash: digest(),
      observedAt: new Date(),
      payload: { price: 1_999 },
    })
    .returning({ id: schema.sourceRecords.id });
  if (!record) throw new Error('the source record was not written');
  const observedAt = new Date();
  const offerId = await recordExternalOffer(
    {
      kind: 'affiliate',
      canonicalVariantId: fixture.variantId,
      merchantId: seller.merchantId,
      sourceRecordId: record.id,
      provider: seller.provider,
      externalOfferId,
      destinationUrl: `https://shop-${label}-${RUN}.example.test/item`,
      price: { amount: 1_999, currency: 'EUR' },
      availability: extra.availability ?? 'in_stock',
      observedAt,
      staleAt: new Date(observedAt.getTime() + 3_600_000),
    },
    observedAt,
    db,
  );
  createdOfferIds.push(offerId);
  return offerId;
}

/** What `/search` claims about a product's offers. */
async function searchCount(productId: string): Promise<number> {
  const outcome = await runCanonicalSearch(
    { term: TERM, kinds: ['product'], filters: {}, limit: 50, now: new Date() },
    db,
  );
  const result = outcome.response.results.find(
    (entry) => entry.kind === 'product' && entry.canonicalProductId === productId,
  );
  if (result === undefined) throw new Error(`search did not return product ${productId}`);
  return result.kind === 'product' ? (result.offerSummary?.currentOfferCount ?? 0) : 0;
}

/** What `/product-page/:slug` (and `/offer-comparison`) serve for it. */
async function pageCount(slug: string): Promise<number> {
  const result = await readCanonicalProductPage({
    handle: slug,
    comparisonCurrency: 'EUR',
    limit: 50,
    offerComparisonPermitted: true,
  });
  if (result === undefined) throw new Error(`the page for ${slug} did not resolve`);
  return result.page.offers.available === true ? result.page.offers.rows.length : 0;
}

beforeAll(async () => {
  const postgres = await import('../../../db/postgres.js');
  closePostgres = postgres.closePostgres;
  db = await postgres.connectPostgres();
  schema = await import('../../../db/schema/index.js');
  ({ runCanonicalSearch } = await import('../canonical-search.service.js'));
  ({ readCanonicalProductPage } = await import('../../product-page/product-page.service.js'));
  ({ recordExternalOffer } = await import('../../offers/offer.service.js'));
  ({ configureIngestionSource, publishIngestionSourcePolicy, changeIngestionSourceStatus } =
    await import('../../ingestion/source.service.js'));
  ({ deleteTestCanonicalRows } = await import('../../../db/__tests__/canonical-teardown.js'));
  ({ withTriggerToggleLock } = await import('../../../db/__tests__/trigger-toggle-lock.js'));
}, 120_000);

afterAll(async () => {
  await db.delete(schema.offers).where(inArray(schema.offers.id, safeIds(createdOfferIds)));
  await db
    .delete(schema.sourceRecords)
    .where(inArray(schema.sourceRecords.sourceId, safeIds(createdSourceIds)));
  await db
    .delete(schema.catalogSourceConfigs)
    .where(inArray(schema.catalogSourceConfigs.sourceId, safeIds(createdSourceIds)));
  await withTriggerToggleLock(db, async (tx) => {
    await tx.execute(
      sql`alter table catalog_source_policies disable trigger catalog_source_policies_immutable`,
    );
    await tx
      .delete(schema.catalogSourcePolicies)
      .where(inArray(schema.catalogSourcePolicies.sourceId, safeIds(createdSourceIds)));
    await tx.execute(
      sql`alter table catalog_source_policies enable trigger catalog_source_policies_immutable`,
    );
  });
  await db
    .delete(schema.catalogSources)
    .where(inArray(schema.catalogSources.id, safeIds(createdSourceIds)));
  await deleteTestCanonicalRows(db, {
    variantIds: createdVariantIds,
    productIds: createdProductIds,
  });
  await db
    .delete(schema.merchants)
    .where(inArray(schema.merchants.id, safeIds(createdMerchantIds)));
  await closePostgres();
}, 120_000);

describe('search and the product page agree about whether a product has offers', () => {
  it('CONTROL: a product with a live offer on an active configuration has one on both', async () => {
    const seller = await bringUpSeller('control');
    const fixture = await mintProduct('control');
    await seedOffer(seller, fixture, 'control');

    expect(await searchCount(fixture.productId)).toBe(1);
    expect(await pageCount(fixture.slug)).toBe(1);
  });

  it('an offer on a DRAFT variant is counted by neither (the matcher attaches to drafts)', async () => {
    const seller = await bringUpSeller('draft');
    const fixture = await mintProduct('draft', { variant: 'draft' });
    const offerId = await seedOffer(seller, fixture, 'draft');

    // The offer is a perfectly healthy active row — that is the whole bug: the
    // row exists, is current and is not retired, and only its configuration's
    // status separates "offered" from "not".
    const [row] = await db
      .select({ status: schema.offers.status })
      .from(schema.offers)
      .where(eq(schema.offers.id, offerId));
    expect(row?.status).toBe('active');

    expect(await pageCount(fixture.slug)).toBe(0);
    expect(await searchCount(fixture.productId)).toBe(0);
  });

  it('an offer on a SUPPRESSED variant is counted by neither', async () => {
    const seller = await bringUpSeller('suppressed-variant');
    const fixture = await mintProduct('suppressed-variant', { variant: 'suppressed' });
    await seedOffer(seller, fixture, 'suppressed-variant');

    expect(await pageCount(fixture.slug)).toBe(0);
    expect(await searchCount(fixture.productId)).toBe(0);
  });

  it('a product whose only ACTIVE variant holds the offer is counted by both, whatever its drafts hold', async () => {
    const seller = await bringUpSeller('mixed');
    const fixture = await mintProduct('mixed');
    await seedOffer(seller, fixture, 'mixed-active');
    // A second, draft configuration of the same product with its own offer.
    const [draft] = await db
      .insert(schema.canonicalVariants)
      .values({ productId: fixture.productId, signature: digest(), status: 'draft' })
      .returning({ id: schema.canonicalVariants.id });
    if (!draft) throw new Error('the draft variant was not written');
    createdVariantIds.push(draft.id);
    const otherSeller = await bringUpSeller('mixed-other');
    await seedOffer(otherSeller, { ...fixture, variantId: draft.id }, 'mixed-draft');

    // ONE: the draft configuration's offer is on neither list.
    expect(await pageCount(fixture.slug)).toBe(1);
    expect(await searchCount(fixture.productId)).toBe(1);
  });

  it('an offer a source DECLARED out of stock is counted by neither', async () => {
    const seller = await bringUpSeller('oos');
    const fixture = await mintProduct('oos');
    await seedOffer(seller, fixture, 'oos', { availability: 'out_of_stock' });

    expect(await pageCount(fixture.slug)).toBe(0);
    expect(await searchCount(fixture.productId)).toBe(0);
  });

  it('an offer of a SUPPRESSED merchant is counted by neither', async () => {
    const seller = await bringUpSeller('suppressed-merchant');
    const fixture = await mintProduct('suppressed-merchant');
    await seedOffer(seller, fixture, 'suppressed-merchant');
    // Control, before the suppression: both see it.
    expect(await pageCount(fixture.slug)).toBe(1);
    expect(await searchCount(fixture.productId)).toBe(1);

    await db
      .update(schema.merchants)
      .set({ status: 'suppressed' })
      .where(and(eq(schema.merchants.id, seller.merchantId)));

    expect(await pageCount(fixture.slug)).toBe(0);
    expect(await searchCount(fixture.productId)).toBe(0);
  });

  it('the count search reports equals the rows the page serves, product by product', async () => {
    const outcome = await runCanonicalSearch(
      { term: TERM, kinds: ['product'], filters: {}, limit: 50, now: new Date() },
      db,
    );
    const products = outcome.response.results.flatMap((result) =>
      result.kind === 'product' ? [result] : [],
    );
    // A floor, not an equality: the database is shared, and "I found fewer" and
    // "there are fewer" look identical.
    expect(products.length).toBeGreaterThanOrEqual(6);
    for (const product of products) {
      const slug = product.slug;
      const served = await pageCount(slug);
      const claimed = product.offerSummary?.currentOfferCount ?? 0;
      expect({ slug, claimed }, slug).toEqual({ slug, claimed: served });
    }
  });
});
