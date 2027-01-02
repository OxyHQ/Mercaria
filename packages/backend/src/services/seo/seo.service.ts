/**
 * Resolving one public URL (#75) — the composition, and the only module here
 * that reads anything.
 *
 * ## The order is the design
 *
 * 1. Match the path against the registry. No match means Mercaria publishes no
 *    metadata for that address and the shell is served unchanged.
 * 2. Apply the ROUTE-level redirect (`/m/:handle`), which needs no entity.
 * 3. Refuse a route with no screen behind it — a `planned` pattern is reserved,
 *    not served.
 * 4. Read the entity through the SAME public read the storefront's own screen
 *    calls, so the facts and the page cannot disagree.
 * 5. Answer an IDENTITY redirect (a merge tombstone, or an address that named
 *    the thing by id) before composing anything.
 * 6. Run the indexability policy over stated facts and compose the document.
 *
 * ## Why the product page goes through `readCanonicalProductPage`
 *
 * Because that IS the page. `/product-page/:idOrSlug` serves the value, the
 * screen renders it, and this reads the same function — so "emit only facts
 * visible on the page" is a statement about one call rather than about two
 * implementations agreeing. It costs a ranked comparison per crawl, which is
 * why the response is cacheable and why the worker caches it.
 *
 * ## Legacy listings do NOT redirect
 *
 * #75 legacy rule 5 forbids sending a historical order link to a different live
 * product or seller, and a canonical product page shows every seller of that
 * model. So `/products/:id` keeps serving its own page and, when the listing
 * maps confidently to one canonical product, points `rel=canonical` there. The
 * consolidation is the canonical tag's job; the redirect would be a different,
 * worse thing.
 */

import type {
  Brand,
  SecondHandRead,
  SeoBodyLink,
  SeoBodySection,
  SeoVisibleFacts,
  CurrencyCode,
  ProductFamily,
  PublicRouteId,
  SeoIndexability,
  SeoResolution,
} from '@mercaria/shared-types';
import { config } from '../../config/index.js';
import { getDb } from '../../db/postgres.js';
import {
  countBrandProducts,
  countCategoryListings,
  countCategoryProducts,
  countMerchantProducts,
  SECOND_HAND_CONDITION_KEYS,
  findNativeStoreHandlesForMerchants,
  findProductIdViaListingLinks,
  findReplacementListing,
  listAllPublishedCategories,
  listSecondHandListingsForProduct,
  listBrandProducts,
  listCategoryListings,
  listCategoryProducts,
  listChildCategories,
  listFeaturedProducts,
  listMerchantProducts,
  listStoreCategories,
  listStoreListings,
} from '../../db/seo/hubRepository.js';
import { findListingById } from '../../db/catalog/listingRepository.js';
import { findDemoOfferIds, findListingIsDemo } from '../../db/catalog/demoInventoryRepository.js';
import { listingLifecycle } from '../../db/catalog/listingVisibility.js';
import { findStoreByHandle } from '../../db/stores/storeRepository.js';
import { findCanonicalProductIdForListing } from '../../db/reviews/reviewTargetResolver.js';
import {
  countActiveListingsForStore,
  findCategorySeoRow,
  findProductSeoFacts,
  listCategoryBreadcrumb,
  listTopLevelCategories,
  listRelatedProductsForSeo,
} from '../../db/seo/seoRepository.js';
import { getPublicBrand } from '../canonical/brand.service.js';
import { getPublicProductFamily } from '../canonical/product-family.service.js';
import { getMerchantPublic } from '../commerce-graph/merchant.service.js';
import { getPublicCanonicalProduct } from '../canonical/canonical-product.service.js';
import { hydrateListings } from '../catalog-hydration.service.js';
import { readCanonicalProductPage } from '../product-page/product-page.service.js';
import { resolveOfferComparisonMode } from '../backfill/read-mode.js';
import { DEFAULT_PRESENTMENT_CURRENCY } from '../user-preference.service.js';
import { composeDocument } from './document.js';
import { readProductHistory } from './product-history.js';
import { readBrandDirectory, readStoreDirectory } from './directory.js';
import { readSecondHand, secondHandSections } from './second-hand.js';
import { priceTrackerFacts, readPriceTracker } from './price-tracker.js';
import {
  HUB_ENTRY_LIMIT,
  MIN_HUB_ENTRIES as MIN_CATALOGUE_ENTRIES,
  MIN_SHOP_ENTRIES,
  brandHub,
  categoryHub,
  categoryLinks,
  categoryTreeSections,
  listingLinks,
  productLinks,
  shopHub,
} from './hubs.js';
import { buildHistorySections, buildRelatedSection, firstRecordedDay } from './product-sections.js';
import { readProductSpecifications } from './specifications.js';
import {
  brandDescription,
  categoryDescription,
  familyDescription,
  merchantDescription,
  storeDescription,
} from './descriptions.js';
import {
  assessCatalogueContent,
  MIN_SECOND_HAND_ENTRIES,
  assessListingContent,
  assessVisibleContent,
  decideIndexability,
} from './indexability.js';
import type { SeoOfferInformation } from './indexability.js';
import { buildCanonicalUrl, canonicalQueryOf, carryQueryAcrossRedirect } from './query-params.js';
import { buildIdentityRedirect, resolveRouteRedirect } from './redirects.js';
import { buildRoutePath, matchPublicRoute } from './routes.js';
import { indexingPermittedFor } from './rollout.js';
import {
  catalogueEntityFacts,
  categoryPageFacts,
  categoryIndexFacts,
  dealsFacts,
  homeFacts,
  listingPageFacts,
  merchantPageFacts,
  nativeStoreFacts,
  productPageFacts,
  withFallbackDescription,
} from './visible-facts.js';

/** The home page's one sentence. Also the storefront shell's own description. */
const HOME_TAGLINE =
  'Buy and sell new and secondhand items from shops and people — one page per product, ' +
  'every seller compared.';

/**
 * The category hub's title and description.
 *
 * English, static, and beside the home tagline rather than in a locale bundle,
 * because that is where every other server-composed document string in this
 * domain lives — `homeFacts`, `nativeStoreFacts` and the breadcrumb literal
 * `'Home'` are all English here. Localising one of them alone would make the
 * page half-translated in a way only a crawler sees. Whether this domain
 * composes localized documents at all is `SeoDocument`'s question, not this
 * route's.
 */
const CATEGORY_INDEX_TITLE = 'Explore';
const CATEGORY_INDEX_DESCRIPTION =
  'Every category on Mercaria — new items from shops and secondhand from people, ' +
  'with every seller compared on one page per product.';

/** The deals hub's title and description. English and static, for `CATEGORY_INDEX_TITLE`'s own reason. */
const DEALS_TITLE = 'Deals';
const DEALS_DESCRIPTION =
  'Stores currently running an automatic discount on Mercaria, gathered on one page.';

/**
 * The listing statuses whose public detail page resolves.
 *
 * The same pair `listings.controller.ts` serves — `draft` and `archived` 404
 * there, so a document for one would describe a page that does not exist.
 */

/** The store statuses whose public storefront resolves. */
const PUBLICLY_VIEWABLE_STORE_STATUSES: readonly string[] = ['active'];

/** What the resolver was asked about. */
export interface ResolveSeoRequest {
  /** The request path, absolute, without the origin. */
  readonly pathname: string;
  /** The request's query string, exactly as received. */
  readonly query: URLSearchParams;
}

/**
 * The presentment currency a CRAWLER prices in.
 *
 * A crawler has no preference and no session, so the deployment default is the
 * only honest answer — and it is what makes a canonical page's structured data
 * stable between two crawls. A `?currency=` in the URL is deliberately ignored
 * here: it is a non-canonical parameter, so the page it addresses IS the
 * default-currency page.
 */
