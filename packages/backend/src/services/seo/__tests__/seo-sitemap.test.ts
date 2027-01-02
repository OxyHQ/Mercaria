/**
 * Sitemap membership and rendering (#75 §"Sitemaps and crawling").
 *
 * The load-bearing property is the FIRST one: **membership is the indexability
 * policy, called** — not a second predicate that happens to agree with it. Two
 * implementations would eventually disagree, and the symptom (a sitemap
 * advertising `noindex` pages) is invisible without a crawler to report it.
 * So the test drives rows through `sitemapEntriesFor` and asserts the kept set
 * is exactly the set `decideIndexability` accepts, over the same inputs.
 */

import { describe, expect, it } from 'vitest';
import type { SeoSitemapCandidateRow } from '../../../db/seo/seoRepository.js';
import {
  assessCategoryContent,
  decideIndexability,
  MIN_DESCRIPTION_CHARACTERS,
} from '../indexability.js';
import {
  isSitemapCollection,
  renderSitemapIndex,
  renderUrlset,
  sitemapEntriesFor,
  sitemapPageCount,
  sitemapPagePath,
} from '../sitemap.js';

const ORIGIN = 'https://mercaria.co';
const LASTMOD = new Date('2026-08-01T10:00:00.000Z');

function productRow(overrides: Partial<SeoSitemapCandidateRow> = {}): SeoSitemapCandidateRow {
  return {
    id: 'prod-1',
    slug: 'iphone-16-pro',
    name: 'iPhone 16 Pro',
    status: 'active',
    categoryId: 'cat-phones',
    lastmod: LASTMOD,
    indexRightGranted: true,
    isDemo: false,
    descriptionLength: MIN_DESCRIPTION_CHARACTERS,
    imageCount: 2,
    identifierCount: 1,
    catalogueEntryCount: 0,
    ...overrides,
  };
}

function brandRow(overrides: Partial<SeoSitemapCandidateRow> = {}): SeoSitemapCandidateRow {
  return {
    id: 'brand-1',
    slug: 'apple',
    name: 'Apple',
    status: 'active',
    categoryId: null,
    lastmod: LASTMOD,
    indexRightGranted: true,
    isDemo: false,
    descriptionLength: 0,
    imageCount: 1,
    identifierCount: 0,
    catalogueEntryCount: 12,
    ...overrides,
  };
}

/**
 * One category candidate.
 *
 * `categoryId` is the row's OWN id — every other candidate type answers `null`
 * there unless it carries somebody else's category, and that is what lets a
 * canary cohort name a category page at all.
 */
function categoryRow(overrides: Partial<SeoSitemapCandidateRow> = {}): SeoSitemapCandidateRow {
  return {
    id: 'cat-phones',
    slug: 'phones',
    name: 'Phones',
    status: 'active',
    categoryId: 'cat-phones',
    lastmod: LASTMOD,
    indexRightGranted: true,
    isDemo: false,
    descriptionLength: 0,
    imageCount: 0,
    identifierCount: 0,
    catalogueEntryCount: 12,
    ...overrides,
  };
}

/**
 * The lever, as a parameter.
 *
 * `sitemapEntriesFor` takes the permission rather than reading `config`, which
 * is what lets one file drive every lever state — `config/index.ts` FREEZES at
 * module load, so an on-state and an off-state cannot otherwise share a
 * process (the `guest-rollout.test.ts` note).
 */
const INDEXING_ON = () => true;
const INDEXING_OFF = () => false;
const CANARY = (categories: readonly string[]) => (categoryId: string | null) =>
  categoryId !== null && categories.includes(categoryId);

