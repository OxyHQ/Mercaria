/**
 * Sitemap PACKING over a REAL PostgreSQL database.
 *
 * The bug this exists for: a product sitemap page was `rows N..N+25000` of the
 * WHOLE catalogue with the indexability policy applied afterwards, so the URL
 * count of page N was whatever fraction of its slice happened to be indexable.
 * Production published `/sitemaps/products/2.xml` and `6.xml` as empty `<urlset>`s
 * while the index advertised them, and listed only a fraction of the indexable
 * products. These tests fail if a page is a slice of the candidates instead of a
 * slice of the FILTERED set, if the index lists a child with no URLs, and if the
 * SQL filter and the policy disagree about a product.
 *
 * The database is shared by parallel files, so every fixture carries a per-run
 * suffix and assertions are about THIS run's rows — except the properties that
 * must hold for the whole table (no page is empty, the pages concatenate to the
 * whole filtered set), which are exactly the ones worth asserting globally.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { inArray } from 'drizzle-orm';
import { uuidv7 } from '@oxy.so/db';
import { closePostgres, connectPostgres, type Database } from '../../../db/postgres.js';
import {
  canonicalImages,
  canonicalProducts,
  canonicalProductSourceLinks,
} from '../../../db/schema/canonicalCatalog.js';
import { categories } from '../../../db/schema/catalog.js';
import { catalogSourceConfigs, catalogSourcePolicies } from '../../../db/schema/ingestion.js';
import { catalogSources, sourceRecords } from '../../../db/schema/provenance.js';
import {
  countIndexableProductsForSitemap,
  listCanonicalProductSitemapPage,
  listIndexableProductSitemapPage,
  type IndexableProductCriteria,
} from '../../../db/seo/seoRepository.js';
import { deleteTestCanonicalRows } from '../../../db/__tests__/canonical-teardown.js';
import { seoReadCache } from '../../../lib/swr-cache.js';
import { MIN_DESCRIPTION_CHARACTERS } from '../indexability.js';
import { indexingPermittedFor } from '../rollout.js';
import { classifySitemapRows } from '../sitemap.js';
import { readSitemapIndex, readSitemapPage } from '../sitemap.service.js';

/**
 * A page holds TWO URLs in this file, so a handful of fixtures spans many pages —
 * the shape production has (eight pages of 25,000). Set before `config` is read.
 */
const PAGE_SIZE = vi.hoisted(() => {
  process.env.SEO_SITEMAP_PAGE_SIZE = '2';
  return 2;
});

const ORIGIN = 'https://mercaria.co';
const RUN = uuidv7().slice(-12);
const LONG_DESCRIPTION =
  'A real description with enough words in it to count as content for a search result page.';

let db: Database;
const productIds: string[] = [];
const recordIds: string[] = [];
const sourceIds: string[] = [];
const categoryIds: string[] = [];

const CRITERIA: IndexableProductCriteria = {
  scope: { kind: 'all' },
  minDescriptionCharacters: MIN_DESCRIPTION_CHARACTERS,
};

beforeAll(async () => {
  db = await connectPostgres();
}, 120_000);

afterAll(async () => {
  if (productIds.length > 0) {
    await db
      .delete(canonicalProductSourceLinks)
      .where(inArray(canonicalProductSourceLinks.productId, productIds));
    await db.delete(canonicalImages).where(inArray(canonicalImages.productId, productIds));
    await deleteTestCanonicalRows(db, { productIds });
  }
  if (recordIds.length > 0) {
    await db.delete(sourceRecords).where(inArray(sourceRecords.id, recordIds));
  }
  if (categoryIds.length > 0) {
    await db.delete(categories).where(inArray(categories.id, categoryIds));
  }
  // Governed sources are undeletable once a policy is active (see `seo.realdb`'s
  // teardown): left behind, scoped by the per-run id.
  await closePostgres();
}, 60_000);

function digest(seed: string): string {
  return createHash('sha256').update(`${seed}-${RUN}`).digest('hex');
}

/** A source record under an UNGOVERNED source: grants `index` by construction. */
async function makeRecord(): Promise<string> {
  const [source] = await db
    .insert(catalogSources)
    .values({
      kind: 'feed',
      name: `Packing Source ${RUN}-${uuidv7().slice(-6)}`,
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
      externalType: 'product',
      externalId: `packing-${uuidv7()}`,
      contentHash: digest(uuidv7()),
      observedAt: new Date(),
      payload: {},
    })
    .returning({ id: sourceRecords.id });
  if (!record) throw new Error('record not written');
  recordIds.push(record.id);
  return record.id;
}