const CRAWLER_CURRENCY: CurrencyCode = DEFAULT_PRESENTMENT_CURRENCY;

/**
 * What the resolver decided, INCLUDING the indexability verdict.
 *
 * The verdict is deliberately not on {@link SeoDocument}: a document is served
 * to the edge and from there to a crawler, and the reason a page was refused is
 * operator-only — a client that could read WHICH input refused could vary one
 * at a time and read the switchboard out of the catalogue. So the public entry
 * point projects it away and `/internal/seo`, behind the catalogue operator
 * allow-list, is the ONE caller that sees it.
 *
 * `indexability` is absent exactly when no document was composed: a redirect
 * and a 404 have no page to have a verdict about.
 */
export interface SeoDiagnosis {
  readonly resolution: SeoResolution;
  readonly indexability?: SeoIndexability;
}

/**
 * Resolve one public URL.
 *
 * A path matching NO registered pattern answers `no_document`, NOT `not_found`,
 * and the difference is what keeps the rollout safe: `/cart`, `/checkout` and
 * `/settings/general` are real screens this domain deliberately publishes no
 * metadata for, and answering `not_found` for them would have the edge serve
 * every one of them with a 404 status. `not_found` is reserved for an address
 * that matched a live pattern and named a thing that does not exist — the one
 * case where a 404 is the truth a crawler needs.
 */
export async function resolveSeoUrl(request: ResolveSeoRequest): Promise<SeoResolution> {
  return (await diagnoseSeoUrl(request)).resolution;
}

/**
 * The same resolution, with the verdict the public entry point drops.
 *
 * ONE code path, not a second implementation: `resolveSeoUrl` is a projection
 * of this. An operator asking "why is this page not indexed" and a crawler
 * being told `noindex` are therefore answers to the same computation, which is
 * the only arrangement in which the answer is worth anything.
 */
export async function diagnoseSeoUrl(request: ResolveSeoRequest): Promise<SeoDiagnosis> {
  const matched = matchPublicRoute(request.pathname);
  if (!matched) return { resolution: { outcome: 'no_document' } };

  const { route, handle } = matched;
  const carriedQuery = carryQueryAcrossRedirect(request.query);

  const routeRedirect = resolveRouteRedirect(route.id, handle, carriedQuery);
  if (routeRedirect) return { resolution: { outcome: 'redirect', redirect: routeRedirect } };

  // A reserved pattern with no screen behind it. Composing a title and a
  // canonical tag for an address that renders "This screen does not exist" is
  // worse than answering nothing — and `no_document` rather than `not_found`
  // because the day the screen ships is a registry edit, not an edge change.
  if (route.availability !== 'live') {
    // A reserved pattern has no page, so it has no verdict either — but the
    // POLICY still has an answer about it, and an operator asking why nothing
    // is served deserves the named reason rather than silence.
    return {
      resolution: { outcome: 'no_document' },
      indexability: { outcome: 'refused', reason: 'route_not_live' },
    };
  }

  const resolver = ROUTE_RESOLVERS[route.id];
  // A route this domain publishes no document for. The shell is served exactly
  // as it is today — `no_document`, never `not_found`, because the page is real
  // and only its metadata is absent.
  if (resolver === null) return { resolution: { outcome: 'no_document' } };
  return resolver({ handle: handle ?? '', request, origin: config.web.origin });
}

/** Everything a per-route resolver is given. */
interface RouteResolverInput {
  /** The route's single dynamic segment, decoded. Empty on a static route. */
  readonly handle: string;
  readonly request: ResolveSeoRequest;
  readonly origin: string;
}

type RouteResolver = (input: RouteResolverInput) => Promise<SeoDiagnosis> | SeoDiagnosis;

/**
 * Which routes this domain publishes a document for — a TABLE, not a `switch`.
 *
 * A switch answers "what do I do for this route" and cannot answer "which
 * routes do I serve at all". That second question is the one #256 turned out to
 * need: `sitemap.service.ts` has to know, before it reads a single row, whether
 * a collection's pages will carry any metadata — and with the answer buried in
 * control flow the only way to find out was to call the resolver, which needs a
 * database and an entity that may not exist.
 *
 * `null` is a DECISION and every one is explained where it sits. The table is
 * total over `PublicRouteId`, so a new route cannot be added without stating
 * which it is — the property the switch also had, kept.
 */
const ROUTE_RESOLVERS: Readonly<Record<PublicRouteId, RouteResolver | null>> = Object.freeze({
  home: ({ origin }) => resolveHome(origin),
  canonical_product: ({ handle, request, origin }) =>
    resolveCanonicalProduct(handle, request, origin),
  legacy_listing: ({ handle, request, origin }) => resolveLegacyListing(handle, request, origin),
  native_store: ({ handle, origin }) => resolveNativeStore(handle, origin),
  merchant: ({ handle, request, origin }) => resolveMerchant(handle, request, origin),
  brand: ({ handle, request, origin }) => resolveBrandPage(handle, request, origin),
  product_family: ({ handle, request, origin }) => resolveFamilyPage(handle, request, origin),
  /**
   * A seller page is a person whose identity Oxy owns, and #92 derives its
   * visibility PER REQUEST from Oxy's own privacy and trust state. A title
   * composed here would either duplicate that decision or outlive it — and a
   * search result for an account that later goes private is not something a
   * later read can withdraw.
   */
  seller: null,
  category_browse: ({ handle, request, origin }) => resolveCategoryPage(handle, request, origin),
  category_index: ({ origin }) => resolveCategoryIndex(origin),
  deals: ({ origin }) => resolveDealsPage(origin),
  price_tracker: ({ origin }) => resolvePriceTracker(origin),
  brand_index: ({ origin }) => resolveBrandIndex(origin),
  store_index: ({ origin }) => resolveStoreIndex(origin),
  second_hand: ({ origin }) => resolveSecondHandHub(origin),
  second_hand_category: ({ handle, request, origin }) =>
    resolveSecondHandCategory(handle, request, origin),
  /** Reserved patterns: `planned` and `redirect_only` are answered above. */
  native_store_legacy: null,
});

/**
 * Does this domain publish a server-rendered document for this route?
 *
 * Read by `sitemap.service.ts` before it opens a collection. A sitemap entry is
 * an invitation to crawl a URL, and a URL this domain serves no metadata for is
 * a bare SPA shell with the generic title, the generic canonical and no
 * `noindex` — a thin duplicate advertised by the very policy built to refuse
 * one. That is #256, and this function is what makes it unrepresentable.
 */
export function routeServesDocument(routeId: PublicRouteId): boolean {
  return ROUTE_RESOLVERS[routeId] !== null;
}

/**
 * The home page (SEO M4): the static front page plus the crawlable links that
 * make the catalogue reachable from it — every top-level category, the hubs, and
 * a selection of real products.
 *
 * The HEAD and the prose stay the Worker's own (`public/_seo.js`: the richer
 * Organization/WebSite/SoftwareApplication graph and the app's own copy); this
 * supplies the `sectionsOnly` body it appends, so the front page carries plain
 * `<a href>` to everything a crawler should reach within a click or two.
 */
