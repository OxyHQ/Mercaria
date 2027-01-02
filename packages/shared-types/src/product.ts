/**
 * Product/merchant browse/feed DTOs for the Mercaria home feed.
 *
 * A `Feed` is an ordered list of `sections`, each discriminated by `kind`:
 * `'products'` sections hold a row of `ProductSummary` cards, `'merchants'`
 * sections hold a row of `StoreSummary` (shop) cards, and `'categories'`
 * sections hold a row of `Category` cards (each card a header + 2×2 subcategory
 * grid). These are the canonical server-serialized shapes consumed directly by
 * the frontend home screen.
 */

import type { Money } from './money';
import type { StoreRatingSource } from './review';

/** A product as summarized for browse/feed cards. */
export interface ProductSummary {
  /**
   * Stable product id: a LISTING's id, or — when {@link catalogSlug} is
   * present — a canonical CATALOG product's id.
   */
  id: string;
  /**
   * Present when the card is a canonical catalogue product (one a shelf filled
   * from the catalogue after a Mercaria store's listings): its page is
   * `/p/<catalogSlug>`, its price is the lowest CURRENT offer, and saving it
   * saves the product, not a listing. Absent on a listing's card.
   */
  catalogSlug?: string;
  /** Short product title. */
  title: string;
  /** Brand / seller short name shown above the title. */
  brand: string;
  /** Primary synchronized Oxy image. Resolve through the app's image provider. */
  imageFileId?: string;
  /**
   * Resolvable image URL, ABSENT when the subject has no image.
   *
   * Optional rather than `''`: an empty string is an absent value wearing the
   * type of a present one, so `<Image source={{ uri: '' }} />` typechecked and
   * shipped a blank card. Every renderer must branch and draw the placeholder.
   */
  imageUrl?: string;
  /** Average rating, 0–5. */
  rating: number;
  /** Number of reviews contributing to `rating`. */
  reviewCount: number;
  /** Current asking price. */
  price: Money;
  /** Original price when the item is on sale (omitted when not discounted). */
  compareAtPrice?: Money;
  /** Whether the current viewer has saved/favorited this product. */
  saved?: boolean;
  /**
   * True when the listing has variants and none of them can be bought — the same
   * `inStock` the product page reads. Present only when true: a card that shows a
   * price for something the page calls sold out says two different things.
   */
  soldOut?: boolean;
}

/** A compact product reference shown as a thumbnail inside a merchant card. */
export interface ProductThumbnail {
  /** Synchronized Oxy image resolved by the app provider. */
  imageFileId?: string;
  /** Stable product id (links to the product). */
  id: string;
  /** Product title (for accessibility / alt text). */
  title: string;
  /**
   * Resolvable image URL, ABSENT when the subject has no image.
   *
   * Optional rather than `''`: an empty string is an absent value wearing the
   * type of a present one, so `<Image source={{ uri: '' }} />` typechecked and
   * shipped a blank card. Every renderer must branch and draw the placeholder.
   */
  imageUrl?: string;
}

/** Text/foreground tone to use over a merchant's cover/brand color. */
export type TextTone = 'light' | 'dark';

/**
 * A native Mercaria STORE as summarized for the home feed's shop carousel.
 *
 * Named `MerchantSummary` until #36/#38 re-homed it, which ADR 0002's entity
 * glossary assigned to #70–#73. The word `Merchant` is reserved for the
 * CANONICAL seller identity in `./merchant` — `merchants` the table, `Merchant`
 * the DTO — and the ADR resolves exactly this collision by moving whichever
 * side does not own the bare word (its `CanonicalProduct` row states the rule).
 * Here the canonical side took `Merchant`, and D4 names the native thing "the
 * existing native `Store`", so this is the side that moved.
 *
 * It is NOT `Store` (`./store`, the admin-facing shape with members and
 * permissions) and NOT `Merchant`. It is the public browse/feed CARD.
 *
 * The wire contract is untouched: the section that carries these is still
 * `MerchantFeedSection` with `kind: 'merchants'` and a `merchants` field,
 * because a shipped client reads those strings and a type name is compile-time
 * only. Retiring the wire spelling is a versioned change of its own.
 */
export interface StoreSummary {
  /** Stable store id. */
  id: string;
  /** Store handle (without leading @), used to build the `/m/<handle>` route. */
  handle: string;
  /** Display name of the shop. */
  name: string;
  /** Synchronized Oxy assets; URLs below are compatibility projections. */
  logoFileId?: string;
  coverFileId?: string;
  /** Optional white logo/wordmark PNG (resolvable URL) shown over the cover. */
  logoUrl?: string;
  /** Cover image filling the card background (object-cover). */
  coverImageUrl?: string;
  /** Solid brand color behind/over the cover (full CSS color string, e.g. `#1D4ED8`). */
  brandColor: string;
  /** Average rating, 0–5. */
  rating: number;
  /** Number of reviews contributing to `rating`. */
  reviewCount: number;
  /**
   * WHERE `rating` and `reviewCount` came from (#76 migration rule 6).
   *
   * A native store that resolves to a canonical merchant shows the MERCHANT
   * aggregate — that is the actor buyers are rating, and the link is what says
   * the two are the same actor. An unlinked store shows its own legacy
   * aggregate. Exactly one of the two, resolved by one server function that
   * holds one value at a time, so a review can never be counted in both.
   *
   * Present only on the store DETAIL read; a feed card carries the projected
   * figures without the provenance, which is why this is optional.
   */
  ratingSource?: StoreRatingSource;
  /** Merchant-authored public return policy, on detail reads only. Never inferred. */
  refundPolicy?: string;
  /** Merchant-authored public privacy policy, on detail reads only. */
  privacyPolicy?: string;
  /** Which text tone reads best over this merchant's brand color/cover. */
  textTone: TextTone;
  /** 2–3 featured product thumbnails shown along the bottom of the card. */
  products: ProductThumbnail[];
}