/** A source that WITHHOLDS the `index` right, with its config and active policy. */
async function makeWithholdingRecord(): Promise<string> {
  const sourceId = uuidv7();
  const recordId = uuidv7();
  recordIds.push(recordId);
  await db.transaction(async (tx) => {
    await tx.insert(catalogSources).values({
      id: sourceId,
      kind: 'feed',
      name: `Packing Withholding ${RUN}`,
      mayDisplay: true,
      mayStore: true,
      attributionRequired: false,
    });
    await tx.insert(catalogSourceConfigs).values({
      id: uuidv7(),
      sourceId,
      provider: 'packing-test-provider',
      status: 'active',
      statusChangedByOxyUserId: `packing-operator-${RUN}`,
      statusChangedAt: new Date('2026-07-01T00:00:00.000Z'),
    });
    await tx.insert(catalogSourcePolicies).values({
      id: uuidv7(),
      sourceId,
      version: 1,
      status: 'active',
      mayDisplay: true,
      mayStore: true,
      attributionRequired: false,
      mayIndex: false,
      reviewedAt: new Date('2026-06-30T00:00:00.000Z'),
      reviewedByOxyUserId: `packing-operator-${RUN}`,
      activatedAt: new Date('2026-07-01T00:00:00.000Z'),
    });
    await tx.insert(sourceRecords).values({
      id: recordId,
      sourceId,
      externalType: 'product',
      externalId: `packing-withheld-${RUN}`,
      observedAt: new Date('2026-07-01T00:00:00.000Z'),
      contentHash: digest('withheld'),
    });
  });
  return recordId;
}

interface ProductInput {
  readonly label: string;
  readonly description?: string;
  readonly modelCode?: string;
  readonly status?: 'active' | 'discontinued';
  readonly isDemo?: boolean;
  readonly image?: boolean;
  readonly withheldBy?: string;
}

async function makeProduct(input: ProductInput): Promise<string> {
  const id = uuidv7();
  const slug = `packing-${input.label}-${RUN}`;
  await db.insert(canonicalProducts).values({
    id,
    slug,
    name: `Packing ${input.label} ${RUN}`,
    normalizedName: `packing ${input.label} ${RUN}`,
    ...(input.description === undefined ? {} : { description: input.description }),
    ...(input.modelCode === undefined ? {} : { modelCode: input.modelCode }),
    ...(input.status === undefined ? {} : { status: input.status }),
    ...(input.isDemo === true ? { isDemo: true } : {}),
  });
  productIds.push(id);
  if (input.image === true) {
    await db.insert(canonicalImages).values({
      id: uuidv7(),
      productId: id,
      fileId: `packing-file-${RUN}-${id.slice(-8)}`,
      sourceRecordId: await makeRecord(),
      position: 0,
      status: 'active',
    });
  }
  if (input.withheldBy !== undefined) {
    await db.insert(canonicalProductSourceLinks).values({
      id: uuidv7(),
      productId: id,
      sourceRecordId: input.withheldBy,
      method: 'deterministic_identifier',
      matchRule: 'packing-test',
      status: 'active',
    });
  }
  return id;
}

/** Every id of the filtered set, in order, read in slices of `size`. */
async function filteredIds(
  reader: Pick<Database, 'select' | 'execute'> | Database,
  size: number,
): Promise<{ ids: string[]; pages: number[] }> {
  const total = await countIndexableProductsForSitemap(reader as Database, CRITERIA);
  const ids: string[] = [];
  const pages: number[] = [];
  for (let offset = 0; offset < total; offset += size) {
    const rows = await listIndexableProductSitemapPage(reader as Database, CRITERIA, offset, size);
    pages.push(rows.length);
    ids.push(...rows.map((row) => row.id));
  }
  return { ids, pages };
}

