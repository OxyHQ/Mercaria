/**
 * The legal ruling on scraped Shopify storefronts, end to end through the real
 * pipeline: a store Clarity crawls keeps its NAME, PRICE, AVAILABILITY and the
 * LINK back, and nothing of its photographs or written description.
 *
 * The fixture adapter below plays a REGRESSED provider — one that hands the
 * pipeline the store's photographs and `body_html` text anyway — registered under
 * the real provider id `shopify_storefront`. That is the point: the provider's
 * own mapping is proven not to emit either (`open-data-providers.test.ts`), and
 * this file proves the SECOND wall, the ingestion boundary, holds when the first
 * does not. Then it proves the catalogue copes with what is left:
 *
 *  1. the stored observation carries no `media` and no `description`, so the
 *     media trigger queues nothing and no image is ever copied into Oxy;
 *  2. `reference_products` still MINTS the product — imageless, with no
 *     description — instead of refusing it `reference_no_image`;
 *  3. `reference_promotion` still ACTIVATES it without an image, so it shows up
 *     (with the "no authorized photo" state) rather than waiting forever;
 *  4. the price, availability and link back are intact on the offer;
 *  5. the control: a source that is NOT a scraped storefront, with no image, is
 *     still refused `reference_no_image` — the rule was narrowed, not removed.
 */

import './fixtures/enable-canonical-writes.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { uuidv7 } from '@oxy.so/db';
import type { CatalogBackfillMode, CatalogBackfillStage } from '@mercaria/shared-types';
import { closePostgres, connectPostgres, type Database } from '../../db/postgres.js';
import { withTriggerToggleLock } from '../../db/__tests__/trigger-toggle-lock.js';
import { deleteTestCanonicalRows } from '../../db/__tests__/canonical-teardown.js';
import { openSourceRun } from '../../db/ingestion/catalogSourceRunRepository.js';
import { insertMatchPolicyVersion } from '../../db/matching/matchPolicyRepository.js';
import { catalogBackfillRecords, catalogBackfillRuns } from '../../db/schema/backfill.js';
import {
  canonicalImages,
  canonicalProducts,
  canonicalProductSourceLinks,
  canonicalVariants,
  canonicalVariantSourceLinks,
  productIdentifiers,
} from '../../db/schema/canonicalCatalog.js';
import { canonicalSourceMediaImports } from '../../db/schema/canonicalSourceMedia.js';
import {
  catalogSourceConfigs,
  catalogSourceObjects,
  catalogSourcePolicies,
  catalogSourceRejections,
  catalogSourceRuns,
} from '../../db/schema/ingestion.js';
import { matchDecisions, matchPolicyVersions } from '../../db/schema/matching.js';
import { merchants } from '../../db/schema/merchants.js';
import { offers } from '../../db/schema/offers.js';
import {
  catalogSourceDistributions,
  catalogSourceRunQuarantines,
} from '../../db/schema/offerFreshness.js';
import { offerPriceSnapshots } from '../../db/schema/priceHistory.js';
import { catalogSources, sourceRecords } from '../../db/schema/provenance.js';
import { openCatalogBackfillRun, runCatalogBackfillPage } from '../backfill/backfill.service.js';
import { ALL_COHORT } from '../backfill/cohort.js';
import { createFixtureAdapter } from '../ingestion/adapters/fixture.js';
import type { AdapterRecord } from '../ingestion/adapter.js';
import { runIngestionPage } from '../ingestion/ingest.service.js';
import {
  registerCatalogSourceAdapter,
  unregisterCatalogSourceAdapter,
} from '../ingestion/registry.js';
import {
  changeIngestionSourceStatus,
  configureIngestionSource,
  publishIngestionSourcePolicy,
} from '../ingestion/source.service.js';
import {
  acquireActivePolicySlot,
  type ActivePolicySlot,
} from '../ingestion/__tests__/active-policy-slot.js';

/** The active-policy slot can wait behind a sibling file; see `active-policy-slot.ts`. */
const POLICY_CASE_TIMEOUT_MS = 90_000;

const RUN = uuidv7().slice(-12);
const OPERATOR = `operator-scraped-${RUN}`;

let db: Database;
let policySlot: ActivePolicySlot | undefined;
const createdSourceIds: string[] = [];
const createdMerchantIds: string[] = [];
const createdPolicyIds: string[] = [];
const createdBackfillRunIds: string[] = [];
const registeredProviders: string[] = [];

