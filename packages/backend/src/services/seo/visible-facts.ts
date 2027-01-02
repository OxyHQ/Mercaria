/**
 * Projecting a page into {@link SeoVisibleFacts} (#75 §"Structured data": "emit
 * only facts visible on the page").
 *
 * ## This is where parity is EARNED
 *
 * `document.ts` and `structured-data.ts` cannot reach a repository; everything
 * they emit comes through here. So the correctness question for the whole
 * domain reduces to one: does each projector below read the same value the
 * storefront renders? For the canonical product page the answer is
 * structural — it takes the composed {@link CanonicalProductPage}, which is the
 * literal response `/product-page/:idOrSlug` serves and the screen consumes.
 * For the others it is the same public read the screen's own API call makes.
 *
 * ## An offer with no price AND no destination is not emitted
 *
 * `SeoOfferCheckout` says where the purchase happens, and for some rows Mercaria
 * cannot: a native offer whose checkout verdict currently refuses, or an
 * external offer whose source published no destination at all. Such a row is
 * still described when it carries a PRICE — the price is a fact the page shows,
 * and the offer is emitted with no purchase address rather than with a guess.
 * (These were once dropped wholesale, which left every product whose only offer
 * is an informational price — a card-market quote, say — with no visible price
 * and no `Offer` in its structured data.) A row with neither a price nor a
 * destination has nothing true to say and is OMITTED.
 *
 * The facts may hold LESS than the page shows, never more.
 * `seo-visible-facts.test.ts` pins both directions.
 */

import type {
  Brand,
  CanonicalProduct,
  CanonicalProductPage,
  Listing,
  ProductPageOfferRow,
  ProductPageSeller,
  SeoBodySection,
  SeoBreadcrumb,
  SeoOfferAvailability,
  SeoOfferCheckout,
  SeoOfferPrice,
  SeoVisibleFacts,
  SeoVisibleOffer,
} from '@mercaria/shared-types';
import type { OfferAvailability } from '@mercaria/shared-types';
import { resolveMedia } from '../catalog-hydration.service.js';
import { CURRENCY_PRECISION } from '@mercaria/shared-types';
import type { CurrencyCode } from '@mercaria/shared-types';
import {
  productDocumentTitle,
  productMetaDescription,
  currentPricedOffers,
} from './product-copy.js';
import { buildRoutePath, routeIsLive } from './routes.js';
import { formatSchemaPrice } from './structured-data.js';

/** Does Mercaria know this currency's minor-unit precision? */
function isKnownCurrency(code: string): code is CurrencyCode {
  return Object.hasOwn(CURRENCY_PRECISION, code);
}

/**
 * `OfferAvailability` → schema.org, with `unknown` and `unavailable` producing
 * NOTHING.
 *
 * `unknown` is obvious. `unavailable` is the interesting one: schema.org's
 * closest member is `Discontinued`, which is a statement about the PRODUCT, and
 * an offer being unavailable says nothing about whether the manufacturer still
 * makes it. Two different subjects, so no mapping.
 */
export function mapAvailability(availability: OfferAvailability): SeoOfferAvailability {
  switch (availability) {
    case 'in_stock':
      return { known: true, schema: 'https://schema.org/InStock' };
    case 'out_of_stock':
      return { known: true, schema: 'https://schema.org/OutOfStock' };
    case 'preorder':
      return { known: true, schema: 'https://schema.org/PreOrder' };
    case 'unavailable':
    case 'unknown':
      return { known: false };
  }
}

/** The image URLs a page displays, through the ONE media chokepoint. */
function imageUrlsOf(product: CanonicalProduct): string[] {
  return [...product.images]
    .sort((left, right) => left.position - right.position)
    .map((image) => image.fileId)
    .filter((value): value is string => value !== undefined && value !== '')
    .map((value) => resolveMedia(value))
    .filter((value): value is string => value !== undefined);
}

/** The GTIN-shaped identifiers a product page displays. */
function gtinsOf(product: CanonicalProduct): string[] {
  return product.identifiers
    .filter((identifier) => identifier.status === 'active')
    .filter((identifier) => identifier.canonicalScheme === 'gtin')
    .map((identifier) => identifier.canonicalValue)
    .filter((value): value is string => value !== undefined && value !== '');
}