describe('the product sitemap is packed from the FILTERED set', () => {
  it('admits exactly the products the indexability policy admits', async () => {
    const withheld = await makeWithholdingRecord();
    const good = await makeProduct({ label: 'good', description: LONG_DESCRIPTION });
    const imaged = await makeProduct({ label: 'imaged', image: true, modelCode: 'MC-1' });
    const padded = await makeProduct({ label: 'padded', description: `   ${'x'.repeat(10)}   ` });
    const thin = await makeProduct({ label: 'thin' });
    const imageOnly = await makeProduct({ label: 'image-only', image: true });
    const demo = await makeProduct({ label: 'demo', description: LONG_DESCRIPTION, isDemo: true });
    const retired = await makeProduct({
      label: 'retired',
      description: LONG_DESCRIPTION,
      status: 'discontinued',
    });
    const refused = await makeProduct({
      label: 'refused',
      description: LONG_DESCRIPTION,
      withheldBy: withheld,
    });
    const mine = [good, imaged, padded, thin, imageOnly, demo, retired, refused];

    const { ids } = await filteredIds(db, 1_000_000);
    const listed = new Set(ids);
    expect(mine.filter((id) => listed.has(id))).toEqual([good, imaged]);

    // The policy, asked over the UNFILTERED rows, says the same thing row by row.
    const total = (await db.select({ id: canonicalProducts.id }).from(canonicalProducts)).length;
    const candidates = (await listCanonicalProductSitemapPage(db, 0, total + 10)).filter((row) =>
      mine.includes(row.id),
    );
    expect(candidates).toHaveLength(mine.length);
    const verdicts = classifySitemapRows('products', candidates, ORIGIN, indexingPermittedFor);
    for (const verdict of verdicts) {
      expect(verdict.indexability.outcome === 'indexable', verdict.id).toBe(listed.has(verdict.id));
    }
  });

  it('cuts every chunk from the filtered set: none is empty, and together they are the whole set', async () => {
    for (const label of ['a', 'b', 'c', 'd', 'e']) {
      await makeProduct({ label: `chunk-${label}`, description: LONG_DESCRIPTION });
    }
    // A run of products the policy REFUSES, sorted among the good ones by id:
    // the old slicing put them inside the chunks and left some chunks empty.
    for (const label of ['x', 'y', 'z']) await makeProduct({ label: `thin-${label}` });

    // ONE snapshot: the database is shared with files that insert and delete
    // products while this one reads, and a comparison across several reads of a
    // moving table measures the other files, not the packing.
    await db.transaction(
      async (tx) => {
        const whole = await filteredIds(tx, 1_000_000);
        const total = whole.ids.length;
        expect(total).toBeGreaterThanOrEqual(5);

        for (const size of [1, 2, 3]) {
          const chunked = await filteredIds(tx, size);
          // Consecutive: every chunk but the last is full, and none is empty.
          expect(chunked.pages.length).toBe(Math.ceil(total / size));
          for (const [index, length] of chunked.pages.entries()) {
            expect(length, `chunk ${index + 1} of size ${size}`).toBe(
              index === chunked.pages.length - 1 ? total - size * index : size,
            );
          }
          expect(chunked.ids).toEqual(whole.ids);
        }
      },
      { isolationLevel: 'repeatable read' },
    );
  });

  it('reads each page’s aggregates for the page’s OWN ids', async () => {
    const mine = await makeProduct({ label: 'own', description: LONG_DESCRIPTION, image: true });
    const rows = await listIndexableProductSitemapPage(db, CRITERIA, 0, 1_000_000);
    const row = rows.find((candidate) => candidate.id === mine);
    expect(row?.imageCount).toBe(1);
    expect(row?.lastmod).toBeInstanceOf(Date);
    expect(row?.indexRightGranted).toBe(true);
  });

  it('lists nothing when the rollout scope admits nothing', async () => {
    expect(
      await countIndexableProductsForSitemap(db, { ...CRITERIA, scope: { kind: 'none' } }),
    ).toBe(0);
    expect(
      await countIndexableProductsForSitemap(db, {
        ...CRITERIA,
        scope: { kind: 'categories', ids: [] },
      }),
    ).toBe(0);
  });
});