const FULL_RIGHTS = {
  mayDisplay: true,
  mayStore: true,
  mayCache: true,
  cacheTtlSeconds: 3_600,
  mayDisplayPrice: true,
  mayDisplayMedia: true,
  mayLinkOut: true,
  mayAppendAffiliateParams: false,
  mayIndex: true,
  mayRefreshAutomatically: true,
  extractionMode: 'disallowed' as const,
  attributionRequired: true,
};

const OBSERVED = new Date('2025-05-01T10:00:00.000Z');
const LATER = new Date('2025-05-02T10:00:00.000Z');
const CARD_ID = `shirt-${RUN}`;
const NAME = `Camiseta Basica ${RUN}`;

const SCRAPED_DESCRIPTION = 'Fabricados a mano en Portugal con suave piel de napa vacuna';
const SCRAPED_PHOTO = 'https://cdn.shopify.com/s/files/1/0000/products/shirt.jpg';

/**
 * One variant of one shirt, as a REGRESSED provider would hand it over: the
 * store's photograph and its `body_html` text ride along with the facts.
 */
function shirtRecord(
  size: 'M' | 'L',
  amount: number,
  observedAt: Date,
  content: { readonly withStoreContent: boolean },
): AdapterRecord {
  return {
    externalType: 'offer',
    externalId: `${CARD_ID}:${size.toLowerCase()}`,
    observedAt,
    raw: { id: CARD_ID, size, amount },
    normalized: {
      title: NAME,
      identifiers: [],
      options: [{ name: 'Size', value: size }],
      productGroupKey: CARD_ID,
      media: content.withStoreContent ? [SCRAPED_PHOTO] : [],
      ...(content.withStoreContent ? { description: SCRAPED_DESCRIPTION } : {}),
      merchantHint: 'Camisetas',
      price: { amount, currency: 'EUR' },
      availability: 'in_stock',
      sourceUrl: `https://store-${RUN}.example.test/products/shirt?variant=${size}`,
      facts: [{ key: 'shopify.vendor', value: 'Camisetas' }],
    },
  };
}

let cardSourceId = '';
let cardProvider = '';
let priceMerchantId = '';

async function bringUpSource(input: {
  label: string;
  kind: 'feed' | 'marketplace_api';
  pages: AdapterRecord[][];
  merchantId?: string;
  rights: Partial<typeof FULL_RIGHTS> & { maySeedCatalog?: boolean };
  /** The provider id to register under; the scraped one is the REAL id. */
  provider?: string;
}): Promise<string> {
  const provider = input.provider ?? `anchor_${input.label}_${RUN}`.toLowerCase();
  registerCatalogSourceAdapter(
    createFixtureAdapter({ provider, kind: input.kind, pages: input.pages }),
  );
  registeredProviders.push(provider);
  cardProvider = provider;
  const resolved = await configureIngestionSource({
    name: `Scraped storefront ${input.label} ${RUN}`,
    kind: input.kind,
    provider,
    sourceAccountRef: `store-${input.label}-${RUN}.example.test`,
    ...(input.merchantId === undefined ? {} : { merchantId: input.merchantId }),
    freshnessTtlSeconds: 30 * 24 * 3_600,
    pageSize: 50,
  });
  const sourceId = resolved.source.config.sourceId;
  createdSourceIds.push(sourceId);
  await publishIngestionSourcePolicy({
    sourceId,
    reviewedByOxyUserId: OPERATOR,
    ...FULL_RIGHTS,
    ...input.rights,
  });
  await changeIngestionSourceStatus({
    sourceId,
    status: 'active',
    actorOxyUserId: OPERATOR,
    reason: 'scraped storefront content test',
  });
  return sourceId;
}

/** Drive one full pass, claiming each page the way the dispatcher does. */
async function ingest(sourceId: string, now: Date): Promise<void> {
  const run = await openSourceRun(db, {
    sourceId,
    kind: 'manual',
    refreshMode: 'full_snapshot',
    since: null,
    requestedByOxyUserId: OPERATOR,
    now,
  });
  const leaseOwner = `seed-${RUN}`;
  for (let page = 0; page < 5; page += 1) {
    await db
      .update(catalogSourceRuns)
      .set({
        status: 'running',
        leaseOwner,
        leaseUntil: new Date(Date.now() + 120_000),
        startedAt: sql`coalesce(${catalogSourceRuns.startedAt}, now())`,
      })
      .where(
        and(
          eq(catalogSourceRuns.id, run.id),
          inArray(catalogSourceRuns.status, ['pending', 'running']),
        ),
      );
    const result = await runIngestionPage({ runId: run.id, leaseOwner });
    if (result.outcome !== null || result.skipped !== null) break;
  }
}

