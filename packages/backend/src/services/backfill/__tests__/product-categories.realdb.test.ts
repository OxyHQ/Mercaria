/**
 * The `product_categories` stage over a REAL PostgreSQL database: a seeded product
 * is shelved under the category its source names, and only then.
 *
 * Fixtures are inserted directly (a source, a config naming an Open Facts provider,
 * a record with the payload the provider stores, a product and its link), because
 * the stage reads exactly those rows. The stage pages over EVERY unfiled product in
 * the shared database, so every assertion is about this file's own ids, and the
 * verdicts for everyone else's products carry no canonical id (nothing of theirs is
 * pinned by our evidence rows).
 */

import '../../__tests__/fixtures/enable-canonical-writes.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray } from 'drizzle-orm';
import { uuidv7 } from '@oxy.so/db';
import { createHash } from 'node:crypto';
import type { CatalogBackfillMode } from '@mercaria/shared-types';
import { closePostgres, connectPostgres, type Database } from '../../../db/postgres.js';
import { deleteTestCanonicalRows } from '../../../db/__tests__/canonical-teardown.js';
import { catalogBackfillRecords, catalogBackfillRuns } from '../../../db/schema/backfill.js';
import {
  canonicalFieldProvenance,
  canonicalProducts,
  canonicalProductSourceLinks,
} from '../../../db/schema/canonicalCatalog.js';
import { categories } from '../../../db/schema/catalog.js';
import { catalogSourceConfigs } from '../../../db/schema/ingestion.js';
import { catalogSources, sourceRecords } from '../../../db/schema/provenance.js';
import { openCatalogBackfillRun, runCatalogBackfillPage } from '../backfill.service.js';
import { ALL_COHORT } from '../cohort.js';
import { categoryForRecord } from '../stages/product-categories.js';

const RUN = uuidv7().slice(-12);
const OPERATOR = `operator-categories-${RUN}`;

let db: Database;
const productIds: string[] = [];
const recordIds: string[] = [];
const sourceIds: string[] = [];
const runIds: string[] = [];
const ownCategoryIds: string[] = [];
const categoryIdBySlug = new Map<string, string>();

beforeAll(async () => {
  db = await connectPostgres();
  // The taxonomy's own shelves. A fresh test database has none; a shared one may
  // already hold them, and those are left alone.
  for (const [slug, name, parent] of [
    ['food-drinks', 'Food & drinks', undefined],
    ['coffee', 'Coffee', 'food-drinks'],
  ] as const) {
    const [existing] = await db.select().from(categories).where(eq(categories.slug, slug));
    if (existing) {
      categoryIdBySlug.set(slug, existing.id);
      continue;
    }
    const parentId = parent === undefined ? undefined : categoryIdBySlug.get(parent);
    const [created] = await db
      .insert(categories)
      .values({
        key: slug,
        name,
        slug,
        ...(parentId === undefined ? {} : { parentId, ancestorIds: [parentId] }),
      })
      .returning({ id: categories.id });
    if (!created) throw new Error('category not written');
    categoryIdBySlug.set(slug, created.id);
    ownCategoryIds.push(created.id);
  }
}, 120_000);

afterAll(async () => {
  const safe = (ids: readonly string[]) => (ids.length === 0 ? ['__none__'] : [...ids]);
  await db
    .delete(catalogBackfillRecords)
    .where(inArray(catalogBackfillRecords.runId, safe(runIds)));
  await db.delete(catalogBackfillRuns).where(inArray(catalogBackfillRuns.id, safe(runIds)));
  if (productIds.length > 0) {
    await db
      .delete(canonicalFieldProvenance)
      .where(inArray(canonicalFieldProvenance.productId, productIds));
    await db
      .delete(canonicalProductSourceLinks)
      .where(inArray(canonicalProductSourceLinks.productId, productIds));
    await deleteTestCanonicalRows(db, { productIds });
  }
  await db.delete(sourceRecords).where(inArray(sourceRecords.id, safe(recordIds)));
  await db
    .delete(catalogSourceConfigs)
    .where(inArray(catalogSourceConfigs.sourceId, safe(sourceIds)));
  await db.delete(catalogSources).where(inArray(catalogSources.id, safe(sourceIds)));
  await db.delete(categories).where(inArray(categories.id, safe(ownCategoryIds)));
  await closePostgres();
}, 60_000);

/** A source whose config names `provider`, one record with `payload`, and a product linked to it. */
async function productFrom(input: {
  label: string;
  provider: string;
  payload: Record<string, unknown>;
  status?: 'draft' | 'active';
  pinned?: string[];
  categoryId?: string;
}): Promise<string> {
  const sourceId = uuidv7();
  sourceIds.push(sourceId);
  await db.insert(catalogSources).values({
    id: sourceId,
    kind: 'feed',
    name: `Categories ${input.label} ${RUN}`,
    // A `draft` config has no policy yet, and the rights trigger insists the source
    // advertise exactly that: nothing displayed or stored, attribution required.
    mayDisplay: false,
    mayStore: false,
    attributionRequired: true,
  });
  // `draft` needs no decision stamp, and a config with no policy stays deletable.
  await db.insert(catalogSourceConfigs).values({
    id: uuidv7(),
    sourceId,
    provider: input.provider,
    status: 'draft',
  });
  const recordId = uuidv7();
  recordIds.push(recordId);
  await db.insert(sourceRecords).values({
    id: recordId,
    sourceId,
    externalType: 'product',
    externalId: `cat-${input.label}-${RUN}`,
    observedAt: new Date(),
    contentHash: createHash('sha256').update(`${input.label}-${RUN}`).digest('hex'),
    payload: input.payload,
  });
  const productId = uuidv7();
  productIds.push(productId);
  await db.insert(canonicalProducts).values({
    id: productId,
    slug: `cat-${input.label}-${RUN}`,
    name: `Categories ${input.label} ${RUN}`,
    normalizedName: `categories ${input.label} ${RUN}`,
    status: input.status ?? 'active',
    ...(input.pinned === undefined ? {} : { pinnedFields: input.pinned }),
    ...(input.categoryId === undefined ? {} : { categoryId: input.categoryId }),
  });
  await db.insert(canonicalProductSourceLinks).values({
    id: uuidv7(),
    productId,
    sourceRecordId: recordId,
    method: 'deterministic_identifier',
    matchRule: 'categories-test',
    status: 'active',
  });
  return productId;
}