describe('membership IS indexability', () => {
  it('keeps a row the policy accepts', () => {
    const entries = sitemapEntriesFor('products', [productRow()], ORIGIN, INDEXING_ON);
    expect(entries).toEqual([
      { loc: 'https://mercaria.co/p/iphone-16-pro', lastmod: LASTMOD.toISOString() },
    ]);
  });

  const refusals: readonly [string, Partial<SeoSitemapCandidateRow>][] = [
    ['merged', { status: 'merged' }],
    ['suppressed', { status: 'suppressed' }],
    ['draft', { status: 'draft' }],
    ['discontinued', { status: 'discontinued' }],
    ['demo, preview or test inventory', { isDemo: true }],
    ['a source that withholds the index right', { indexRightGranted: false }],
    ['thin content', { descriptionLength: 0, imageCount: 0, identifierCount: 0 }],
  ];

  it.each(refusals)('drops a row the policy refuses: %s', (_label, overrides) => {
    expect(sitemapEntriesFor('products', [productRow(overrides)], ORIGIN, INDEXING_ON)).toEqual([]);
  });

  it('agrees with the policy row by row, over a mixed batch', () => {
    const rows = [
      productRow({ id: 'a', slug: 'a' }),
      productRow({ id: 'b', slug: 'b', status: 'merged' }),
      productRow({ id: 'c', slug: 'c', indexRightGranted: false }),
      productRow({ id: 'd', slug: 'd' }),
      productRow({ id: 'e', slug: 'e', descriptionLength: 0, imageCount: 0, identifierCount: 0 }),
    ];
    const kept = sitemapEntriesFor('products', rows, ORIGIN, INDEXING_ON).map((entry) => entry.loc);

    // The same question, asked of the policy directly.
    const expected = rows
      .filter(
        (row) =>
          decideIndexability({
            routeAvailability: 'live',
            indexingPermitted: true,
            identity: row.status === 'merged' ? 'merged' : 'canonical',
            moderation: row.status === 'active' || row.status === 'merged' ? 'clear' : 'suppressed',
            inventory: row.isDemo ? 'demo' : 'real',
            sourceIndexRight: row.indexRightGranted ? 'granted' : 'withheld',
            content:
              row.descriptionLength >= MIN_DESCRIPTION_CHARACTERS ||
              (row.imageCount > 0 && row.identifierCount > 0)
                ? 'sufficient'
                : 'thin',
            offerInformation: 'historical',
            locale: 'complete',
            filterUniqueness: 'not_a_filter_page',
          }).outcome === 'indexable',
      )
      .map((row) => `https://mercaria.co/p/${row.slug}`);

    expect(kept).toEqual(expected);
    expect(kept.length).toBe(2);
  });
});

describe('a catalogue page is judged by its catalogue', () => {
  it('keeps a MERCHANT with a catalogue and no description of its own', () => {
    // #73 shipped `/merchants/:handle`, so this collection now emits URLs and
    // the content rule is exercised against a live route rather than argued
    // about in the abstract.
    expect(
      sitemapEntriesFor(
        'shops',
        [brandRow({ slug: 'acme', catalogueEntryCount: 3, routeId: 'merchant' })],
        ORIGIN,
        INDEXING_ON,
      ),
    ).toEqual([{ loc: 'https://mercaria.co/merchants/acme', lastmod: LASTMOD.toISOString() }]);
  });

  it('drops a merchant whose catalogue is too small to be its own result', () => {
    // One entry duplicates that entry's own page; two is a list.
    expect(
      sitemapEntriesFor(
        'shops',
        [brandRow({ slug: 'solo', catalogueEntryCount: 2, routeId: 'merchant' })],
        ORIGIN,
        INDEXING_ON,
      ),
    ).toEqual([]);
  });

  it('lists a NATIVE shop from two real listings, at /stores/:handle', () => {
    const rows = [
      brandRow({ slug: 'two', catalogueEntryCount: 2, routeId: 'native_store' }),
      brandRow({ slug: 'one', catalogueEntryCount: 1, routeId: 'native_store' }),
    ];
    expect(sitemapEntriesFor('shops', rows, ORIGIN, INDEXING_ON).map((e) => e.loc)).toEqual([
      'https://mercaria.co/stores/two',
    ]);
  });

  it('never lists a merchant that IS a native shop — its URL is the shop’s', () => {
    expect(
      sitemapEntriesFor(
        'shops',
        [brandRow({ slug: 'dup', catalogueEntryCount: 9, status: 'merged', routeId: 'merchant' })],
        ORIGIN,
        INDEXING_ON,
      ),
    ).toEqual([]);
  });

  it('keeps a BRAND with a catalogue and no description of its own', () => {
    // #72 shipped `/brands/:handle`, so this collection now emits URLs too —
    // the merchants precedent above, for a brand page whose content is its
    // product list rather than a description of its own.
    expect(sitemapEntriesFor('brands', [brandRow()], ORIGIN, INDEXING_ON)).toEqual([
      { loc: 'https://mercaria.co/brands/apple', lastmod: LASTMOD.toISOString() },
    ]);
  });

  it('refuses a brand with two products, and accepts one with three', () => {
    // Through `sitemapEntriesFor` directly now the route is live — the
    // 'drops a merchant whose catalogue is too small' precedent above.
    expect(
      sitemapEntriesFor(
        'brands',
        [brandRow({ slug: 'solo', catalogueEntryCount: 2 })],
        ORIGIN,
        INDEXING_ON,
      ),
    ).toEqual([]);
    expect(
      sitemapEntriesFor('brands', [brandRow({ catalogueEntryCount: 3 })], ORIGIN, INDEXING_ON),
    ).toEqual([{ loc: 'https://mercaria.co/brands/apple', lastmod: LASTMOD.toISOString() }]);
  });
});