/** Open a backfill run and page it to completion. */
async function backfill(stage: CatalogBackfillStage, mode: CatalogBackfillMode): Promise<string> {
  const { run } = await openCatalogBackfillRun({
    stage,
    mode,
    cohort: ALL_COHORT,
    requestedByOxyUserId: OPERATOR,
  });
  createdBackfillRunIds.push(run.id);
  for (let page = 0; page < 200; page += 1) {
    const result = await runCatalogBackfillPage(run.id, { limit: 200 });
    if (result === undefined || result.nextCursor === null) break;
  }
  return run.id;
}

async function objectsOf(sourceId: string) {
  return db
    .select()
    .from(catalogSourceObjects)
    .where(eq(catalogSourceObjects.sourceId, sourceId))
    .orderBy(catalogSourceObjects.externalId);
}

async function recordFor(runId: string, sourceObjectId: string) {
  const [record] = await db
    .select()
    .from(catalogBackfillRecords)
    .where(
      and(
        eq(catalogBackfillRecords.runId, runId),
        eq(catalogBackfillRecords.subjectKey, `source_object:${sourceObjectId}`),
      ),
    );
  return record;
}

/** What the source-media importer leaves once a product's imagery is copied: one shown image. */
async function showAnImage(productId: string): Promise<void> {
  const [link] = await db
    .select({ sourceRecordId: canonicalProductSourceLinks.sourceRecordId })
    .from(canonicalProductSourceLinks)
    .where(eq(canonicalProductSourceLinks.productId, productId))
    .limit(1);
  await db.insert(canonicalImages).values({
    productId,
    fileId: uuidv7(),
    sourceRecordId: link?.sourceRecordId ?? '',
    kind: 'image',
    status: 'active',
    position: 0,
  });
}

async function seededProducts() {
  return db.select().from(canonicalProducts).where(eq(canonicalProducts.name, NAME));
}

beforeAll(async () => {
  db = await connectPostgres();
  policySlot = await acquireActivePolicySlot(db);
  const policy = await insertMatchPolicyVersion(db, {
    versionKey: `scraped-storefront-${RUN}`,
    status: 'active',
    description: 'scraped storefront fixture',
    autoMinConfidence: 0.5,
    reviewMinConfidence: 0.2,
    minCandidateSeparation: 0.01,
    maxCandidates: 25,
    minTitleSimilarity: 0.1,
    weightIdentifier: 6,
    weightBrand: 3,
    weightModel: 2,
    weightAttribute: 4,
    weightTitle: 1,
    weightCategory: 2,
    weightSemantic: 0,
    semanticEnabled: false,
    minBenchmarkPrecision: 0.98,
    minBenchmarkSamples: 20,
    createdByOxyUserId: OPERATOR,
    activatedAt: new Date(),
  });
  createdPolicyIds.push(policy.id);

  const [merchant] = await db
    .insert(merchants)
    .values({ name: `Camisetas ${RUN}`, slug: `camisetas-scraped-${RUN}` })
    .returning({ id: merchants.id });
  if (merchant === undefined) throw new Error('merchant insert returned no row');
  priceMerchantId = merchant.id;
  createdMerchantIds.push(merchant.id);

  // The REAL provider id, so every rule keyed on it applies. Its declared
  // rights mirror `sources.ts`: the price and the link back, and NO media right.
  cardSourceId = await bringUpSource({
    label: 'scraped',
    kind: 'feed',
    provider: 'shopify_storefront',
    pages: [
      [
        shirtRecord('M', 1_790, OBSERVED, { withStoreContent: true }),
        shirtRecord('L', 1_790, OBSERVED, { withStoreContent: true }),
      ],
    ],
    merchantId: priceMerchantId,
    rights: { mayLinkOut: true, mayDisplayMedia: false, maySeedCatalog: true },
  });
  await ingest(cardSourceId, OBSERVED);
}, POLICY_CASE_TIMEOUT_MS);

