/**
 * Stage `product_categories` — a seeded product is shelved under the category its
 * source names.
 *
 * `reference_products` mints every product with `categoryId: null`, and the
 * source's own category survived only as a string in the record payload that
 * nothing read. So no category hub had a product under it, and the app's category
 * shelf (which filters `canonical_products.category_id`) and the server-rendered
 * hub (`seo.service.ts`) both showed empty shelves. This stage reads what the
 * source already said and files the product — the mint sites do the same for new
 * products (`reference-products.ts`); this sweeps the ones minted before.
 *
 * ## The rules
 *
 * 1. **Only a product with no category**, in a shopper-visible or draft status,
 *    whose `category_id` no person pinned. The write itself repeats the `IS NULL`,
 *    so a category chosen a moment earlier is never overwritten.
 * 2. **The mapping is `source-category.ts`'s**, a pure function of the record's
 *    category words. A product the taxonomy has no shelf for (a card, a game, a
 *    fuel price) is `category_unmapped` — the common, correct verdict — and is
 *    remembered for the current rule version, so the sweep does not re-read it
 *    every cycle. Bumping `SOURCE_CATEGORY_RULES_VERSION` re-examines them.
 * 3. **Category-bearing records only.** The product's links can number in the
 *    hundreds (every price observation links); only the records of the sources
 *    whose provider carries category words (Open Facts, Shopify storefronts) are
 *    read, newest first, a handful at most.
 * 4. **A slug the database lacks files nothing** (`category_shelf_missing`): the
 *    taxonomy is provisioned separately and a missing shelf is reported, never
 *    created here.
 */