async function resolveHome(origin: string): Promise<SeoDiagnosis> {
  const db = getDb();
  const [topLevel, featured] = await Promise.all([
    listTopLevelCategories(db),
    listFeaturedProducts(db, HOME_PRODUCT_LIMIT),
  ]);
  const hubLinks: SeoBodyLink[] = [
    { name: 'Explore every category', path: buildRoutePath('category_index') },
    { name: 'Brands', path: buildRoutePath('brand_index') },
    { name: 'Shops', path: buildRoutePath('store_index') },
    { name: 'Second-hand', path: buildRoutePath('second_hand') },
    { name: 'Price tracker', path: buildRoutePath('price_tracker') },
    { name: 'Deals', path: buildRoutePath('deals') },
  ];
  const sections: SeoBodySection[] = [
    { id: 'browse', heading: 'Browse Mercaria', links: hubLinks },
    ...(topLevel.length === 0
      ? []
      : [{ id: 'categories', heading: 'Categories', links: categoryLinks(topLevel) }]),
    ...(featured.length === 0
      ? []
      : [{ id: 'featured', heading: 'Products to compare', links: productLinks(featured) }]),
  ];
  const facts: SeoVisibleFacts = {
    ...homeFacts(HOME_TAGLINE),
    documentTitle: HOME_TITLE,
    sections,
    sectionsOnly: true,
  };
  const verdict = decideIndexability({
    routeAvailability: 'live',
    // The front page is always indexable. It is not catalogue inventory, the
    // static page the worker serves with no API is already `index`, and the
    // rollout levers govern the CATALOGUE: switching a lever must never make
    // the home page flip to `noindex` on the way to (or back from) the
    // catalogue being published.
    indexingPermitted: true,
    identity: 'canonical',
    moderation: 'clear',
    inventory: 'real',
    sourceIndexRight: 'granted',
    content: 'sufficient',
    offerInformation: 'not_applicable',
    locale: 'complete',
    filterUniqueness: 'not_a_filter_page',
  });
  return {
    resolution: {
      outcome: 'document',
      document: composeDocument({
        routeId: 'home',
        facts,
        canonicalUrl: buildCanonicalUrl(origin, buildRoutePath('home')),
        origin,
        indexability: verdict,
      }),
    },
    indexability: verdict,
  };
}

/** How many products the front page links to. */
const HOME_PRODUCT_LIMIT = 12;

/** The home page's `<title>` (it includes price comparison; `WebSite.name` stays "Mercaria"). */
const HOME_TITLE = 'Mercaria — compare prices, buy new and secondhand';

/**
 * `/explore` — the taxonomy index hub.
 *
 * Static facts and the home page's indexability inputs, for the home page's
 * reasons. It reads NOTHING: the categories it links to are fetched by the
 * screen, and a document composed from a tree read here would be a second copy
 * of the taxonomy that goes stale where staleness is invisible.
 *
 * `indexingPermittedFor(null)` — the hub belongs to no single category, so a
 * `canary` withholds it, exactly as it withholds the front page. A canary that
 * published the whole taxonomy would not be a canary.
 */
async function resolveCategoryIndex(origin: string): Promise<SeoDiagnosis> {
  const tree = categoryTreeSections(await listAllPublishedCategories(getDb()));
  const facts: SeoVisibleFacts = {
    ...categoryIndexFacts(CATEGORY_INDEX_TITLE, CATEGORY_INDEX_DESCRIPTION),
    sections: tree.sections,
    itemList: tree.itemList,
  };
  const verdict = decideIndexability({
    routeAvailability: 'live',
    indexingPermitted: indexingPermittedFor(null),
    identity: 'canonical',
    moderation: 'clear',
    inventory: 'real',
    sourceIndexRight: 'granted',
    content: assessCatalogueContent(CATEGORY_INDEX_TITLE, tree.itemList.length, 1),
    offerInformation: 'not_applicable',
    locale: 'complete',
    filterUniqueness: 'not_a_filter_page',
  });
  return {
    resolution: {
      outcome: 'document',
      document: composeDocument({
        routeId: 'category_index',
        facts,
        canonicalUrl: buildCanonicalUrl(origin, buildRoutePath('category_index')),
        origin,
        indexability: verdict,
      }),
    },
    indexability: verdict,
  };
}

/** The brand directory's title and description. */
const BRAND_INDEX_TITLE = 'Brands';
const BRAND_INDEX_DESCRIPTION =
  'Every brand on Mercaria with products to compare, each with every seller’s price on one page.';

/** The shop directory's title and description. */
const STORE_INDEX_TITLE = 'Shops';
const STORE_INDEX_DESCRIPTION =
  'The shops selling on Mercaria: new items from shops, each with its current stock.';

/** A directory page (SEO M4): a title, a sentence and a list of links, judged by its list. */
function directoryDiagnosis(input: {
  readonly routeId: 'brand_index' | 'store_index';
  readonly title: string;
  readonly description: string;
  readonly heading: string;
  readonly links: readonly SeoBodyLink[];
  readonly origin: string;
}): SeoDiagnosis {
  const facts: SeoVisibleFacts = {
    title: input.title,
    description: input.description,
    imageUrls: [],
    breadcrumbs: [
      { name: 'Home', path: buildRoutePath('home') },
      { name: input.title, path: buildRoutePath(input.routeId) },
    ],
    entityName: input.title,
    gtins: [],
    offers: [],
    variantNames: [],
    sections:
      input.links.length === 0
        ? [{ id: 'list', heading: input.heading, paragraphs: ['Nothing is listed here yet.'] }]
        : [{ id: 'list', heading: input.heading, links: input.links }],
    itemList: input.links,
  };
  const verdict = decideIndexability({
    routeAvailability: 'live',
    indexingPermitted: indexingPermittedFor(null),
    identity: 'canonical',
    moderation: 'clear',
    inventory: 'real',
    sourceIndexRight: 'granted',
    content: assessCatalogueContent(input.title, input.links.length, 1),
    offerInformation: 'not_applicable',
    locale: 'complete',
    filterUniqueness: 'not_a_filter_page',
  });
  return {
    resolution: {
      outcome: 'document',
      document: composeDocument({
        routeId: input.routeId,
        facts,
        canonicalUrl: buildCanonicalUrl(input.origin, buildRoutePath(input.routeId)),
        origin: input.origin,
        indexability: verdict,
      }),
    },
    indexability: verdict,
  };
}

/** `/brands` — brands with enough real products to have a page of their own. */
async function resolveBrandIndex(origin: string): Promise<SeoDiagnosis> {
  const { entries } = await readBrandDirectory();
  return directoryDiagnosis({
    routeId: 'brand_index',
    title: BRAND_INDEX_TITLE,
    description: BRAND_INDEX_DESCRIPTION,
    heading: 'All brands',
    links: entries.map((entry) => ({
      name: entry.name,
      path: buildRoutePath('brand', entry.slug),
      note: `${entry.count} products`,
    })),
    origin,
  });
}

/** `/stores` — active, real shops with at least two real listings. */
async function resolveStoreIndex(origin: string): Promise<SeoDiagnosis> {
  const { entries } = await readStoreDirectory();
  return directoryDiagnosis({
    routeId: 'store_index',
    title: STORE_INDEX_TITLE,
    description: STORE_INDEX_DESCRIPTION,
    heading: 'All shops',
    links: entries.map((entry) => ({
      name: entry.name,
      path: buildRoutePath('native_store', entry.slug),
      note: `${entry.count} items`,
    })),
    origin,
  });
}

/**
 * `/deals` — one `store-offer` section per store with a live automatic
 * discount.
 *
 * Static facts and `resolveCategoryIndex`'s own indexability inputs, for the
 * same reasons: it reads NOTHING (which stores currently discount is fetched
 * by the screen from `GET /discovery/feed?scope=deals`, and composing that
 * list again here would be a second copy that goes stale exactly where
 * staleness is invisible), and `indexingPermittedFor(null)` because the hub
 * belongs to no single category — a canary that published every current
 * discount would not be a canary.
 */
