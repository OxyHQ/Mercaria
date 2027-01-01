/**
 * The two public routes that answered 404 in production, mounted from a bare
 * environment — against a REAL PostgreSQL server and the REAL app.
 *
 *  - `GET /price-history` — its mount was gated on
 *    `PRICE_HISTORY_PUBLIC_READS_ENABLED`, default OFF, never set.
 *  - `GET /out/:token` — its mount was gated on `OUTBOUND_REDIRECT_ENABLED`,
 *    default OFF, and on an `OUTBOUND_TOKEN_SECRET` nobody provisioned; and the
 *    destination had to be on a per-source allow-list nobody wrote, so even a
 *    mounted route refused a crawled Shopify store's link back to itself.
 *
 * The environment is the whole experiment, so it is DELETED, not set: no
 * `PRICE_HISTORY_*`, no `OUTBOUND_*`. What is asserted is what production now
 * does with `DATABASE_URL` and nothing else, including that a token minted by
 * the page is accepted by the route (the derived signing key is the same one on
 * both sides) and that the redirect carries the disclosure headers.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { inArray, sql } from 'drizzle-orm';
import { uuidv7 } from '@oxy.so/db';
import { PRICE_SERIES_MEASURES } from '@mercaria/shared-types';

const RUN = uuidv7().replace(/-/gu, '').slice(-10);
const OPERATOR = `mounts-op-${RUN}`;
const DOMAIN = `store-${RUN}.example.test`;

let db: import('../../db/postgres.js').Database;
let closePostgres: typeof import('../../db/postgres.js').closePostgres;
let schema: typeof import('../../db/schema/index.js');
let base = '';
let server: Server;
let offerId = '';
let productId = '';
let sourceId = '';
let merchantId = '';
let variantId = '';
let productPageOutbound: typeof import('../../services/product-page/outbound.js').resolveProductPageOutbound;
let findOfferById: typeof import('../../db/offers/offerRepository.js').findOfferById;
let withTriggerToggleLock: typeof import('../../db/__tests__/trigger-toggle-lock.js').withTriggerToggleLock;
let deleteTestCanonicalRows: typeof import('../../db/__tests__/canonical-teardown.js').deleteTestCanonicalRows;

function digest(): string {
  return uuidv7().replace(/-/gu, '').padEnd(64, '0').slice(0, 64);
}

beforeAll(async () => {
  // A BARE environment: the levers this file is about are absent, not false.
  delete process.env.PRICE_HISTORY_PUBLIC_READS_ENABLED;
  delete process.env.OUTBOUND_REDIRECT_ENABLED;
  delete process.env.OUTBOUND_TOKEN_SECRET;
  delete process.env.ANALYTICS_INTERNAL_TRAFFIC_TOKEN;

  const postgres = await import('../../db/postgres.js');
  closePostgres = postgres.closePostgres;
  db = await postgres.connectPostgres();
  schema = await import('../../db/schema/index.js');
  ({ resolveProductPageOutbound: productPageOutbound } = await import(
    '../../services/product-page/outbound.js'
  ));
  ({ findOfferById } = await import('../../db/offers/offerRepository.js'));
  ({ withTriggerToggleLock } = await import('../../db/__tests__/trigger-toggle-lock.js'));
  ({ deleteTestCanonicalRows } = await import('../../db/__tests__/canonical-teardown.js'));
  const { recordExternalOffer } = await import('../../services/offers/offer.service.js');
  const { configureIngestionSource, publishIngestionSourcePolicy, changeIngestionSourceStatus } =
    await import('../../services/ingestion/source.service.js');
  const { createApp } = await import('../../app.js');

  const [merchant] = await db
    .insert(schema.merchants)
    .values({ name: `Mounts ${RUN}`, slug: `mounts-${RUN}` })
    .returning({ id: schema.merchants.id });
  if (!merchant) throw new Error('the merchant was not written');
  merchantId = merchant.id;

  // The REAL crawled-store provider, so the store's own domain is admitted with
  // no approval row.
  const resolved = await configureIngestionSource({
    name: `Mounts store ${RUN}`,
    kind: 'feed',
    provider: 'shopify_storefront',
    sourceAccountRef: DOMAIN,
    merchantId,
    fetchCadenceSeconds: 3_600,
    freshnessTtlSeconds: 3_600,
    pageSize: 50,
  });
  sourceId = resolved.source.config.sourceId;
  await publishIngestionSourcePolicy({
    sourceId,
    reviewedByOxyUserId: OPERATOR,
    mayDisplay: true,
    mayStore: true,
    mayCache: true,
    cacheTtlSeconds: 86_400,
    mayDisplayPrice: true,
    // The ruling: no media right. The link back is what is kept.
    mayDisplayMedia: false,
    mayLinkOut: true,
    mayAppendAffiliateParams: false,
    mayIndex: true,
    mayRefreshAutomatically: true,
    extractionMode: 'disallowed',
    attributionRequired: true,
  });
  await changeIngestionSourceStatus({
    sourceId,
    status: 'active',
    actorOxyUserId: OPERATOR,
    reason: 'production defaults mounts suite',
  });

  const [product] = await db
    .insert(schema.canonicalProducts)
    .values({
      name: `Mounts ${RUN}`,
      normalizedName: `mounts ${RUN}`,
      slug: `mounts-${RUN}`,
    })
    .returning({ id: schema.canonicalProducts.id });
  if (!product) throw new Error('the product was not written');
  productId = product.id;
  const [variant] = await db
    .insert(schema.canonicalVariants)
    .values({ productId, signature: digest() })
    .returning({ id: schema.canonicalVariants.id });
  if (!variant) throw new Error('the variant was not written');
  variantId = variant.id;

  const [record] = await db
    .insert(schema.sourceRecords)
    .values({
      sourceId,
      externalType: 'offer',
      externalId: `mounts-${RUN}`,
      contentHash: digest(),
      observedAt: new Date(),
      payload: { price: 1_790 },
    })
    .returning({ id: schema.sourceRecords.id });
  if (!record) throw new Error('the source record was not written');
  const observedAt = new Date();
  offerId = await recordExternalOffer(
    {
      kind: 'affiliate',
      canonicalVariantId: variantId,
      merchantId,
      sourceRecordId: record.id,
      provider: 'shopify_storefront',
      externalOfferId: `mounts-${RUN}`,
      destinationUrl: `https://${DOMAIN}/products/shirt?variant=1`,
      price: { amount: 1_790, currency: 'EUR' },
      availability: 'in_stock',
      observedAt,
      staleAt: new Date(observedAt.getTime() + 3_600_000),
    },
    observedAt,
    db,
  );

  server = await new Promise<Server>((resolve) => {
    const app = createApp();
    const listening = app.listen(0, '127.0.0.1', () => resolve(listening));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}, 120_000);

afterAll(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  await db
    .delete(schema.affiliateOutboundClicks)
    .where(inArray(schema.affiliateOutboundClicks.offerId, [offerId]));
  // The offer write path enqueues a price series for the product (CASCADE from
  // the offer is not involved: the series cites the PRODUCT, RESTRICT).
  await db
    .delete(schema.offerPriceSeries)
    .where(inArray(schema.offerPriceSeries.canonicalProductId, [productId]));
  await db.delete(schema.offers).where(inArray(schema.offers.id, [offerId]));
  await db.delete(schema.sourceRecords).where(inArray(schema.sourceRecords.sourceId, [sourceId]));
  await db
    .delete(schema.catalogSourceConfigs)
    .where(inArray(schema.catalogSourceConfigs.sourceId, [sourceId]));
  await withTriggerToggleLock(db, async (tx) => {
    await tx.execute(
      sql`alter table catalog_source_policies disable trigger catalog_source_policies_immutable`,
    );
    await tx
      .delete(schema.catalogSourcePolicies)
      .where(inArray(schema.catalogSourcePolicies.sourceId, [sourceId]));
    await tx.execute(
      sql`alter table catalog_source_policies enable trigger catalog_source_policies_immutable`,
    );
  });
  await db.delete(schema.catalogSources).where(inArray(schema.catalogSources.id, [sourceId]));
  await deleteTestCanonicalRows(db, { variantIds: [variantId], productIds: [productId] });
  await db.delete(schema.merchants).where(inArray(schema.merchants.id, [merchantId]));
  await closePostgres();
}, 120_000);

describe('GET /price-history is mounted with no environment variable set', () => {
  it('answers 400 for a bad query and 200 for a good one — never the router-less 404', async () => {
    const bad = await fetch(`${base}/price-history`);
    // Mounted: the request reaches `validateQuery` and is refused THERE.
    expect(bad.status).toBe(400);

    const to = new Date();
    const from = new Date(to.getTime() - 30 * 86_400_000);
    const query = new URLSearchParams({
      canonicalProductId: productId,
      currency: 'EUR',
      segment: 'new',
      measure: PRICE_SERIES_MEASURES[0] ?? 'lowest',
      from: from.toISOString(),
      to: to.toISOString(),
    });
    const good = await fetch(`${base}/price-history?${query.toString()}`);
    expect(good.status).toBe(200);
    const body = (await good.json()) as { success?: boolean };
    expect(body.success).toBe(true);
  });
});

describe('GET /out/:token is mounted with no environment variable set', () => {
  it('the product page hands out a path, and the route it names redirects to the store', async () => {
    const row = await findOfferById(db, offerId);
    if (row === undefined) throw new Error('the offer vanished');
    // The page's own view of the offer: an outbound branch, not the
    // `redirect_unavailable` refusal the unmounted route produced.
    const { getOffer } = await import('../../services/offers/offer.service.js');
    const offer = await getOffer(offerId);
    if (offer === undefined) throw new Error('the offer did not project');
    const outbound = productPageOutbound(offer);
    expect(outbound.kind).toBe('outbound');
    if (outbound.kind !== 'outbound') return;
    // Paid-link disclosure travels with the path: `rel="sponsored"` for every
    // client that renders an anchor.
    expect(outbound.rel.split(' ')).toContain('sponsored');
    expect(outbound.destinationHost).toBe(DOMAIN);

    const response = await fetch(`${base}${outbound.redirectPath}`, {
      redirect: 'manual',
      headers: {
        'user-agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
      },
    });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(`https://${DOMAIN}/products/shirt?variant=1`);
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  });

  it('answers the route’s OWN refusal, not the router-less 404, for a token it cannot verify', async () => {
    const response = await fetch(`${base}/out/not-a-token`, { redirect: 'manual' });
    expect(response.status).toBe(404);
    // A JSON body with the fixed sentence can only come from the mounted route;
    // an unmounted path answers Express's generic not-found instead.
    const body = (await response.json()) as { success?: boolean; error?: string };
    expect(body).toEqual({ success: false, error: 'This offer is no longer available.' });
  });
});