import { and, asc, desc, eq, gt, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { getDb } from '../../../db/postgres.js';
import { catalogBackfillRecords } from '../../../db/schema/backfill.js';
import {
  canonicalProducts,
  canonicalProductSourceLinks,
} from '../../../db/schema/canonicalCatalog.js';
import { catalogSourceConfigs } from '../../../db/schema/ingestion.js';
import { sourceRecords } from '../../../db/schema/provenance.js';
import { findActiveCategoryBySlug } from '../../../db/catalog/categoryRepository.js';
import {
  categorySlugForSource,
  SOURCE_CATEGORY_RULES_VERSION,
  type SourceCategoryFact,
} from '../../canonical/source-category.js';
import { EMPTY_COUNTERS } from '../../../db/backfill/backfillRunRepository.js';
import { CATALOG_BACKFILL_MAPPING_VERSION } from '../mapping-version.js';
import {
  examineAll,
  nextKeysetCursor,
  type StageContext,
  type StagePageResult,
  type SubjectVerdict,
} from '../stage-context.js';

/** The providers whose records carry category words. */
export const CATEGORY_BEARING_PROVIDERS: readonly string[] = [
  'open_food_facts',
  'open_beauty_facts',
  'open_products_facts',
  'open_pet_food_facts',
  'shopify_storefront',
];

/** How many of a product's newest category-bearing records are read. */
const RECORDS_PER_PRODUCT = 3;

/** What an "unmapped" verdict's `detail` starts with, so a rule bump re-examines it. */
export function unmappedDetail(): string {
  return `rules v${String(SOURCE_CATEGORY_RULES_VERSION)}: the source names no shelf the taxonomy has`;
}

/**
 * The ACTIVE category a record's words file its product under, or `undefined`
 * (no rule, or the taxonomy lacks the shelf). Shared with the mint sites, so a
 * product minted now is shelved exactly as the sweep would shelve it later.
 */
export async function categoryForRecord(
  provider: string | null | undefined,
  payload: Readonly<Record<string, unknown>>,
): Promise<{ id: string; slug: string; rule: string } | undefined> {
  const verdict = categorySlugForSource({
    provider: provider ?? null,
    category: typeof payload.category === 'string' ? payload.category : null,
    facts: Array.isArray(payload.facts) ? (payload.facts as SourceCategoryFact[]) : null,
  });
  if (verdict === undefined) return undefined;
  const category = await findActiveCategoryBySlug(verdict.slug);
  return category === null
    ? undefined
    : { id: category.id, slug: verdict.slug, rule: verdict.rule };
}

/** `source id → provider` for the sources whose records carry category words. */
async function categorySources(): Promise<Map<string, string>> {
  const rows = await getDb()
    .select({ sourceId: catalogSourceConfigs.sourceId, provider: catalogSourceConfigs.provider })
    .from(catalogSourceConfigs)
    .where(inArray(catalogSourceConfigs.provider, [...CATEGORY_BEARING_PROVIDERS]));
  return new Map(rows.map((row) => [row.sourceId, row.provider]));
}

export async function runProductCategoriesPage(context: StageContext): Promise<StagePageResult> {
  const db = getDb();
  const sources = await categorySources();
  // No category-bearing source is registered: nothing can be read, so nothing is
  // examined — and the pass is complete rather than a page of `category_unmapped`.
  if (sources.size === 0) return { counters: { ...EMPTY_COUNTERS }, nextCursor: null };

  const keyset: SQL | undefined =
    context.cursor === null ? undefined : gt(canonicalProducts.id, context.cursor);
  // Rule 2's memory: a product already judged unmapped under THIS rule version is
  // not read again. `apply` rows only — a dry run remembers nothing.
  const alreadyUnmapped = sql`exists (
    select 1 from ${catalogBackfillRecords}
    where ${catalogBackfillRecords.stage} = 'product_categories'
      and ${catalogBackfillRecords.mode} = 'apply'
      and ${catalogBackfillRecords.mappingVersion} = ${CATALOG_BACKFILL_MAPPING_VERSION}
      and ${catalogBackfillRecords.subjectKey} = 'canonical_product:' || ${canonicalProducts.id}
      and ${catalogBackfillRecords.reasonCode} = 'category_unmapped'
      and ${catalogBackfillRecords.detail} = ${unmappedDetail()}
  )`;
  const rows = await db
    .select({ id: canonicalProducts.id })
    .from(canonicalProducts)
    .where(
      and(
        isNull(canonicalProducts.categoryId),
        inArray(canonicalProducts.status, ['draft', 'active']),
        sql`not ('categoryId' = any(${canonicalProducts.pinnedFields}))`,
        sql`not ${alreadyUnmapped}`,
        keyset,
      ),
    )
    .orderBy(asc(canonicalProducts.id))
    .limit(context.limit);

  const counters = await examineAll(
    context,
    rows,
    (row) => ({ kind: 'canonical_product', canonicalProductId: row.id }),
    (row) => decideProduct(context, row.id, sources),
  );
  return { counters, nextCursor: nextKeysetCursor(rows, context.limit) };
}

async function decideProduct(
  context: StageContext,
  productId: string,
  sources: ReadonlyMap<string, string>,
): Promise<SubjectVerdict> {
  const db = getDb();
  const records = await db
    .select({
      id: sourceRecords.id,
      sourceId: sourceRecords.sourceId,
      payload: sourceRecords.payload,
    })
    .from(canonicalProductSourceLinks)
    .innerJoin(sourceRecords, eq(sourceRecords.id, canonicalProductSourceLinks.sourceRecordId))
    .where(
      and(
        eq(canonicalProductSourceLinks.productId, productId),
        eq(canonicalProductSourceLinks.status, 'active'),
        inArray(sourceRecords.sourceId, [...sources.keys()]),
      ),
    )
    .orderBy(desc(sourceRecords.observedAt))
    .limit(RECORDS_PER_PRODUCT);

  for (const record of records) {
    const payload = (record.payload ?? {}) as Readonly<Record<string, unknown>>;
    const verdict = categorySlugForSource({
      provider: sources.get(record.sourceId) ?? null,
      category: typeof payload.category === 'string' ? payload.category : null,
      facts: Array.isArray(payload.facts) ? (payload.facts as SourceCategoryFact[]) : null,
    });
    if (verdict === undefined) continue;

    const category = await findActiveCategoryBySlug(verdict.slug);
    if (category === null) {
      return {
        reasonCode: 'category_shelf_missing',
        detail: `rule ${verdict.rule} names '${verdict.slug}', which this database does not have`,
      };
    }
    await context.writer.fileProductUnderCategory({
      productId,
      categoryId: category.id,
      sourceRecordId: record.id,
    });
    return {
      reasonCode: 'category_filed',
      detail: `${verdict.rule} → ${verdict.slug}`,
      canonicalProductId: productId,
    };
  }
  return {
    reasonCode: 'category_unmapped',
    detail: unmappedDetail(),
    canonicalProductId: productId,
  };
}