describe('categories reach the sitemap now their screen exists', () => {
  it('emits a category URL under its own route pattern', () => {
    // #367 workstream 9 shipped `app/(app)/categories/[handle]/index.tsx`,
    // `seo-routes.test.ts` forced `category_browse` to `live`, and the
    // collection woke up — which is the registry's `availability` reaching the
    // sitemap, the same path #72 and #73 took before it.
    //
    // A category carries its OWN id in `categoryId`, which is what makes it the
    // one page class a category-scoped canary can name.
    expect(
      sitemapEntriesFor(
        'categories',
        [categoryRow({ slug: 'phones', id: 'cat-phones' })],
        ORIGIN,
        INDEXING_ON,
      ),
    ).toEqual([{ loc: 'https://mercaria.co/categories/phones', lastmod: LASTMOD.toISOString() }]);
  });

  it('refuses a category whose shelf is thin, like every other catalogue page', () => {
    // Judged by its CATALOGUE: a category has no description of its own, so a
    // shelf with one listing on it duplicates that listing's own page.
    expect(
      sitemapEntriesFor(
        'categories',
        [categoryRow({ catalogueEntryCount: 0 })],
        ORIGIN,
        INDEXING_ON,
      ),
    ).toEqual([]);
  });

  it('lists a grouping hub: three subcategory links are content even with no items of its own', () => {
    expect(
      sitemapEntriesFor(
        'categories',
        [categoryRow({ catalogueEntryCount: 0, subcategoryCount: 3 })],
        ORIGIN,
        INDEXING_ON,
      ).map((entry) => entry.loc),
    ).toEqual(['https://mercaria.co/categories/phones']);
    // Two links lead nowhere worth a result; the policy is the same number the page uses.
    expect(
      sitemapEntriesFor(
        'categories',
        [categoryRow({ catalogueEntryCount: 0, subcategoryCount: 2 })],
        ORIGIN,
        INDEXING_ON,
      ),
    ).toEqual([]);
  });

  it('judges a category exactly as its own page does', () => {
    for (const [entries, subcategories] of [
      [0, 0],
      [2, 2],
      [3, 0],
      [0, 3],
      [5, 5],
    ] as const) {
      expect(assessCategoryContent('Phones', entries, subcategories)).toBe(
        sitemapEntriesFor(
          'categories',
          [categoryRow({ catalogueEntryCount: entries, subcategoryCount: subcategories })],
          ORIGIN,
          INDEXING_ON,
        ).length === 1
          ? 'sufficient'
          : 'thin',
      );
    }
    expect(assessCategoryContent('   ', 9, 9)).toBe('thin');
  });

  it('refuses a withdrawn category', () => {
    expect(
      sitemapEntriesFor('categories', [categoryRow({ status: 'suppressed' })], ORIGIN, INDEXING_ON),
    ).toEqual([]);
  });
});

describe('the indexing lever', () => {
  it('empties every collection when indexing is off', () => {
    expect(sitemapEntriesFor('products', [productRow()], ORIGIN, INDEXING_OFF)).toEqual([]);
  });

  it('under `canary`, keeps only the named categories', () => {
    const canary = CANARY(['cat-phones']);
    expect(sitemapEntriesFor('products', [productRow()], ORIGIN, canary).length).toBe(1);
    expect(
      sitemapEntriesFor('products', [productRow({ categoryId: 'cat-shoes' })], ORIGIN, canary),
    ).toEqual([]);
    // An uncategorised product is REFUSED — a canary that leaked the objects it
    // could not classify is not a canary.
    expect(
      sitemapEntriesFor('products', [productRow({ categoryId: null })], ORIGIN, canary),
    ).toEqual([]);
  });

  it('under `canary` with an empty list, keeps nothing', () => {
    expect(sitemapEntriesFor('products', [productRow()], ORIGIN, CANARY([]))).toEqual([]);
  });
});