function resolveDealsPage(origin: string): SeoDiagnosis {
  const facts = dealsFacts(DEALS_TITLE, DEALS_DESCRIPTION);
  const verdict = decideIndexability({
    routeAvailability: 'live',
    indexingPermitted: indexingPermittedFor(null),
    identity: 'canonical',
    moderation: 'clear',
    inventory: 'real',
    sourceIndexRight: 'granted',
    content: 'sufficient',
    offerInformation: 'not_applicable',
    locale: 'complete',
    filterUniqueness: 'not_a_filter_page',
  });
  return {
    resolution: {
      outcome: 'document',
      document: composeDocument({
        routeId: 'deals',
        facts,
        canonicalUrl: buildCanonicalUrl(origin, buildRoutePath('deals')),
        origin,
        indexability: verdict,
      }),
    },
    indexability: verdict,
  };
}

/** The price tracker hub's title and description. English and static, like the other hubs. */
const PRICE_TRACKER_TITLE = 'Price tracker';
const PRICE_TRACKER_DESCRIPTION =
  'Mercaria records the price each seller publishes and keeps the history. Only observed prices are shown; days without an observation are gaps, never estimates.';

/**
 * `/price-tracker` — judged by what it lists.
 *
 * A hub of tracked products is a result only while it has products to link to,
 * so it is judged like a brand or a shelf (`assessCatalogueContent` over the
 * tracked products): with fewer than two recorded products it says so to a
 * shopper and `noindex` to a crawler.
 */
async function resolvePriceTracker(origin: string): Promise<SeoDiagnosis> {
  const read = await readPriceTracker();
  const facts = priceTrackerFacts(read, PRICE_TRACKER_TITLE, PRICE_TRACKER_DESCRIPTION);
  const verdict = decideIndexability({
    routeAvailability: 'live',
    indexingPermitted: indexingPermittedFor(null),
    identity: 'canonical',
    moderation: 'clear',
    inventory: 'real',
    sourceIndexRight: 'granted',
    content: assessCatalogueContent(PRICE_TRACKER_TITLE, read.tracked.length),
    offerInformation: 'not_applicable',
    locale: 'complete',
    filterUniqueness: 'not_a_filter_page',
  });
  return {
    resolution: {
      outcome: 'document',
      document: composeDocument({
        routeId: 'price_tracker',
        facts,
        canonicalUrl: buildCanonicalUrl(origin, buildRoutePath('price_tracker')),
        origin,
        indexability: verdict,
      }),
    },
    indexability: verdict,
  };
}

/** `/p/:handle`. */
async function resolveCanonicalProduct(
  handle: string,
  request: ResolveSeoRequest,
  origin: string,
): Promise<SeoDiagnosis> {
  if (config.canonicalRollout.reads !== 'on' || !config.canonicalRollout.publicRoutesEnabled) {
    // The storefront's own read answers 404 in these states, so the page a
    // crawler would land on does not exist either.
    return { resolution: { outcome: 'not_found' } };
  }

  const result = await readCanonicalProductPage({
    handle,
    comparisonCurrency: CRAWLER_CURRENCY,
    limit: config.pagination.defaultPageSize,
    offerComparisonPermitted: resolveOfferComparisonMode() === 'on',
  });
  if (result === undefined) return { resolution: { outcome: 'not_found' } };

  const page = result.page;
  const product = page.product;
  const carriedQuery = carryQueryAcrossRedirect(request.query);

  // A merged tombstone's handle, or an address that named the product by id.
  // Both are permanent facts about identity, so both are a 301 — and the reason
  // differs because an operator reading a redirect log needs to tell "somebody
  // linked the id" from "this product was merged away".
  if (handle !== product.slug) {
    const reason = handle === product.id ? 'canonical_spelling' : 'merged';
    return {
      resolution: {
        outcome: 'redirect',
        redirect: buildIdentityRedirect(
          buildRoutePath('canonical_product', product.slug),
          carriedQuery,
          reason,
        ),
      },
    };
  }

  const db = getDb();
  const now = new Date();
  const brand = await readBrand(product.brandId);

  // An offer projected from a demo listing or a demo store is never part of what
  // a crawler is told (SEO M1): the page may show it, the facts may not — and it
  // is dropped BEFORE the title, the snippet and every bound are composed.
  const demoOfferIds = page.offers.available
    ? await findDemoOfferIds(
        db,
        page.offers.rows.map((row) => row.offer.id),
      )
    : new Set<string>();

  const merchantIds = page.offers.available
    ? page.offers.rows.flatMap((row) =>
        row.seller.kind === 'merchant' ? [row.seller.merchantId] : [],
      )
    : [];
  const [categoryTrail, specifications, history, related, storeHandles, usedListings] =
    await Promise.all([
      readCategoryTrail(product.categoryId),
      readProductSpecifications(product.id),
      readProductHistory(product.id, now),
      listRelatedProductsForSeo(db, {
        productId: product.id,
        ...(product.categoryId === undefined ? {} : { categoryId: product.categoryId }),
        ...(product.brandId === undefined ? {} : { brandId: product.brandId }),
        limit: RELATED_PRODUCT_LIMIT,
      }),
      findNativeStoreHandlesForMerchants(db, merchantIds),
      listSecondHandListingsForProduct(db, { productId: product.id, limit: RELATED_PRODUCT_LIMIT }),
    ]);

  const relatedSection = buildRelatedSection(
    related.map((entry) => ({
      name: entry.name,
      path: buildRoutePath('canonical_product', entry.slug),
    })),
  );
  const usedSection: SeoBodySection | undefined =
    usedListings.length === 0
      ? undefined
      : {
          id: 'second-hand',
          heading: 'Second-hand and refurbished listings',
          links: listingLinks(usedListings),
        };
  const sections = [
    // `undefined` means the read FAILED, and the section is omitted rather than
    // saying "no price history" about a product we could not look up.
    ...(history === undefined ? [] : buildHistorySections(history.groups, history.period)),
    ...(usedSection === undefined ? [] : [usedSection]),
    ...(relatedSection === undefined ? [] : [relatedSection]),
  ];

  const facts = productPageFacts(page, brand, {
    categoryTrail,
    specifications,
    sections,
    excludeOfferIds: demoOfferIds,
    storeHandleByMerchantId: storeHandles,
    ...(history === undefined || firstRecordedDay(history.groups) === undefined
      ? {}
      : { historySince: firstRecordedDay(history.groups) }),
  });
  const seoFacts = await findProductSeoFacts(db, product.id);

  // A DISCONTINUED product keeps its page only while it still tells a shopper
  // something: a current offer, or a price recorded in the history window. Past
  // that it is permanently gone — 410, not a redirect to the home page (there is
  // no modelled successor to send it to) and not a 200 shell of nothing.
  const hasRecordedHistory = (history?.groups ?? []).some((group) => group.points.length > 0);
  if (
    product.status === 'discontinued' &&
    facts.offers.length === 0 &&
    history !== undefined &&
    !hasRecordedHistory
  ) {
    return { resolution: { outcome: 'gone' } };
  }

  const verdict = decideIndexability({
    routeAvailability: 'live',
    indexingPermitted: indexingPermittedFor(product.categoryId ?? null),
    identity: 'canonical',
    // `discontinued` is a lifecycle fact, not a moderation one: a discontinued
    // product that still has offers or recorded history is an informative page
    // (and is still judged on content and offers below).
    moderation:
      product.status === 'active' || product.status === 'discontinued' ? 'clear' : 'suppressed',
    inventory: seoFacts?.isDemo === true ? 'demo' : 'real',
    sourceIndexRight: seoFacts?.indexRightGranted === false ? 'withheld' : 'granted',
    content: assessVisibleContent(facts),
    offerInformation: productOfferInformation(facts.offers.length),
    locale: 'complete',
    filterUniqueness: 'not_a_filter_page',
  });

  return {
    resolution: {
      outcome: 'document',
      document: composeDocument({
        routeId: 'canonical_product',
        facts,
        canonicalUrl: buildCanonicalUrl(
          origin,
          buildRoutePath('canonical_product', product.slug),
          canonicalQueryOf('canonical_product', request.query),
        ),
        origin,
        indexability: verdict,
      }),
    },
    indexability: verdict,
  };
}