afterAll(async () => {
  try {
    for (const provider of registeredProviders) unregisterCatalogSourceAdapter(provider);
    const products = await seededProducts();
    const productIds = products.map((product) => product.id);
    const variantIds =
      productIds.length === 0
        ? []
        : (
            await db
              .select({ id: canonicalVariants.id })
              .from(canonicalVariants)
              .where(inArray(canonicalVariants.productId, productIds))
          ).map((row) => row.id);
    const safe = (ids: readonly string[]) =>
      ids.length === 0 ? ['00000000-0000-0000-0000-000000000000'] : [...ids];

    await db
      .delete(catalogBackfillRecords)
      .where(inArray(catalogBackfillRecords.runId, safe(createdBackfillRunIds)));
    await db
      .delete(catalogBackfillRuns)
      .where(inArray(catalogBackfillRuns.id, safe(createdBackfillRunIds)));
    await db
      .delete(catalogSourceObjects)
      .where(inArray(catalogSourceObjects.sourceId, safe(createdSourceIds)));
    const ownOffers = (
      await db
        .select({ id: offers.id })
        .from(offers)
        .where(inArray(offers.merchantId, safe(createdMerchantIds)))
    ).map((row) => row.id);
    await db
      .delete(offerPriceSnapshots)
      .where(inArray(offerPriceSnapshots.offerId, safe(ownOffers)));
    await db.delete(offers).where(inArray(offers.id, safe(ownOffers)));
    await db
      .delete(catalogSourceRejections)
      .where(inArray(catalogSourceRejections.sourceId, safe(createdSourceIds)));
    await db
      .delete(catalogSourceRunQuarantines)
      .where(inArray(catalogSourceRunQuarantines.sourceId, safe(createdSourceIds)));
    await db
      .delete(catalogSourceDistributions)
      .where(inArray(catalogSourceDistributions.sourceId, safe(createdSourceIds)));
    await db
      .delete(catalogSourceRuns)
      .where(inArray(catalogSourceRuns.sourceId, safe(createdSourceIds)));
    await db
      .delete(canonicalVariantSourceLinks)
      .where(inArray(canonicalVariantSourceLinks.variantId, safe(variantIds)));
    await db
      .delete(canonicalProductSourceLinks)
      .where(inArray(canonicalProductSourceLinks.productId, safe(productIds)));
    await db
      .delete(productIdentifiers)
      .where(inArray(productIdentifiers.variantId, safe(variantIds)));
    const ownRecordIds = (
      await db
        .select({ id: sourceRecords.id })
        .from(sourceRecords)
        .where(inArray(sourceRecords.sourceId, safe(createdSourceIds)))
    ).map((row) => row.id);
    await db
      .delete(matchDecisions)
      .where(inArray(matchDecisions.sourceRecordId, safe(ownRecordIds)));
    // The source links queued the observations' imagery; those jobs cite the
    // records (RESTRICT) and go first.
    await db
      .delete(canonicalSourceMediaImports)
      .where(inArray(canonicalSourceMediaImports.canonicalProductId, safe(productIds)));
    // The image `showAnImage` gave a product cites its source record (RESTRICT).
    await db.delete(canonicalImages).where(inArray(canonicalImages.productId, safe(productIds)));
    await db.delete(sourceRecords).where(inArray(sourceRecords.sourceId, safe(createdSourceIds)));
    await db
      .delete(catalogSourceConfigs)
      .where(inArray(catalogSourceConfigs.sourceId, safe(createdSourceIds)));
    await withTriggerToggleLock(db, async (tx) => {
      await tx.execute(
        sql`alter table catalog_source_policies disable trigger catalog_source_policies_immutable`,
      );
      await tx
        .delete(catalogSourcePolicies)
        .where(inArray(catalogSourcePolicies.sourceId, safe(createdSourceIds)));
      await tx.execute(
        sql`alter table catalog_source_policies enable trigger catalog_source_policies_immutable`,
      );
    });
    await db.delete(catalogSources).where(inArray(catalogSources.id, safe(createdSourceIds)));
    await deleteTestCanonicalRows(db, { productIds, variantIds });
    await db.delete(merchants).where(inArray(merchants.id, safe(createdMerchantIds)));
    const stillCited = (
      await db
        .select({ id: matchDecisions.id })
        .from(matchDecisions)
        .where(inArray(matchDecisions.policyVersionId, safe(createdPolicyIds)))
        .limit(1)
    ).length;
    if (stillCited === 0) {
      await withTriggerToggleLock(db, async (tx) => {
        await tx.execute(
          sql`alter table match_policy_versions disable trigger match_policy_versions_immutable`,
        );
        await tx
          .delete(matchPolicyVersions)
          .where(inArray(matchPolicyVersions.id, safe(createdPolicyIds)));
        await tx.execute(
          sql`alter table match_policy_versions enable trigger match_policy_versions_immutable`,
        );
      });
    }
  } finally {
    try {
      await policySlot?.release();
    } finally {
      await closePostgres();
    }
  }
}, POLICY_CASE_TIMEOUT_MS);