/**
 * Where one offer row's purchase happens, or `undefined` when Mercaria cannot
 * say.
 *
 * The switch is on the page's own OUTBOUND union — the derived verdict the row
 * renders its button from — and never on the offer's raw fields. Reading
 * `offer.destinationUrl` here would be the second authority over "where does
 * this go" that #71's outbound seam exists to prevent, and
 * `seo-isolation.test.ts` fails the build on the attempt.
 */
function checkoutOf(row: ProductPageOfferRow, productPath: string): SeoOfferCheckout | undefined {
  const outbound = row.outbound;
  if (outbound.kind === 'native_checkout') {
    const query = new URLSearchParams({ variant: row.offer.canonicalVariantId });
    return { kind: 'mercaria', url: `${productPath}?${query.toString()}` };
  }
  if (outbound.kind === 'outbound') return { kind: 'external', host: outbound.destinationHost };
  return outbound.destinationHost === undefined
    ? undefined
    : { kind: 'external', host: outbound.destinationHost };
}

/** The seller name a row displays, when it names one. */
function sellerNameOf(row: ProductPageOfferRow): string | undefined {
  const seller = row.seller;
  switch (seller.kind) {
    case 'merchant':
      return seller.name;
    case 'native_store':
      return seller.name;
    case 'native_person':
      return seller.displayName;
    case 'unknown':
      return undefined;
  }
}

/**
 * The price a row shows, in the currency the SELLER published it in.
 *
 * The converted comparison price is a labeled conversion on the page, so it is
 * not what structured data or a feed asserts (SEO M1): a visible price, its
 * JSON-LD and its feed line must name the same amount in the same currency.
 * The conversion is used only when the source amount is absent or in a
 * currency Mercaria has no minor-unit precision for, which is the one case the
 * page itself falls back to it.
 */
function priceOf(row: ProductPageOfferRow): SeoOfferPrice {
  const source = row.offer.price;
  if (source !== undefined && isKnownCurrency(source.currency)) {
    return { known: true, amount: source.amount, currency: source.currency };
  }
  const itemPrice = row.ranked.cost.itemPrice;
  if (!itemPrice.known) return { known: false };
  return { known: true, amount: itemPrice.amount.amount, currency: itemPrice.amount.currency };
}

/** What `productPageFacts` needs beyond the composed page itself. */
export interface ProductFactsExtras {
  /** The product's category trail, root first, INCLUDING its own category. */
  readonly categoryTrail: readonly { readonly slug: string; readonly name: string }[];
  /** The selected specifications, label/value. */
  readonly specifications: readonly { readonly name: string; readonly value: string }[];
  /** The first day a price was recorded, when any was (for the meta description). */
  readonly historySince?: string;
  /** Sections after the specifications: price history, related products. */
  readonly sections: readonly SeoBodySection[];
  /**
   * Offers that must not be described at all (demo inventory, SEO M1). They are
   * dropped BEFORE the title, the description and every aggregate are composed,
   * so a demo price can never leak into a snippet.
   */
  readonly excludeOfferIds?: ReadonlySet<string>;
  /** The native shop each linked merchant IS, by merchant id (one URL per business). */
  readonly storeHandleByMerchantId?: ReadonlyMap<string, string>;
}

/** The seller's hub page, when the seller has one and the route is live. */
function sellerPathOf(
  seller: ProductPageSeller,
  storeHandles: ReadonlyMap<string, string> | undefined,
): string | undefined {
  if (seller.kind === 'merchant') {
    // ONE canonical URL per business (SEO M4): a merchant that is a native shop
    // is linked at `/stores/:handle`, never at the duplicate `/merchants/:slug`.
    const store = storeHandles?.get(seller.merchantId);
    if (store !== undefined && routeIsLive('native_store')) {
      return buildRoutePath('native_store', store);
    }
    if (routeIsLive('merchant')) return buildRoutePath('merchant', seller.slug);
  }
  if (seller.kind === 'native_store' && routeIsLive('native_store')) {
    return buildRoutePath('native_store', seller.handle);
  }
  return undefined;
}

/** What delivery costs, in the seller's own currency, or that nobody said. */
function shippingOf(row: ProductPageOfferRow): SeoVisibleOffer['shipping'] {
  const delivery = row.offer.delivery;
  if (!delivery.known || !isKnownCurrency(delivery.cost.currency)) return { known: false };
  return { known: true, amount: delivery.cost.amount, currency: delivery.cost.currency };
}