describe('the sitemap index lists only children that exist and hold URLs', () => {
  it('generates every child it names, and every one of them holds at least one URL', async () => {
    await makeProduct({ label: 'index-good', description: LONG_DESCRIPTION });
    seoReadCache.clear();

    const index = await readSitemapIndex(ORIGIN);
    expect(index.length).toBeGreaterThan(0);
    for (const entry of index) {
      const children = await readSitemapPage(entry.collection, entry.page, ORIGIN);
      expect(children, entry.loc).toBeDefined();
      expect(children?.length, `${entry.loc} is an empty urlset`).toBeGreaterThan(0);
    }
    // The products collection is present, packed into consecutive pages 1..N.
    const productPages = index.filter((entry) => entry.collection === 'products');
    expect(productPages.map((entry) => entry.page)).toEqual(
      productPages.map((_, position) => position + 1),
    );
    expect(productPages.length).toBeGreaterThan(0);
  });

  it('packs the products into consecutive pages 1..N, every one full but the last', async () => {
    const good: string[] = [];
    for (const label of ['p1', 'p2', 'p3', 'p4', 'p5']) {
      good.push(await makeProduct({ label: `pack-${label}`, description: LONG_DESCRIPTION }));
    }
    for (const label of ['q1', 'q2', 'q3']) await makeProduct({ label: `pack-thin-${label}` });
    seoReadCache.clear();

    // The index generates each child first, so the children read below come from
    // that same generation — one consistent snapshot even while other files write.
    const index = await readSitemapIndex(ORIGIN);
    const productPages = index.filter((entry) => entry.collection === 'products');
    expect(productPages.map((entry) => entry.page)).toEqual(
      productPages.map((_, position) => position + 1),
    );

    const listed: string[] = [];
    for (const [position, entry] of productPages.entries()) {
      const children = (await readSitemapPage('products', entry.page, ORIGIN)) ?? [];
      expect(children.length, entry.loc).toBeGreaterThan(0);
      // Every page but the last is FULL: chunk N is the Nth slice, not a sparse cut.
      if (position < productPages.length - 1) expect(children.length, entry.loc).toBe(PAGE_SIZE);
      else expect(children.length, entry.loc).toBeLessThanOrEqual(PAGE_SIZE);
      listed.push(...children.map((child) => child.loc));
    }
    expect(new Set(listed).size, 'a product is listed once').toBe(listed.length);
    for (const label of ['p1', 'p2', 'p3', 'p4', 'p5']) {
      expect(listed).toContain(`${ORIGIN}/p/packing-pack-${label}-${RUN}`);
    }
    expect(listed.filter((loc) => loc.includes('pack-thin'))).toEqual([]);
    expect(good).toHaveLength(5);
  });

  it('answers a page past the end with undefined, which the route answers 404', async () => {
    expect(await readSitemapPage('products', 100_000, ORIGIN)).toBeUndefined();
    expect(await readSitemapPage('products', 0, ORIGIN)).toBeUndefined();
  });

  it('puts this run’s indexable product on the product sitemap and leaves the thin one off', async () => {
    const good = await makeProduct({ label: 'page-good', description: LONG_DESCRIPTION });
    const thin = await makeProduct({ label: 'page-thin' });
    seoReadCache.clear();

    const index = await readSitemapIndex(ORIGIN);
    const urls: string[] = [];
    for (const entry of index.filter((item) => item.collection === 'products')) {
      const entries = (await readSitemapPage('products', entry.page, ORIGIN)) ?? [];
      urls.push(...entries.map((item) => item.loc));
    }
    expect(urls).toContain(`${ORIGIN}/p/packing-page-good-${RUN}`);
    expect(urls).not.toContain(`${ORIGIN}/p/packing-page-thin-${RUN}`);
    expect(new Set(urls).size, 'a product is listed once').toBe(urls.length);
    expect([good, thin]).toHaveLength(2);
  });
});

describe('the categories sitemap', () => {
  async function makeCategory(label: string, parentId?: string) {
    const slug = `packing-${label}-${RUN}`;
    const [row] = await db
      .insert(categories)
      .values({
        key: slug,
        name: `Packing ${label} ${RUN}`,
        slug,
        ...(parentId === undefined ? {} : { parentId, ancestorIds: [parentId] }),
      })
      .returning({ id: categories.id });
    if (!row) throw new Error('category not written');
    categoryIds.push(row.id);
    return { id: row.id, slug };
  }

  it('lists a hub that leads to three subcategories, and not one that leads to one', async () => {
    const hub = await makeCategory('hub');
    for (const label of ['h1', 'h2', 'h3']) await makeCategory(label, hub.id);
    const thin = await makeCategory('thin');
    await makeCategory('t1', thin.id);
    const empty = await makeCategory('empty');
    seoReadCache.clear();

    const entries = (await readSitemapPage('categories', 1, ORIGIN)) ?? [];
    const urls = entries.map((entry) => entry.loc);
    expect(urls).toContain(`${ORIGIN}/categories/${hub.slug}`);
    expect(urls).not.toContain(`${ORIGIN}/categories/${thin.slug}`);
    expect(urls).not.toContain(`${ORIGIN}/categories/${empty.slug}`);
    // A subcategory with nothing in it is thin and stays out.
    expect(urls.filter((url) => url.includes(`-h1-${RUN}`))).toEqual([]);
  });
});