async function runStage(mode: CatalogBackfillMode): Promise<string> {
  const { run } = await openCatalogBackfillRun({
    stage: 'product_categories',
    mode,
    cohort: ALL_COHORT,
    requestedByOxyUserId: OPERATOR,
  });
  runIds.push(run.id);
  for (let page = 0; page < 500; page += 1) {
    const result = await runCatalogBackfillPage(run.id, { limit: 200 });
    if (result === undefined || result.nextCursor === null) break;
  }
  return run.id;
}

async function productRow(id: string) {
  const [row] = await db.select().from(canonicalProducts).where(eq(canonicalProducts.id, id));
  return row;
}

async function recordOf(productId: string) {
  const [row] = await db
    .select()
    .from(catalogBackfillRecords)
    .where(
      and(
        eq(catalogBackfillRecords.stage, 'product_categories'),
        eq(catalogBackfillRecords.mode, 'apply'),
        eq(catalogBackfillRecords.subjectKey, `canonical_product:${productId}`),
      ),
    );
  return row;
}

const COFFEE = {
  category: 'en:coffees',
  facts: [{ key: 'openfacts.categories', value: ['en:beverages', 'en:coffees'] }],
};
const GAZPACHO = {
  category: 'en:gazpachos',
  facts: [
    { key: 'openfacts.categories', value: ['en:soups', 'en:gazpachos'] },
    { key: 'openfacts.pnns_groups_1', value: 'Composite foods' },
  ],
};

describe('the product_categories stage', () => {
  it('shelves products under what their source names, and only those', async () => {
    const coffee = await productFrom({
      label: 'coffee',
      provider: 'open_food_facts',
      payload: COFFEE,
    });
    const gazpacho = await productFrom({
      label: 'gazpacho',
      provider: 'open_food_facts',
      payload: GAZPACHO,
      status: 'draft',
    });
    const card = await productFrom({
      label: 'card',
      provider: 'ygoprodeck',
      payload: { category: 'trading_cards/yugioh' },
    });
    const filed = await productFrom({
      label: 'filed',
      provider: 'open_food_facts',
      payload: COFFEE,
      categoryId: categoryIdBySlug.get('food-drinks'),
    });
    const pinned = await productFrom({
      label: 'pinned',
      provider: 'open_food_facts',
      payload: COFFEE,
      pinned: ['categoryId'],
    });

    const before = await productRow(coffee);
    const runId = await runStage('apply');

    expect((await productRow(coffee))?.categoryId).toBe(categoryIdBySlug.get('coffee'));
    expect((await productRow(gazpacho))?.categoryId).toBe(categoryIdBySlug.get('food-drinks'));
    // No shelf for a trading card: left unfiled, and said so.
    expect((await productRow(card))?.categoryId).toBeNull();
    expect((await recordOf(card))?.reasonCode).toBe('category_unmapped');
    // A category somebody chose, or pinned, is never touched.
    expect((await productRow(filed))?.categoryId).toBe(categoryIdBySlug.get('food-drinks'));
    expect((await productRow(pinned))?.categoryId).toBeNull();

    // The write is a shelving and nothing else: no pin, no review stamp, and its
    // provenance names the record the category was read from.
    const after = await productRow(coffee);
    expect(after?.pinnedFields).toEqual(before?.pinnedFields);
    expect(after?.lastReviewedAt).toEqual(before?.lastReviewedAt);
    const [provenance] = await db
      .select()
      .from(canonicalFieldProvenance)
      .where(
        and(
          eq(canonicalFieldProvenance.productId, coffee),
          eq(canonicalFieldProvenance.field, 'categoryId'),
        ),
      );
    expect(provenance?.method).toBe('connector_declared');
    expect((await recordOf(coffee))?.reasonCode).toBe('category_filed');
    expect((await recordOf(coffee))?.runId).toBe(runId);
  }, 120_000);

  it('remembers an unmapped product for this rule version and does not read it again', async () => {
    const card = await productFrom({ label: 'card-2', provider: 'ygoprodeck', payload: {} });
    await runStage('apply');
    expect((await recordOf(card))?.attempts).toBe(1);
    await runStage('apply');
    // Not examined by the second pass: the same evidence row, untouched.
    expect((await recordOf(card))?.attempts).toBe(1);
  }, 180_000);

  it('a dry run reports and files nothing', async () => {
    const coffee = await productFrom({
      label: 'dry',
      provider: 'open_food_facts',
      payload: COFFEE,
    });
    await runStage('dry_run');
    expect((await productRow(coffee))?.categoryId).toBeNull();
  }, 120_000);
});

describe('the mint sites shelve a new product the way the sweep shelves an old one', () => {
  it('resolves a record to an ACTIVE category, or nothing', async () => {
    expect((await categoryForRecord('open_food_facts', COFFEE))?.id).toBe(
      categoryIdBySlug.get('coffee'),
    );
    expect(
      await categoryForRecord('ygoprodeck', { category: 'trading_cards/yugioh' }),
    ).toBeUndefined();
    expect(await categoryForRecord('open_food_facts', {})).toBeUndefined();
  });
});