/**
 * Offers now, or offers once.
 *
 * `historical` rather than `none` for a product with no current offer, and the
 * distinction is #75 policy rule 3's own: a real product with identity, images
 * and identifiers is worth a result even between sellers, and #78 keeps the
 * price history that makes the page useful. `none` is reserved for a page that
 * has never had commercial information at all, which today no product reaches —
 * the branch exists so the policy asks the question rather than assuming it.
 */
function productOfferInformation(offerCount: number): SeoOfferInformation {
  return offerCount > 0 ? 'current' : 'historical';
}

/** The second-hand hub's title and description. */
const SECOND_HAND_TITLE = 'Second-hand';
const SECOND_HAND_DESCRIPTION =
  'Second-hand and refurbished items from people and shops on Mercaria, each with its own photos, condition and price.';

/** A second-hand page (SEO M6/M7): a unique title and H1, judged from five listings. */
function secondHandDiagnosis(input: {
  readonly routeId: 'second_hand' | 'second_hand_category';
  readonly path: string;
  readonly title: string;
  readonly description: string;
  readonly read: SecondHandRead;
  readonly crumbs: readonly { readonly name: string; readonly path: string }[];
  readonly origin: string;
}): SeoDiagnosis {
  const { sections, itemList } = secondHandSections(input.read);
  const facts: SeoVisibleFacts = {
    title: input.title,
    description: input.description,
    imageUrls: [],
    breadcrumbs: [{ name: 'Home', path: buildRoutePath('home') }, ...input.crumbs],
    entityName: input.title,
    gtins: [],
    offers: [],
    variantNames: [],
    sections,
    itemList,
  };
  const verdict = decideIndexability({
    routeAvailability: 'live',
    indexingPermitted: indexingPermittedFor(null),
    identity: 'canonical',
    moderation: 'clear',
    inventory: 'real',
    sourceIndexRight: 'granted',
    content: assessCatalogueContent(input.title, input.read.total, MIN_SECOND_HAND_ENTRIES),
    offerInformation: 'not_applicable',
    locale: 'complete',
    // A single category of second-hand listings is an APPROVED single-facet
    // landing with its own title and H1 — the one kind of filtered set that is
    // indexable at all (SEO M7).
    filterUniqueness: input.routeId === 'second_hand_category' ? 'unique' : 'not_a_filter_page',
  });
  return {
    resolution: {
      outcome: 'document',
      document: composeDocument({
        routeId: input.routeId,
        facts,
        canonicalUrl: buildCanonicalUrl(input.origin, input.path),
        origin: input.origin,
        indexability: verdict,
      }),
    },
    indexability: verdict,
  };
}

/** `/second-hand` — the hub. */
async function resolveSecondHandHub(origin: string): Promise<SeoDiagnosis> {
  const read = await readSecondHand();
  return secondHandDiagnosis({
    routeId: 'second_hand',
    path: buildRoutePath('second_hand'),
    title: SECOND_HAND_TITLE,
    description: SECOND_HAND_DESCRIPTION,
    read,
    crumbs: [{ name: SECOND_HAND_TITLE, path: buildRoutePath('second_hand') }],
    origin,
  });
}

/** `/second-hand/:handle` — one category of second-hand listings. */
async function resolveSecondHandCategory(
  handle: string,
  request: ResolveSeoRequest,
  origin: string,
): Promise<SeoDiagnosis> {
  const category = await findCategorySeoRow(getDb(), handle);
  if (!category || category.lifecycle !== 'published' || !category.isActive) {
    return { resolution: { outcome: 'not_found' } };
  }
  if (handle !== category.slug) {
    return {
      resolution: {
        outcome: 'redirect',
        redirect: buildIdentityRedirect(
          buildRoutePath('second_hand_category', category.slug),
          carryQueryAcrossRedirect(request.query),
          'canonical_spelling',
        ),
      },
    };
  }
  const read = await readSecondHand({ slug: category.slug, name: category.name });
  const title = `Second-hand ${category.name}`;
  return secondHandDiagnosis({
    routeId: 'second_hand_category',
    path: buildRoutePath('second_hand_category', category.slug),
    title,
    description: `Second-hand ${category.name} on Mercaria: ${read.total} listings from people and shops, each with its own photos, condition and price.`,
    read,
    crumbs: [
      { name: SECOND_HAND_TITLE, path: buildRoutePath('second_hand') },
      { name: title, path: buildRoutePath('second_hand_category', category.slug) },
    ],
    origin,
  });
}

/**
 * `/products/:id` — the native listing detail, and what becomes of it (SEO M6).
 *
 * ## Four lifecycles, four answers
 *
 *  - **Live** — 200, with its own page. A SECOND-HAND listing (used, refurbished,
 *    for parts) is SELF-canonical: it has its own photos, condition, defects and
 *    asking price, so pointing it at the product would throw those away. A NEW
 *    interchangeable listing attached to a canonical product still points
 *    `rel=canonical` at the product. An unmatched one is self-canonical too.
 *  - **Sold, removed or expired** — off every list at once, and the address
 *    answers where the thing went: a 301 to the canonical product it is an
 *    instance of (when that product is itself indexable), else to the SAME
 *    seller's exact replacement listing, else **410 Gone**. Never the home page,
 *    never a generic category. Relisting the same record restores the URL.
 *  - **Draft or restricted** — never public, never indexed and never confirmed:
 *    a 404, because a 410 would announce that something existed.
 *  - **Demo** — `noindex` (M1), self-canonical.
 *
 * The buyer's and the seller's own order pages are unaffected: they render their
 * order's own data, not this URL, which is what answers the historical-order
 * concern `docs/seo.md` documents.
 */
async function resolveLegacyListing(
  id: string,
  request: ResolveSeoRequest,
  origin: string,
): Promise<SeoDiagnosis> {
  const row = await findListingById(id);
  if (!row) return { resolution: { outcome: 'not_found' } };

  const lifecycle = listingLifecycle(row, new Date());
  if (lifecycle === 'hidden') return { resolution: { outcome: 'not_found' } };
  if (lifecycle !== 'live') return removedListing(row, request);

  const [listing] = await hydrateListings([row]);
  if (listing === undefined) return { resolution: { outcome: 'not_found' } };

  const db = getDb();
  const canonicalProductId = await productIdForListing(row.id);
  const product =
    canonicalProductId === null ? undefined : await getPublicCanonicalProduct(canonicalProductId);
  const isDemo = (await findListingIsDemo(db, row.id)) === true;
  const isSecondHand = SECOND_HAND_CONDITION_KEYS.includes(listing.itemCondition.key);
  // The canonical tag: a new listing that IS a product's instance consolidates
  // into it; a second-hand one keeps its own address, and so does demo data (a
  // `noindex` beside a cross-page canonical is a contradiction).
  const consolidates = product !== undefined && !isSecondHand && !isDemo;

  const categoryTrail = await readCategoryTrailBySlug(listing.category);
  const facts = listingPageFacts(listing, {
    categoryTrail,
    ...(product === undefined ? {} : { product: { slug: product.slug, name: product.name } }),
  });

  const canonicalUrl = consolidates
    ? buildCanonicalUrl(origin, buildRoutePath('canonical_product', product.slug))
    : buildCanonicalUrl(origin, buildRoutePath('legacy_listing', row.id));

  const verdict = decideIndexability({
    routeAvailability: 'live',
    // A listing's category is a slug on the listing itself rather than a
    // canonical category id, so a canary keyed on categories withholds it. That
    // is the fail-closed direction and it is what a canary is for.
    indexingPermitted: indexingPermittedFor(null),
    identity: 'canonical',
    moderation: 'clear',
    inventory: isDemo ? 'demo' : 'real',
    sourceIndexRight: 'granted',
    // A self-canonical listing is judged by its own page: a description of its
    // own, a real photo and a real asking price. One that consolidates into a
    // product is judged like the product's own content.
    content: consolidates
      ? assessVisibleContent(facts)
      : assessListingContent({
          entityName: facts.entityName,
          descriptionLength: (facts.description ?? '').trim().length,
          imageCount: facts.imageUrls.length,
          priced: facts.offers.some((offer) => offer.price.known),
        }),
    offerInformation: 'current',
    locale: 'complete',
    filterUniqueness: 'not_a_filter_page',
  });

  return {
    resolution: {
      outcome: 'document',
      document: composeDocument({
        routeId: 'legacy_listing',
        facts,
        canonicalUrl,
        origin,
        indexability: verdict,
      }),
    },
    indexability: verdict,
  };
}