/**
 * When the offer was last seen or confirmed, and whether it is still current.
 *
 * `warning` is past the source's freshness warning (#68): the page lists it with
 * the date it was last seen, and the JSON-LD and every aggregate leave it out.
 */
function freshnessOf(row: ProductPageOfferRow): {
  readonly lastCheckedAt?: string;
  readonly freshness: 'current' | 'stale';
} {
  const freshness = row.offer.freshness;
  if (freshness.level === 'warning') {
    return { lastCheckedAt: freshness.lastCheckedAt, freshness: 'stale' };
  }
  if (freshness.level === 'current') {
    return {
      lastCheckedAt: freshness.lastConfirmedAt ?? freshness.observedAt,
      freshness: 'current',
    };
  }
  return { freshness: 'current' };
}

/**
 * Project the composed canonical product page.
 *
 * `brand` is passed in rather than read here: this module has no database
 * reach, which is what makes the parity argument above hold, and the caller has
 * already resolved the product's brand for the breadcrumb.
 */
export function productPageFacts(
  page: CanonicalProductPage,
  brand: Brand | undefined,
  extras: ProductFactsExtras,
): SeoVisibleFacts {
  const product = page.product;
  const productPath = buildRoutePath('canonical_product', product.slug);

  const offers: SeoVisibleOffer[] = [];
  if (page.offers.available) {
    for (const row of page.offers.rows) {
      if (extras.excludeOfferIds?.has(row.offer.id)) continue;
      const checkout = checkoutOf(row, productPath);
      const price = priceOf(row);
      // An offer nobody can place AND nobody can price says nothing a page could
      // assert. One that is priced but has no destination (an informational
      // price) is still a visible, true price, so it is described without a
      // purchase address.
      if (checkout === undefined && !price.known) continue;
      const sellerName = sellerNameOf(row);
      const sellerPath = sellerPathOf(row.seller, extras.storeHandleByMerchantId);
      offers.push({
        offerId: row.offer.id,
        ...(checkout === undefined ? {} : { checkout }),
        price,
        availability: mapAvailability(row.offer.availability),
        ...(sellerName === undefined ? {} : { sellerName }),
        ...(sellerPath === undefined ? {} : { sellerPath }),
        conditionKey: row.offer.condition.key,
        shipping: shippingOf(row),
        ...freshnessOf(row),
      });
    }
  }

  // The trail a shopper sees: Home › the category chain › the product. The
  // brand is a link in the body rather than a crumb, because a product has ONE
  // place in the taxonomy and a crumb is a place.
  const breadcrumbs: SeoBreadcrumb[] = [{ name: 'Home', path: buildRoutePath('home') }];
  if (routeIsLive('category_browse')) {
    for (const step of extras.categoryTrail) {
      breadcrumbs.push({ name: step.name, path: buildRoutePath('category_browse', step.slug) });
    }
  }
  breadcrumbs.push({ name: product.name, path: productPath });

  const base: SeoVisibleFacts = {
    title: product.name,
    ...(product.description === undefined ? {} : { description: product.description }),
    imageUrls: imageUrlsOf(product),
    breadcrumbs,
    entityName: product.name,
    ...(brand === undefined ? {} : { brandName: brand.name }),
    ...(brand !== undefined && routeIsLive('brand')
      ? { brandPath: buildRoutePath('brand', brand.slug) }
      : {}),
    gtins: gtinsOf(product),
    ...(product.modelCode === undefined ? {} : { mpn: product.modelCode }),
    ...(product.ratingCount > 0
      ? { rating: { value: product.rating, count: product.ratingCount } }
      : {}),
    offers,
    variantNames: page.variants
      .map((variant) => variant.name)
      .filter((name): name is string => name !== undefined && name !== ''),
    ...(extras.specifications.length > 0 ? { specifications: extras.specifications } : {}),
    ...(extras.sections.length > 0 ? { sections: extras.sections } : {}),
  };

  const hasCurrentPrice = currentPricedOffers(offers).length > 0;
  return {
    ...base,
    documentTitle: productDocumentTitle({
      name: product.name,
      ...(brand === undefined ? {} : { brandName: brand.name }),
      hasCurrentPrice,
    }),
    metaDescription: productMetaDescription({
      facts: base,
      history: extras.historySince === undefined ? {} : { since: extras.historySince },
    }),
  };
}