describe('lastmod', () => {
  it('is omitted rather than invented when nothing dateable is known', () => {
    const [entry] = sitemapEntriesFor(
      'products',
      [productRow({ lastmod: null })],
      ORIGIN,
      INDEXING_ON,
    );
    expect(entry?.lastmod).toBeUndefined();
    expect(renderUrlset([entry ?? { loc: '' }])).not.toContain('<lastmod>');
  });
});

describe('rendering', () => {
  it('renders a urlset a parser accepts', () => {
    const xml = renderUrlset([{ loc: 'https://mercaria.co/p/a', lastmod: LASTMOD.toISOString() }]);
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
    expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(xml).toContain(
      '<url><loc>https://mercaria.co/p/a</loc><lastmod>2026-08-01T10:00:00.000Z</lastmod></url>',
    );
    expect(xml.endsWith('</urlset>')).toBe(true);
  });

  it('renders an empty urlset rather than nothing', () => {
    expect(renderUrlset([])).toContain('<urlset');
    expect(renderUrlset([])).toContain('</urlset>');
  });

  it('escapes a loc that carries markup characters', () => {
    const xml = renderUrlset([{ loc: 'https://mercaria.co/p/a&b<c' }]);
    expect(xml).toContain('https://mercaria.co/p/a&amp;b&lt;c');
    expect(xml).not.toContain('a&b<c');
  });

  it('renders a sitemap index', () => {
    const xml = renderSitemapIndex([
      {
        collection: 'products',
        page: 1,
        loc: 'https://mercaria.co/sitemaps/products/1.xml',
        lastmod: LASTMOD.toISOString(),
      },
    ]);
    expect(xml).toContain('<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(xml).toContain('<loc>https://mercaria.co/sitemaps/products/1.xml</loc>');
  });
});

describe('paging', () => {
  it('gives a non-empty collection at least one page and an empty one none', () => {
    expect(sitemapPageCount(0, 100)).toBe(0);
    expect(sitemapPageCount(1, 100)).toBe(1);
    expect(sitemapPageCount(100, 100)).toBe(1);
    expect(sitemapPageCount(101, 100)).toBe(2);
  });

  it('addresses a page at one stable path', () => {
    expect(sitemapPagePath('products', 7)).toBe('/sitemaps/products/7.xml');
  });

  it('recognises exactly the six collections', () => {
    for (const name of ['static', 'categories', 'brands', 'products', 'shops', 'listings']) {
      expect(isSitemapCollection(name)).toBe(true);
    }
    // `merchants` became `shops`: a business is listed once, at its chosen URL.
    expect(isSitemapCollection('merchants')).toBe(false);
    expect(isSitemapCollection('families')).toBe(false);
    expect(isSitemapCollection('../../etc/passwd')).toBe(false);
  });
});

describe('listings', () => {
  const listing = (overrides: Partial<SeoSitemapCandidateRow> = {}): SeoSitemapCandidateRow => ({
    id: 'l1',
    slug: 'l1',
    name: 'Hand-finished ceramic mug',
    status: 'active',
    categoryId: null,
    lastmod: LASTMOD,
    indexRightGranted: true,
    isDemo: false,
    descriptionLength: MIN_DESCRIPTION_CHARACTERS,
    imageCount: 1,
    identifierCount: 0,
    catalogueEntryCount: 0,
    ...overrides,
  });

  it('lists a complete listing at its own address', () => {
    expect(sitemapEntriesFor('listings', [listing()], ORIGIN, INDEXING_ON)).toEqual([
      { loc: 'https://mercaria.co/products/l1', lastmod: LASTMOD.toISOString() },
    ]);
  });

  it.each([
    ['no photo', { imageCount: 0 }],
    ['a description under the minimum', { descriptionLength: MIN_DESCRIPTION_CHARACTERS - 1 }],
    ['no real asking price', { priced: false }],
    ['demo inventory', { isDemo: true }],
    ['a page that canonicalizes to a product', { selfCanonical: false }],
    ['a sold listing', { status: 'sold' }],
  ] as const)('drops a listing with %s', (_label, overrides) => {
    expect(sitemapEntriesFor('listings', [listing(overrides)], ORIGIN, INDEXING_ON)).toEqual([]);
  });
});