/**
 * Where a retired listing goes: the canonical product, the same seller's exact
 * replacement, or nowhere (410).
 */
async function removedListing(
  row: NonNullable<Awaited<ReturnType<typeof findListingById>>>,
  request: ResolveSeoRequest,
): Promise<SeoDiagnosis> {
  const db = getDb();
  const carried = carryQueryAcrossRedirect(request.query);

  const productId = await productIdForListing(row.id);
  if (productId !== null) {
    const product = await getPublicCanonicalProduct(productId);
    const facts = product === undefined ? undefined : await findProductSeoFacts(db, product.id);
    // Only a product that is itself a page worth landing on: active, real, and
    // with every contributing source's index right.
    if (
      product !== undefined &&
      product.status === 'active' &&
      facts !== undefined &&
      !facts.isDemo &&
      facts.indexRightGranted
    ) {
      return {
        resolution: {
          outcome: 'redirect',
          redirect: buildIdentityRedirect(
            buildRoutePath('canonical_product', product.slug),
            carried,
            'listing_removed',
          ),
        },
      };
    }
  }

  const replacementId = await findReplacementListing(db, {
    id: row.id,
    storeId: row.storeId,
    oxyUserId: row.oxyUserId,
    title: row.title,
    condition: row.condition,
  });
  if (replacementId !== undefined) {
    return {
      resolution: {
        outcome: 'redirect',
        redirect: buildIdentityRedirect(
          buildRoutePath('legacy_listing', replacementId),
          carried,
          'listing_removed',
        ),
      },
    };
  }
  return { resolution: { outcome: 'gone' } };
}

/**
 * The canonical product a listing is an instance of: the barcode identity first
 * (the same resolver `Listing.canonicalProductId` uses), then the offer graph's
 * own `native_listing_links`. `null` when neither says so.
 */
async function productIdForListing(listingId: string): Promise<string | null> {
  return (
    (await findCanonicalProductIdForListing(listingId)) ??
    (await findProductIdViaListingLinks(getDb(), listingId))
  );
}

/** The trail of a category NAMED BY SLUG (a listing carries its category's slug). */
async function readCategoryTrailBySlug(
  slug: string | undefined,
): Promise<readonly { readonly slug: string; readonly name: string }[]> {
  if (slug === undefined || slug === '') return [];
  const db = getDb();
  const category = await findCategorySeoRow(db, slug);
  if (category?.lifecycle !== 'published' || !category.isActive) return [];
  const ancestors = await listCategoryBreadcrumb(db, category.ancestorIds);
  return [...ancestors, category].map((step) => ({ slug: step.slug, name: step.name }));
}

/** `/stores/:handle` — a native Mercaria store's own storefront. */
async function resolveNativeStore(handle: string, origin: string): Promise<SeoDiagnosis> {
  const store = await findStoreByHandle(handle);
  if (!store) return { resolution: { outcome: 'not_found' } };
  // A CLOSED shop is permanently gone (410). A SUSPENDED one is excluded at once
  // and answers as though it did not exist: a crawler is never told a suspended
  // business is there, and never told why.
  if (store.status === 'closed') return { resolution: { outcome: 'gone' } };
  if (!PUBLICLY_VIEWABLE_STORE_STATUSES.includes(store.status)) {
    return { resolution: { outcome: 'not_found' } };
  }

  // A shop is judged on what it actually has for sale (SEO M2/M4), not on its
  // description and logo: a boilerplate-free storefront with stock is a result
  // and a well-dressed empty one is not.
  const db = getDb();
  const [activeListings, shopListings, shopCategories] = await Promise.all([
    countActiveListingsForStore(db, store.id),
    listStoreListings(db, { storeId: store.id, limit: HUB_ENTRY_LIMIT }),
    listStoreCategories(db, store.id),
  ]);
  const hub = shopHub({ categories: shopCategories, listings: shopListings });
  const facts = withFallbackDescription(
    {
      ...nativeStoreFacts({
        handle: store.handle,
        name: store.name,
        description: store.description,
        logoFileId: store.logoFileId,
      }),
      sections: hub.sections,
      itemList: hub.itemList,
    },
    storeDescription(store.name, activeListings),
  );

  const verdict = decideIndexability({
    routeAvailability: 'live',
    indexingPermitted: indexingPermittedFor(null),
    identity: 'canonical',
    moderation: 'clear',
    inventory: store.isDemo ? 'demo' : 'real',
    sourceIndexRight: 'granted',
    // A storefront IS its catalogue: judged by its real, non-demo active
    // listings, exactly as a brand or a merchant is.
    content: assessCatalogueContent(store.name, activeListings, MIN_SHOP_ENTRIES),
    offerInformation: 'not_applicable',
    locale: 'complete',
    filterUniqueness: 'not_a_filter_page',
  });

  return {
    resolution: {
      outcome: 'document',
      document: composeDocument({
        routeId: 'native_store',
        facts,
        canonicalUrl: buildCanonicalUrl(origin, buildRoutePath('native_store', store.handle)),
        origin,
        indexability: verdict,
      }),
    },
    indexability: verdict,
  };
}

/**
 * `/merchants/:handle` — a canonical merchant's page (#73).
 *
 * `getMerchantPublic` is the SAME read the screen's own API call makes, and it
 * already answers the two identity questions this domain needs: it refuses a
 * suppressed merchant outright, and it reports `redirectedFrom` when the
 * requested handle was a merge tombstone. So the 301 is composed from the read
 * rather than from a second traversal of the merge chain.
 *
 * A merchant page is judged by its CATALOGUE — it has no description worth
 * indexing on its own and no image at all — so `assessCatalogueContent` decides
 * whether it is worth a result, on the offer rollup #57 maintains.
 */