/** What `listingPageFacts` needs beyond the listing itself. */
export interface ListingFactsExtras {
  /** The listing's category trail, root first, INCLUDING its own category. */
  readonly categoryTrail?: readonly { readonly slug: string; readonly name: string }[];
  /** The canonical product this listing is an instance of, to link both ways. */
  readonly product?: { readonly slug: string; readonly name: string };
}

const CONDITION_DETAIL_LABELS: Readonly<Record<string, string>> = {
  cosmetic_wear: 'Cosmetic wear',
  functional_defect: 'Functional defect',
  missing_accessory: 'Missing accessory',
  original_packaging: 'Original packaging included',
  repair_or_refurbishment: 'Repaired or refurbished',
  warranty: 'Warranty',
  note: 'Note',
};

/** The word a used-condition listing carries in its title and snippet. */
function conditionWord(group: string): string | undefined {
  if (group === 'used') return 'used';
  if (group === 'refurbished') return 'refurbished';
  if (group === 'for_parts') return 'for parts';
  return undefined;
}

/**
 * Project a legacy native listing page.
 *
 * Its ONE offer is Mercaria's own — a native listing is bought here or nowhere
 * — so `checkout` is unconditionally the `mercaria` branch, pointing at this
 * listing's own address rather than at the canonical product's. That is the
 * accurate statement: this listing is what is being bought, whatever page
 * consolidates the indexing.
 *
 * A second-hand listing is its OWN page (SEO M6): its own photos, condition,
 * disclosed defects and asking price, a title that says it is used, and a
 * `Person` seller named by their public display name only. City and pickup or
 * shipping options are not published by the public listing read, so they are
 * omitted rather than guessed. A `sold` listing is not served by this path at
 * all: it is a 301 or a 410 (`resolveLegacyListing`).
 */
export function listingPageFacts(
  listing: Listing,
  extras: ListingFactsExtras = {},
): SeoVisibleFacts {
  const listingPath = buildRoutePath('legacy_listing', listing.id);
  const sellerName = listing.store?.name ?? listing.seller?.displayName;

  const offer: SeoVisibleOffer = {
    offerId: listing.id,
    checkout: { kind: 'mercaria', url: listingPath },
    price: { known: true, amount: listing.price.amount, currency: listing.price.currency },
    availability: {
      known: true,
      schema:
        listing.status === 'active'
          ? 'https://schema.org/InStock'
          : 'https://schema.org/OutOfStock',
    },
    ...(sellerName === undefined ? {} : { sellerName }),
    sellerKind: listing.store === undefined ? 'person' : 'organization',
    conditionKey: listing.itemCondition.key,
  };

  const imageUrls = listing.images
    .filter((image) => image.fileId !== '')
    .sort((left, right) => left.position - right.position)
    .map((image) => resolveMedia(image.fileId))
    .filter((value): value is string => value !== undefined);

  const word = conditionWord(listing.itemCondition.group);
  const details = listing.itemCondition.details.map((detail) => {
    const label = CONDITION_DETAIL_LABELS[detail.kind] ?? 'Note';
    const severity = detail.severity === undefined ? '' : ` (${detail.severity})`;
    return `${label}${severity}${detail.note === undefined || detail.note === '' ? '' : `: ${detail.note}`}`;
  });

  const sections: SeoBodySection[] = [];
  if (details.length > 0) {
    sections.push({
      id: 'condition-details',
      heading: 'Condition details',
      paragraphs: details,
    });
  }
  sections.push({
    id: 'listing-info',
    heading: 'About this listing',
    paragraphs: [`Listed on ${listing.createdAt.slice(0, 10)}.`],
    ...(extras.product === undefined
      ? {}
      : {
          links: [
            {
              name: `Compare every offer for ${extras.product.name}`,
              path: buildRoutePath('canonical_product', extras.product.slug),
            },
          ],
        }),
  });

  const price = `${formatSchemaPrice(listing.price.amount, listing.price.currency)} ${listing.price.currency}`;
  const blurb = listing.description.replace(/\s+/gu, ' ').trim();
  const breadcrumbs: SeoBreadcrumb[] = [{ name: 'Home', path: buildRoutePath('home') }];
  if (routeIsLive('category_browse')) {
    for (const step of extras.categoryTrail ?? []) {
      breadcrumbs.push({ name: step.name, path: buildRoutePath('category_browse', step.slug) });
    }
  }
  breadcrumbs.push({ name: listing.title, path: listingPath });

  return {
    title: listing.title,
    ...(listing.description === '' ? {} : { description: listing.description }),
    // `Title — used | Mercaria` for a second-hand listing; the default
    // `Title — Mercaria` for a new one.
    ...(word === undefined ? {} : { documentTitle: `${listing.title} — ${word} | Mercaria` }),
    metaDescription:
      `${listing.title}${word === undefined ? '' : `, ${word}`}, ${price}.` +
      (blurb === '' ? '' : ` ${blurb}`),
    imageUrls,
    breadcrumbs,
    entityName: listing.title,
    ...(listing.vendor === undefined || listing.vendor === '' ? {} : { brandName: listing.vendor }),
    gtins: [],
    offers: [offer],
    variantNames: listing.variants.map((variant) => variant.title).filter((title) => title !== ''),
    sections,
  };
}