/** A single subcategory tile inside a category card's 2×2 grid. */
export interface CategoryTile {
  /** Oxy file ID, resolved by the client; never a supplier URL. */
  imageFileId?: string;
  /** Stable tile id. */
  id: string;
  /** Display name (e.g. "Dresses"). */
  name: string;
  /** URL slug used to build the `/categories/<categoryId>/<slug>` route. */
  slug: string;
  /**
   * Resolvable image URL, ABSENT when the subject has no image.
   *
   * Optional rather than `''`: an empty string is an absent value wearing the
   * type of a present one, so `<Image source={{ uri: '' }} />` typechecked and
   * shipped a blank card. Every renderer must branch and draw the placeholder.
   */
  imageUrl?: string;
  /**
   * Up to two preview images drawn from this category's own CHILDREN, for the
   * discovery feed's "browse categories" tile — the tile's whole point is to
   * preview what is INSIDE the category, which is why this is never `imageUrl`
   * (the category's own single image) duplicated into two slots.
   *
   * Rendered by the shared CategoryTileGrid on the discovery root.
   *
   * A missing child image is a SHORTER array, never a hole filled with `''`:
   * an empty string is an absent value wearing the type of a present one, the
   * same rule `imageUrl` states above. Whole field absent when no child has an
   * image at all — same convention as every other optional image field here.
   *
   * Only populated on a `category-tiles` section's tiles; a `pills` tile
   * carries this field unset because nothing reads it there.
   */
  sampleImageUrls?: string[];
  /** Up to two Oxy file IDs from this category’s children, in display order. */
  sampleImageFileIds?: string[];
}

/** A top-level category with a small grid of featured subcategories. */
export interface Category {
  /** Stable category id. */
  id: string;
  /** Display name (e.g. "Women"). */
  name: string;
  /** URL slug used to build the `/categories/<id>/<slug>` route. */
  slug: string;
  /** Featured subcategory tiles (exactly 4, shown as a 2×2 grid). */
  subcategories: CategoryTile[];
}

/** A home-feed section holding a row of product cards. */
export interface ProductFeedSection {
  kind: 'products';
  /** Stable section id (slug, e.g. `new-arrivals`). */
  id: string;
  /** Human-readable section heading. */
  title: string;
  /** Ordered products in this section. */
  products: ProductSummary[];
}

/** A home-feed section holding a row of merchant (shop) cards. */
export interface MerchantFeedSection {
  kind: 'merchants';
  /** Stable section id (slug, e.g. `worth-the-hype`). */
  id: string;
  /** Human-readable section heading. */
  title: string;
  /** Ordered merchants in this section. */
  merchants: StoreSummary[];
}

/** A home-feed section holding a row of category cards (each card brings its own header). */
export interface CategoryFeedSection {
  kind: 'categories';
  /** Stable section id. */
  id: string;
  /** Ordered categories in this section. */
  categories: Category[];
}

/** A small round category "pill" (circular image + label) shown above the feed. */
export interface CategoryPill {
  /** Oxy file ID, resolved by the client; never a supplier URL. */
  imageFileId?: string;
  /** Category id this pill links to. */
  id: string;
  /** Display name (e.g. "Women"). */
  name: string;
  /** Category slug for the `/categories/<id>` route. */
  slug: string;
  /**
   * Resolvable image URL, ABSENT when the subject has no image.
   *
   * Optional rather than `''`: an empty string is an absent value wearing the
   * type of a present one, so `<Image source={{ uri: '' }} />` typechecked and
   * shipped a blank card. Every renderer must branch and draw the placeholder.
   */
  imageUrl?: string;
}

/** A home-feed section holding a single horizontal row of category pills. */
export interface CategoryPillsFeedSection {
  kind: 'category-pills';
  /** Stable section id. */
  id: string;
  /** Ordered pills. */
  pills: CategoryPill[];
}

/** A single home-feed section, discriminated by `kind`. */
export type FeedSection =
  ProductFeedSection | MerchantFeedSection | CategoryFeedSection | CategoryPillsFeedSection;

/** The home feed: an ordered list of sections rendered top-to-bottom. */
export interface Feed {
  /** Ordered sections rendered top-to-bottom on the home screen. */
  sections: FeedSection[];
}