async function resolveMerchant(
  handle: string,
  request: ResolveSeoRequest,
  origin: string,
): Promise<SeoDiagnosis> {
  let profile: Awaited<ReturnType<typeof getMerchantPublic>>;
  try {
    profile = await getMerchantPublic(handle);
  } catch {
    // `getMerchantPublic` throws `notFound` for an absent or suppressed
    // merchant, which is the same answer this surface owes either way — a
    // suppressed merchant must not be distinguishable from one that never
    // existed.
    return { resolution: { outcome: 'not_found' } };
  }

  const merchant = profile.merchant;
  const carriedQuery = carryQueryAcrossRedirect(request.query);

  // A merge tombstone, or an address that named the merchant by id. Both are
  // permanent identity facts, and `redirectedFrom` is the read's own answer to
  // the first — this domain does not re-walk the chain.
  if (handle !== merchant.slug) {
    const reason = profile.redirectedFrom === undefined ? 'canonical_spelling' : 'merged';
    return {
      resolution: {
        outcome: 'redirect',
        redirect: buildIdentityRedirect(
          buildRoutePath('merchant', merchant.slug),
          carriedQuery,
          reason,
        ),
      },
    };
  }

  // ONE canonical URL per business (SEO M4): a merchant that IS a native Mercaria
  // shop lives at `/stores/:handle`, and this address answers a 301 to it. The
  // external-merchant page stays for merchants with no native shop.
  const db = getDb();
  const linkedStore = (await findNativeStoreHandlesForMerchants(db, [merchant.id])).get(
    merchant.id,
  );
  if (linkedStore !== undefined) {
    return {
      resolution: {
        outcome: 'redirect',
        redirect: buildIdentityRedirect(
          buildRoutePath('native_store', linkedStore),
          carriedQuery,
          'merged',
        ),
      },
    };
  }

  const [merchantProducts, productTotal] = await Promise.all([
    listMerchantProducts(db, { merchantId: merchant.id, limit: HUB_ENTRY_LIMIT }),
    countMerchantProducts(db, merchant.id),
  ]);
  const merchantList = brandHub(merchantProducts);
  const facts = withFallbackDescription(
    {
      ...merchantPageFacts({
        slug: merchant.slug,
        name: merchant.name,
        description: merchant.description,
        rating: merchant.rating,
        ratingCount: merchant.ratingCount,
      }),
      sections: merchantList.sections,
      itemList: merchantList.itemList,
    },
    merchantDescription(merchant.name, productTotal),
  );

  const verdict = decideIndexability({
    routeAvailability: 'live',
    // A merchant belongs to no category, so `canary` withholds it — the
    // fail-closed answer every uncategorised entity gets.
    indexingPermitted: indexingPermittedFor(null),
    identity: 'canonical',
    moderation: merchant.status === 'active' ? 'clear' : 'suppressed',
    inventory: 'real',
    // A merchant is Mercaria's own canonical organisation record; the products
    // beneath it carry their sources' rights on their own pages.
    sourceIndexRight: 'granted',
    content: assessCatalogueContent(merchant.name, productTotal),
    offerInformation: 'not_applicable',
    locale: 'complete',
    filterUniqueness: 'not_a_filter_page',
  });

  return {
    resolution: {
      outcome: 'document',
      document: composeDocument({
        routeId: 'merchant',
        facts,
        canonicalUrl: buildCanonicalUrl(
          origin,
          buildRoutePath('merchant', merchant.slug),
          canonicalQueryOf('merchant', request.query),
        ),
        origin,
        indexability: verdict,
      }),
    },
    indexability: verdict,
  };
}

/**
 * `/brands/:handle` — a canonical brand's page (#72), closing #256.
 *
 * `getPublicBrand` does NOT resolve a merge tombstone — unlike
 * `getPublicProductFamily` beside it, which does — so the hop is taken here,
 * explicitly, and a winner that fails to resolve answers 404 rather than
 * composing a 301 to a page that is not there. Asymmetries between two reads
 * this similar are exactly what a caller assumes away.
 */
async function resolveBrandPage(
  handle: string,
  request: ResolveSeoRequest,
  origin: string,
): Promise<SeoDiagnosis> {
  const requested = await getPublicBrand(handle);
  if (!requested || requested.status === 'suppressed') {
    return { resolution: { outcome: 'not_found' } };
  }

  let brand = requested;
  if (requested.status === 'merged') {
    const winner =
      requested.mergedIntoId === undefined
        ? undefined
        : await getPublicBrand(requested.mergedIntoId);
    if (!winner || winner.status === 'suppressed') return { resolution: { outcome: 'not_found' } };
    brand = winner;
  }

  const redirect = catalogueRedirect('brand', handle, brand.id, brand.slug, request);
  if (redirect) return redirect;

  const db = getDb();
  const [brandProducts, brandTotal] = await Promise.all([
    listBrandProducts(db, { brandId: brand.id, limit: HUB_ENTRY_LIMIT }),
    countBrandProducts(db, brand.id),
  ]);
  const brandList = brandHub(brandProducts);

  return catalogueDiagnosis({
    routeId: 'brand',
    slug: brand.slug,
    name: brand.name,
    description: brand.description,
    logoFileId: brand.logoFileId,
    entryCount: brandTotal,
    sections: brandList.sections,
    itemList: brandList.itemList,
    // A brand belongs to no category, so `canary` withholds it — the
    // fail-closed answer every uncategorised entity gets.
    categoryId: null,
    active: brand.status === 'active',
    request,
    origin,
  });
}

/**
 * `/families/:handle` — a product line's page (#72), closing #256.
 *
 * `getPublicProductFamily` resolves the merge chain itself, so a tombstone
 * arrives already pointing at its winner and the only redirect left to compose
 * is the canonical spelling.
 */
async function resolveFamilyPage(
  handle: string,
  request: ResolveSeoRequest,
  origin: string,
): Promise<SeoDiagnosis> {
  const family: ProductFamily | undefined = await getPublicProductFamily(handle);
  if (!family || family.status === 'suppressed') {
    return { resolution: { outcome: 'not_found' } };
  }

  const redirect = catalogueRedirect('product_family', handle, family.id, family.slug, request);
  if (redirect) return redirect;

  return catalogueDiagnosis({
    routeId: 'product_family',
    slug: family.slug,
    name: family.name,
    description: family.description,
    logoFileId: undefined,
    entryCount: family.productCount,
    // A family DOES carry a category, so a canary can include one — the only
    // catalogue entity of the three that can.
    categoryId: family.categoryId ?? null,
    active: family.status === 'active',
    request,
    origin,
  });
}

/**
 * `/categories/:handle` — a category landing page (#367 workstream 9).
 *
 * ## Three lifecycles, three different answers
 *
 * A `merged` category follows its successor and answers a 301, exactly as a
 * merged brand does — the merge history is what `category_redirects` exists to
 * make resolvable, and a shopper who followed an old link should land on the
 * shelf that replaced it. Every other withdrawn state answers `not_found`
 * rather than a suppressed document: a category nobody may browse into is not a
 * page with a `noindex` on it, it is an address that leads nowhere.
 *
 * `published AND is_active` is the conjunction, not either alone — the derived
 * flag and the lifecycle can disagree until `categories_is_active_derived_check`
 * lands in its `post` migration, and a page should be withheld when either says
 * withdrawn. That is `docs/navigation.md`'s rule, applied to the same rows.
 *
 * ## What judges it
 *
 * Its CATALOGUE, like a brand and a merchant: a category has no description
 * column of its own, so the only thing it can be thin on is what is filed under
 * it. The count comes from `category_slugs`, which is what the browse read
 * filters on — so the number the policy judges is the number a shopper sees.
 *
 * ## Why the canary can include one
 *
 * `indexingPermittedFor` takes the row's OWN id here. Every other catalogue
 * entity answers `null` unless it carries somebody else's category, so a
 * category is the one page class a category-scoped canary can actually name.
 */