/**
 * What a brand or family page displays about itself.
 *
 * ONE shape for both, because the two pages render the same four facts about
 * different subjects — a name, a description, a mark and a catalogue. A second
 * near-identical projector is a second place to forget a field, and
 * `document.ts` already keeps them apart where it matters, by emitting a
 * `Brand` node for one and no entity node for the other.
 */
export interface CatalogueEntityFactsInput {
  readonly routeId: 'brand' | 'product_family';
  readonly slug: string;
  readonly name: string;
  readonly description: string | undefined;
  /** An Oxy media file id, when the entity carries a mark. */
  readonly logoFileId: string | undefined;
}

/**
 * Project a brand or a product family (#72).
 *
 * No offers and no identifiers: neither page is about acquiring one thing. Its
 * content is its CATALOGUE, so `assessCatalogueContent` — not
 * `assessVisibleContent` — is what decides whether it earns a result, exactly
 * as it does for a merchant.
 */
export function catalogueEntityFacts(input: CatalogueEntityFactsInput): SeoVisibleFacts {
  const path = buildRoutePath(input.routeId, input.slug);
  const description = (input.description ?? '').trim();
  return {
    title: input.name,
    ...(description === '' ? {} : { description }),
    imageUrls:
      input.logoFileId === undefined
        ? []
        : [resolveMedia(input.logoFileId)].filter((value): value is string => value !== undefined),
    breadcrumbs: [
      { name: 'Home', path: buildRoutePath('home') },
      { name: input.name, path },
    ],
    entityName: input.name,
    gtins: [],
    offers: [],
    variantNames: [],
  };
}

/** One step of a category's ancestor trail, as the taxonomy orders them. */
export interface CategoryTrailStep {
  readonly slug: string;
  readonly name: string;
}

/** What a category landing page displays about the category itself (#367 step 9). */
export interface CategoryFactsInput {
  readonly slug: string;
  readonly name: string;
  /** Root-first, EXCLUDING the category itself. */
  readonly ancestors: readonly CategoryTrailStep[];
}

/**
 * Project a category landing page (#367 workstream 9).
 *
 * Its own builder rather than a widening of {@link catalogueEntityFacts}, and
 * the reason is the trail: a brand and a family sit directly under Home, while
 * a category's breadcrumb IS its ancestor chain — which is the one fact a
 * category page has that no other catalogue entity has. Widening the shared
 * builder would mean an optional ancestors parameter that two of its three
 * callers never pass.
 *
 * No image, no offers, no identifiers. A category page is a directory of what
 * is filed under it, so `assessCatalogueContent` judges it by that catalogue —
 * and emitting offers here would attach a price to a shelf.
 */
export function categoryPageFacts(input: CategoryFactsInput): SeoVisibleFacts {
  return {
    title: input.name,
    imageUrls: [],
    breadcrumbs: [
      { name: 'Home', path: buildRoutePath('home') },
      ...input.ancestors.map((step) => ({
        name: step.name,
        path: buildRoutePath('category_browse', step.slug),
      })),
      { name: input.name, path: buildRoutePath('category_browse', input.slug) },
    ],
    entityName: input.name,
    gtins: [],
    offers: [],
    variantNames: [],
  };
}

/** What a merchant page displays about the merchant itself. */
export interface MerchantFactsInput {
  readonly slug: string;
  readonly name: string;
  readonly description: string | null;
  readonly rating: number;
  readonly ratingCount: number;
}