describe('a scraped Shopify storefront keeps its facts and none of its photographs or text', () => {
  it('stores an observation with the four facts and no media or description, queuing no image copy', async () => {
    const records = await db
      .select()
      .from(sourceRecords)
      .where(inArray(sourceRecords.sourceId, [cardSourceId]));
    expect(records.length).toBeGreaterThanOrEqual(2);
    for (const record of records) {
      const payload = (record.payload ?? {}) as Record<string, unknown>;
      // Kept: name, price, availability, the link back to the store.
      expect(payload.title).toBe(NAME);
      expect(payload.price).toBe(1_790);
      expect(payload.availability).toBe('in_stock');
      expect(String(payload.url)).toContain(`store-${RUN}.example.test/products/shirt`);
      // Dropped, even though the provider handed them over.
      expect(payload.media).toBeUndefined();
      expect(payload.description).toBeUndefined();
      expect(JSON.stringify(payload)).not.toContain('cdn.shopify.com');
      expect(JSON.stringify(payload)).not.toContain('Fabricados a mano');
    }
    const queued = await db
      .select({ id: canonicalSourceMediaImports.id })
      .from(canonicalSourceMediaImports)
      .where(
        inArray(
          canonicalSourceMediaImports.sourceRecordId,
          records.map((record) => record.id),
        ),
      );
    expect(queued).toEqual([]);
  });

  it('mints the product WITHOUT an image or a description instead of refusing it', async () => {
    const runId = await backfill('reference_products', 'apply');
    const [product] = await seededProducts();
    expect(product).toBeDefined();
    expect(product?.status).toBe('draft');
    expect(product?.description ?? null).toBeNull();
    for (const object of await objectsOf(cardSourceId)) {
      const record = await recordFor(runId, object.id);
      expect(record?.reasonCode).toBe('reference_product_minted');
      expect(record?.canonicalProductId).toBe(product?.id);
    }
    const shown = await db
      .select({ id: canonicalImages.id })
      .from(canonicalImages)
      .where(eq(canonicalImages.productId, product?.id ?? ''));
    expect(shown).toEqual([]);
  });

  it('keeps the price, the availability and the link back on the offer', async () => {
    const [object] = await objectsOf(cardSourceId);
    const [offer] = await db
      .select()
      .from(offers)
      .where(eq(offers.id, object?.offerId ?? ''));
    expect(offer?.priceAmount).toBe(1_790);
    expect(offer?.availability).toBe('in_stock');
    expect(offer?.status).toBe('active');
    expect(offer?.destinationUrl).toContain(`store-${RUN}.example.test/products/shirt`);
  });

  it('activates it without an image, so it shows up with the no-authorized-photo state', async () => {
    await backfill('reference_promotion', 'apply');
    const [product] = await seededProducts();
    expect(product?.status).toBe('active');
    const shown = await db
      .select({ id: canonicalImages.id })
      .from(canonicalImages)
      .where(eq(canonicalImages.productId, product?.id ?? ''));
    expect(shown).toEqual([]);
  });

  it('still refuses an imageless product from any OTHER source — the rule was narrowed, not removed', async () => {
    const otherSourceId = await bringUpSource({
      label: 'plain',
      kind: 'feed',
      pages: [
        [
          {
            ...shirtRecord('M', 2_500, OBSERVED, { withStoreContent: false }),
            externalId: `plain-${RUN}:m`,
            normalized: {
              ...shirtRecord('M', 2_500, OBSERVED, { withStoreContent: false }).normalized,
              title: `Plain ${NAME}`,
              productGroupKey: `plain-${RUN}`,
            },
          },
        ],
      ],
      merchantId: priceMerchantId,
      rights: { mayLinkOut: true, maySeedCatalog: true },
    });
    await ingest(otherSourceId, OBSERVED);
    const runId = await backfill('reference_products', 'apply');
    const [object] = await objectsOf(otherSourceId);
    expect((await recordFor(runId, object?.id ?? ''))?.reasonCode).toBe('reference_no_image');
  });
});