async function resolveCategoryPage(
  handle: string,
  request: ResolveSeoRequest,
  origin: string,
): Promise<SeoDiagnosis> {
  const db = getDb();
  const requested = await findCategorySeoRow(db, handle);
  if (!requested) return { resolution: { outcome: 'not_found' } };

  let category = requested;
  if (requested.lifecycle === 'merged') {
    const winner =
      requested.mergedIntoCategoryId === null
        ? undefined
        : await findCategorySeoRow(db, requested.mergedIntoCategoryId);
    if (!winner) return { resolution: { outcome: 'not_found' } };
    category = winner;
  }

  if (category.lifecycle !== 'published' || !category.isActive) {
    return { resolution: { outcome: 'not_found' } };
  }

  if (handle !== category.slug) {
    // The same discrimination `catalogueRedirect` makes: an address naming the
    // category's OWN id is a canonical-spelling correction, and anything else
    // that resolved here came through a merge.
    const reason = handle === category.id ? 'canonical_spelling' : 'merged';
    return {
      resolution: {
        outcome: 'redirect',
        redirect: buildIdentityRedirect(
          buildRoutePath('category_browse', category.slug),
          carryQueryAcrossRedirect(request.query),
          reason,
        ),
      },
    };
  }

  const ancestors = await listCategoryBreadcrumb(db, category.ancestorIds);
  const [children, shelfProducts, shelfListings, productTotal, listingTotal] = await Promise.all([
    listChildCategories(db, category.id),
    listCategoryProducts(db, { categoryId: category.id, limit: HUB_ENTRY_LIMIT }),
    listCategoryListings(db, { categorySlug: category.slug, limit: HUB_ENTRY_LIMIT }),
    countCategoryProducts(db, category.id),
    countCategoryListings(db, category.slug),
  ]);
  const entryTotal = productTotal + listingTotal;
  // Only a subcategory with something real in it is advertised — as a link or in
  // the description. A link to an empty shelf is a dead end for a shopper and a
  // thin page for a crawler, and it must not make its parent look fuller than it is.
  const childEntryTotals = await Promise.all(
    children.map(async (child) => {
      const [childProducts, childListings] = await Promise.all([
        countCategoryProducts(db, child.id),
        countCategoryListings(db, child.slug),
      ]);
      return childProducts + childListings;
    }),
  );
  const stockedChildren = children.filter((_, index) => (childEntryTotals[index] ?? 0) > 0);
  const hub = categoryHub({
    children: stockedChildren,
    products: shelfProducts,
    listings: shelfListings,
  });
  const facts = withFallbackDescription(
    {
      ...categoryPageFacts({
        slug: category.slug,
        name: category.name,
        ancestors: ancestors.map((step) => ({ slug: step.slug, name: step.name })),
      }),
      sections: hub.sections,
      itemList: hub.itemList,
    },
    categoryDescription(
      category.name,
      entryTotal,
      stockedChildren.map((child) => child.name),
    ),
  );

  const verdict = decideIndexability({
    routeAvailability: 'live',
    indexingPermitted: indexingPermittedFor(category.id),
    identity: 'canonical',
    moderation: 'clear',
    inventory: 'real',
    sourceIndexRight: 'granted',
    content: assessCatalogueContent(category.name, entryTotal),
    offerInformation: 'not_applicable',
    locale: 'complete',
    // A bare `/categories/:handle` is the shelf itself. #75's filter-uniqueness
    // rule is about the FILTERED variants of it, and `canonicalQueryOf` already
    // strips every non-canonical parameter out of the URL below — so what this
    // document is canonical for is the unfiltered shelf, whatever the shopper
    // arrived with.
    filterUniqueness: 'not_a_filter_page',
  });

  return {
    resolution: {
      outcome: 'document',
      document: composeDocument({
        routeId: 'category_browse',
        facts,
        canonicalUrl: buildCanonicalUrl(
          origin,
          buildRoutePath('category_browse', category.slug),
          canonicalQueryOf('category_browse', request.query),
        ),
        origin,
        indexability: verdict,
      }),
    },
    indexability: verdict,
  };
}

/**
 * The 301 a catalogue page owes when the address was not the canonical one.
 *
 * The reason is discriminated the way `resolveCanonicalProduct` already does
 * it: an address naming the entity's OWN id is a canonical-spelling correction,
 * and anything else that resolved here — a tombstone's id or its slug — came
 * through a merge. Comparing against the SLUG cannot tell them apart, because
 * by this point the handle differs from the slug in both cases.
 */
function catalogueRedirect(
  routeId: 'brand' | 'product_family',
  handle: string,
  entityId: string,
  slug: string,
  request: ResolveSeoRequest,
): SeoDiagnosis | undefined {
  if (handle === slug) return undefined;
  const reason = handle === entityId ? 'canonical_spelling' : 'merged';
  return {
    resolution: {
      outcome: 'redirect',
      redirect: buildIdentityRedirect(
        buildRoutePath(routeId, slug),
        carryQueryAcrossRedirect(request.query),
        reason,
      ),
    },
  };
}

/** Everything a brand and a family answer identically. */
interface CatalogueDiagnosisInput {
  readonly routeId: 'brand' | 'product_family';
  readonly slug: string;
  readonly name: string;
  readonly description: string | undefined;
  readonly logoFileId: string | undefined;
  readonly entryCount: number;
  readonly categoryId: string | null;
  readonly active: boolean;
  /** The hub's listed entries, as crawlable links. */
  readonly sections?: readonly SeoBodySection[];
  readonly itemList?: readonly SeoBodyLink[];
  readonly request: ResolveSeoRequest;
  readonly origin: string;
}

/**
 * Compose a catalogue entity's document.
 *
 * Judged by its CATALOGUE, like a merchant: neither page has a description
 * worth indexing on its own, and a brand with one product duplicates that
 * product's own page — which is #75 policy rule 8 arriving through a different
 * door.
 */
function catalogueDiagnosis(input: CatalogueDiagnosisInput): SeoDiagnosis {
  const facts = withFallbackDescription(
    {
      ...catalogueEntityFacts({
        routeId: input.routeId,
        slug: input.slug,
        name: input.name,
        description: input.description,
        logoFileId: input.logoFileId,
      }),
      ...(input.sections === undefined ? {} : { sections: input.sections }),
      ...(input.itemList === undefined ? {} : { itemList: input.itemList }),
    },
    input.routeId === 'brand'
      ? brandDescription(input.name, input.entryCount)
      : familyDescription(input.name, input.entryCount),
  );

  const verdict = decideIndexability({
    routeAvailability: 'live',
    indexingPermitted: indexingPermittedFor(input.categoryId),
    identity: 'canonical',
    moderation: input.active ? 'clear' : 'suppressed',
    inventory: 'real',
    // Mercaria's own canonical record; the products beneath it carry their
    // sources' rights on their own pages.
    sourceIndexRight: 'granted',
    content: assessCatalogueContent(input.name, input.entryCount),
    offerInformation: 'not_applicable',
    locale: 'complete',
    filterUniqueness: 'not_a_filter_page',
  });

  return {
    resolution: {
      outcome: 'document',
      document: composeDocument({
        routeId: input.routeId,
        facts,
        canonicalUrl: buildCanonicalUrl(
          input.origin,
          buildRoutePath(input.routeId, input.slug),
          canonicalQueryOf(input.routeId, input.request.query),
        ),
        origin: input.origin,
        indexability: verdict,
      }),
    },
    indexability: verdict,
  };
}

/** The product's brand, when it has one and the read resolves. */
async function readBrand(brandId: string | undefined): Promise<Brand | undefined> {
  if (brandId === undefined) return undefined;
  return getPublicBrand(brandId);
}

/** How many related products a product page links to. */
const RELATED_PRODUCT_LIMIT = 8;

/**
 * The trail of a product's category, root first and INCLUDING the category
 * itself — only for a category that is published and active, because a crumb to
 * a withdrawn shelf is a link to a 404.
 */
async function readCategoryTrail(
  categoryId: string | undefined,
): Promise<readonly { readonly slug: string; readonly name: string }[]> {
  if (categoryId === undefined) return [];
  const db = getDb();
  const category = await findCategorySeoRow(db, categoryId);
  if (!category || category.lifecycle !== 'published' || !category.isActive) return [];
  const ancestors = await listCategoryBreadcrumb(db, category.ancestorIds);
  return [...ancestors, category].map((step) => ({ slug: step.slug, name: step.name }));
}

/** One canonical product's slug, for the legacy listing's canonical tag. */
async function readProductSlug(productId: string): Promise<string | undefined> {
  const product = await getPublicCanonicalProduct(productId);
  return product?.slug;
}