/**
 * Project a canonical merchant's page (#73).
 *
 * No image: a `Merchant` carries no logo of its own — #55's verified brand
 * relationships are what put a mark on a page, and a merchant's own row has no
 * media column to read. So the page shows a name, a description and a
 * catalogue, and `assessCatalogueContent` rather than `assessVisibleContent` is
 * what judges whether it is worth a search result.
 *
 * No offers either. A merchant page is a directory of what somebody sells, not
 * one purchase — a shopper buys on the PRODUCT page, and emitting offers here
 * would attach a price to the wrong subject.
 */
export function merchantPageFacts(merchant: MerchantFactsInput): SeoVisibleFacts {
  const path = buildRoutePath('merchant', merchant.slug);
  const description = (merchant.description ?? '').trim();
  return {
    title: merchant.name,
    ...(description === '' ? {} : { description }),
    imageUrls: [],
    breadcrumbs: [
      { name: 'Home', path: buildRoutePath('home') },
      { name: merchant.name, path },
    ],
    entityName: merchant.name,
    gtins: [],
    ...(merchant.ratingCount > 0
      ? { rating: { value: merchant.rating, count: merchant.ratingCount } }
      : {}),
    offers: [],
    variantNames: [],
  };
}

/** What a native store page displays about itself. */
export interface NativeStoreFactsInput {
  readonly handle: string;
  readonly name: string;
  readonly description: string;
  readonly logoFileId: string | null;
}

/** Project a native Mercaria store's own storefront. */
export function nativeStoreFacts(store: NativeStoreFactsInput): SeoVisibleFacts {
  const path = buildRoutePath('native_store', store.handle);
  return {
    title: store.name,
    ...(store.description.trim() === '' ? {} : { description: store.description }),
    imageUrls:
      store.logoFileId === null
        ? []
        : [resolveMedia(store.logoFileId)].filter((value): value is string => value !== undefined),
    breadcrumbs: [
      { name: 'Home', path: buildRoutePath('home') },
      { name: store.name, path },
    ],
    entityName: store.name,
    gtins: [],
    offers: [],
    variantNames: [],
  };
}

/** The home page's own facts. Static, and deliberately so. */
export function homeFacts(tagline: string): SeoVisibleFacts {
  return {
    title: 'Mercaria',
    description: tagline,
    imageUrls: [],
    breadcrumbs: [],
    entityName: 'Mercaria',
    gtins: [],
    offers: [],
    variantNames: [],
  };
}

/**
 * The category index hub's own facts. Static, like the home page's.
 *
 * It does NOT enumerate the categories, and that is the point rather than an
 * omission: the tree is served by `GET /categories` and rendered by the screen,
 * so listing it again here would be a second copy that goes stale the moment an
 * operator publishes — in the one place (a `<title>`, a description, structured
 * data) where staleness is invisible until a crawler has already cached it.
 *
 * It carries a breadcrumb to Home, which the home page itself does not: a hub
 * one level down has a parent, and `BreadcrumbList` is what says so.
 */
export function categoryIndexFacts(title: string, description: string): SeoVisibleFacts {
  return {
    title,
    description,
    imageUrls: [],
    breadcrumbs: [
      { name: 'Home', path: buildRoutePath('home') },
      { name: title, path: buildRoutePath('category_index') },
    ],
    entityName: title,
    gtins: [],
    offers: [],
    variantNames: [],
  };
}

/**
 * The deals hub's own facts. Static, for `categoryIndexFacts`'s own reason: it
 * does NOT enumerate which stores currently discount — that is served by
 * `GET /discovery/feed?scope=deals` and rendered by the screen, so composing it
 * again here would be a second copy that goes stale silently.
 *
 * It carries a breadcrumb to Home, for the same reason `categoryIndexFacts`
 * does.
 */
export function dealsFacts(title: string, description: string): SeoVisibleFacts {
  return {
    title,
    description,
    imageUrls: [],
    breadcrumbs: [
      { name: 'Home', path: buildRoutePath('home') },
      { name: title, path: buildRoutePath('deals') },
    ],
    entityName: title,
    gtins: [],
    offers: [],
    variantNames: [],
  };
}

/**
 * Set a description only when the entity has none; the entity's own prose
 * always wins. The fallback texts are in `descriptions.ts`.
 */
export function withFallbackDescription(facts: SeoVisibleFacts, text: string): SeoVisibleFacts {
  return facts.description === undefined ? { ...facts, description: text } : facts;
}
