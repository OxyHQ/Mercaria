/**
 * Catalog hydration service.
 *
 * Turns raw `listings` rows into fully-hydrated `Listing` DTOs ready for the
 * client, doing ALL Oxy + database lookups in BATCHES (no N+1):
 *   1. batch-load every listing's variants and their option values,
 *   2. batch-load every listing's images, options and collection memberships,
 *   3. batch-load seller profiles (user listings) and stores (store listings),
 *   4. batch-load every owning user's Oxy profile in one `getProfiles` call,
 *   5. (optional) batch-load the viewer's favorites to set `saved`,
 *   6. assemble each DTO with derived price fields + owner identity + media.
 *
 * URL-valued presentation fields use ONE chokepoint (`resolveMedia`): only Oxy
 * file IDs resolve through the SDK; legacy external references are unavailable
 * until the backend imports their bytes. ListingImage.fileId always retains the
 * stored reference; resolving a rendition must never rewrite that identity.
 *
 * ## Batching
 *
 * The input is a {@link ListingRecord}, and the batch is five queries because a
 * listing spans four tables: `listing.images` is a `listing_images` batch,
 * `listing.options` a `listing_options` batch, and `listing.collectionIds` a
 * `listing_collections` batch. All three are loaded ONCE for the page by
 * `findListingChildren`, so the per-listing cost is still zero queries.
 *
 * The seller profile is a Postgres row too now. It moved with the commerce core
 * rather than with the catalogue, because `order.service` has to bump its
 * `sales_count` at the paid transition — and a counter written in one store and
 * read in another is a wrong number, not a partial migration.
 */

import { loadPublicSellerFacts, resolveSellerType } from './seller-compliance/public-identity.js';
import type { OxyServices } from '@oxy.so/core';
import type {
  CategoryTile,
  Listing,
  ListingImage,
  ListingOption,
  ListingSource,
  Money,
  ProductSummary,
  ProductThumbnail,
  CommercialPresentation,
  ProductVariantDTO,
  StoreSummary,
  Seller,
} from '@mercaria/shared-types';
import { isOxyFileId, resolveVariantImages } from '@mercaria/shared-types';
import {
  findSellerProfilesByUserIds,
  type SellerProfileRecord,
} from '../db/buyers/sellerProfileRepository.js';
import { findStoresByIds, type StoreRow } from '../db/stores/storeRepository.js';
import {
  findListingChildren,
  type ListingChildren,
  type ListingImageRecord,
  type ListingRecord,
} from '../db/catalog/listingRepository.js';
import {
  findConditionDetailsForListings,
  findConditionPhotosForListings,
  type ConditionDetailRecord,
  type ConditionPhotoRecord,
} from '../db/condition/conditionRepository.js';
import {
  narrowStoredCondition,
  projectItemCondition,
  projectLegacyCondition,
} from './condition/condition-projection.js';
import {
  findVariantImages,
  findVariantOptionValues,
  findVariantsByListingIds,
  type VariantImageRecord,
  type VariantOptionValueRecord,
  type VariantRecord,
} from '../db/catalog/variantRepository.js';
import {
  listVariantAxesForListings,
  listVariantAxisAssignments,
  type NativeVariantAxisAssignmentRow,
  type NativeVariantAxisWithLabel,
} from '../db/variantAxes/variantAxisRepository.js';
import { getDb } from '../db/postgres.js';
import {
  classifyVariantAxisShadow,
  projectTypedListingAxes,
  recordVariantAxisShadow,
  type ProjectedTypedAxes,
  type ProjectedVariantOptionValue,
} from './variant-axes/projection.js';
import { config } from '../config/index.js';
import { log } from '../lib/logger.js';
import { getProfiles, type OxyProfile } from './oxy-user.service.js';
import { getFavoritedListingIds } from './favorite.service.js';
import { resolveVariantCommercialPresentations } from './commercial-presentation/variant-commercial.service.js';

import { resolveMedia, resolveStoredMediaUrl } from './catalog-media/urls.js';
export { resolveMedia, resolveStoredMediaUrl } from './catalog-media/urls.js';

/** Category projections share the same internal-media boundary as products. */
export function toCategoryImage(category: {
  imageFileId: string;
  imageUrl: string | null;
}): Pick<CategoryTile, 'imageFileId' | 'imageUrl'> {
  if (isOxyFileId(category.imageFileId)) {
    return { imageFileId: category.imageFileId, imageUrl: resolveMedia(category.imageFileId) };
  }
  const imageUrl = resolveStoredMediaUrl(category.imageUrl);
  if (!imageUrl || !category.imageUrl) return {};
  // The existing URL verifier has checked the configured Oxy namespace and ID.
  const imageFileId = new URL(category.imageUrl).pathname.split('/').at(-1);
  return isOxyFileId(imageFileId) ? { imageFileId, imageUrl } : {};
}

/**
 * A variant's price as a `Money`, or `null` when it has none.
 *
 * The two columns are absent TOGETHER — `product_variants_price_paired_check`
 * makes "an amount with no currency" unrepresentable — so one check answers for
 * both, and the DTO's non-optional `price` is what forces the caller to decide
 * what a priceless variant renders as.
 */
function variantPrice(variant: VariantRecord): Money | null {
  if (variant.priceAmount === null || variant.priceCurrency === null) {
    return null;
  }
  return { amount: variant.priceAmount, currency: variant.priceCurrency };
}

/** A variant's compare-at price as a `Money`, or `null`. Same pairing rule. */
function variantCompareAtPrice(variant: VariantRecord): Money | null {
  if (variant.compareAtPriceAmount === null || variant.compareAtPriceCurrency === null) {
    return null;
  }
  return { amount: variant.compareAtPriceAmount, currency: variant.compareAtPriceCurrency };
}

/** The zero price a listing with no priced variant renders as. */
const NO_PRICE: Money = { amount: 0, currency: 'FAIR' };

/** Whether a variant can be bought: untracked stock always can, tracked stock while any is left. */
function variantInStock(variant: VariantRecord): boolean {
  return !variant.inventoryTracked || variant.inventoryAvailable > 0;
}

/**
 * Map a variant row to the wire `ProductVariantDTO` (never exposes `committed`).
 *
 * `optionValues` arrives ALREADY PROJECTED, so this function does not know
 * which table the pairs came from — #367 line 324's whole point is that the
 * representation is a decision one layer up, taken once per page in
 * {@link resolveListingOptionSource}, rather than a branch in every builder
 * that renders a pair.
 */
function toVariantDTO(
  variant: VariantRecord,
  optionValues: readonly ProjectedVariantOptionValue[],
  variantImages: VariantImageRecord[],
  listingGallery: ListingImage[],
  commercial?: CommercialPresentation,
): ProductVariantDTO {
  const available = variant.inventoryAvailable;
  const inStock = variantInStock(variant);
  const dto: ProductVariantDTO = {
    id: variant.id,
    title: variant.title,
    optionValues: optionValues.map((o) => ({ name: o.name, value: o.value })),
    price: variantPrice(variant) ?? NO_PRICE,
    available,
    inStock,
  };
  if (variant.sku) {
    dto.sku = variant.sku;
  }
  if (variant.barcode) {
    dto.barcode = variant.barcode;
  }
  const compareAt = variantCompareAtPrice(variant);
  if (compareAt) {
    dto.compareAtPrice = compareAt;
  }
  // #850: which photographs show THIS configuration. `resolveVariantImages` is
  // the ONE place the fallback rule lives — a variant with no selections of its
  // own shows the listing's gallery, which is what every P2P listing does, since
  // its single Default-Title variant is created with no images and no surface to
  // attach one. Restating the rule here would be the second spelling that can
  // disagree.
  dto.images = resolveVariantImages(variantImages.map(toVariantImageDTO), listingGallery);
  // #129: who is selling THIS configuration. Absent when the caller did not
  // resolve it — never defaulted to the listing owner, because an unanswered
  // question and "the catalogue owner sells it" are different claims and only
  // one of them is safe to make without reading the retail bindings.
  if (commercial) {
    dto.commercial = commercial;
  }
  return dto;
}

/**
 * Preserve the same file identity in variant and listing galleries. Clients
 * choose the Oxy rendition, and authoring can round-trip these IDs unchanged.
 */
function toVariantImageDTO(row: VariantImageRecord): ListingImage {
  const dto: ListingImage = { fileId: row.fileId, position: row.position };
  if (row.alt) {
    dto.alt = row.alt;
  }
  return dto;
}

/**
 * Pick the variant with the lowest price (stable on ties by array order).
 *
 * A variant with NO price is skipped rather than treated as free: the column is
 * nullable, and a `null` compared as zero would make an unpriced variant the
 * cheapest one on every listing that has one.
 */
function cheapestVariant(variants: VariantRecord[]): VariantRecord | undefined {
  return variants.reduce<VariantRecord | undefined>((min, v) => {
    if (v.priceAmount === null) {
      return min;
    }
    if (!min || min.priceAmount === null || v.priceAmount < min.priceAmount) {
      return v;
    }
    return min;
  }, undefined);
}

/** Preserve stored file IDs in listing image DTOs. */
function toListingImages(images: ListingImageRecord[]): ListingImage[] {
  return images
    .filter((img) => img.kind === undefined || img.kind === 'image')
    .map((img) => {
      const dto: ListingImage = { fileId: img.fileId, position: img.position };
      if (img.alt) {
        dto.alt = img.alt;
      }
      return dto;
    });
}

/**
 * Map a listing's flattened connector provenance to the `ListingSource` DTO, or
 * `undefined` when the listing was authored here.
 *
 * Only emitted on the ADMIN hydration path (see `HydrateOptions.includeSource`):
 * `connectionId`/`externalId` are internal integration plumbing meant for the
 * store owner, not anonymous storefront buyers.
 */
function toListingSource(listing: ListingRecord): ListingSource | undefined {
  if (!listing.sourceConnectionId || !listing.sourceProvider || !listing.sourceExternalId) {
    return undefined;
  }
  const dto: ListingSource = {
    connectionId: listing.sourceConnectionId,
    provider: listing.sourceProvider,
    externalId: listing.sourceExternalId,
  };
  if (listing.sourceExternalUpdatedAt) {
    dto.externalUpdatedAt = listing.sourceExternalUpdatedAt.toISOString();
  }
  return dto;
}

/**
 * Build a `Seller` DTO from the seller profile aggregates + the Oxy identity.
 * If the Oxy profile is missing (failed to load), falls back to a minimal seller
 * (displayName = username = oxyUserId) so the request never breaks.
 */
function toSeller(
  oxyUserId: string,
  profile: SellerProfileRecord | undefined,
  oxyProfile: OxyProfile | undefined,
): Seller {
  const seller: Seller = {
    id: profile ? profile.id : oxyUserId,
    oxyUserId,
    displayName: oxyProfile?.displayName ?? oxyUserId,
    username: oxyProfile?.username ?? oxyUserId,
    avatar: isOxyFileId(oxyProfile?.avatar) ? oxyProfile.avatar : null,
    isVerified: profile?.isVerified ?? false,
    ...(profile?.legalType ? { sellerType: profile.legalType } : {}),
  };
  if (profile && profile.reviewCount > 0) {
    seller.rating = profile.rating;
    seller.reviewCount = profile.reviewCount;
  }
  return seller;
}

/**
 * Build the PUBLIC `StoreSummary` projection of a store. `products` are a few
 * `ProductThumbnail`s drawn from the store's listings' images. Exported for the
 * feed's "Worth the hype" shelf.
 *
 * `imagesByListing` carries the already-batched gallery for the listings in
 * play; a thumbnail is the FIRST image, and a listing with none renders an empty
 * URL exactly as it did before.
 */
export function toStoreSummary(
  store: StoreRow,
  featuredListings: ListingRecord[],
  imagesByListing: Map<string, ListingImageRecord[]> = new Map(),
  options: { includePolicies?: boolean } = {},
): StoreSummary {
  const products: ProductThumbnail[] = featuredListings
    .slice(0, config.feed.storeCardThumbnails)
    .map((listing) => {
      const firstImage = (imagesByListing.get(listing.id) ?? []).find((image) =>
        isOxyFileId(image.fileId),
      );
      const thumbnail: ProductThumbnail = { id: listing.id, title: listing.title };
      if (firstImage) {
        thumbnail.imageFileId = firstImage.fileId;
        thumbnail.imageUrl = resolveMedia(firstImage.fileId, 'thumb');
      }
      return thumbnail;
    });

  const summary: StoreSummary = {
    id: store.id,
    handle: store.handle,
    name: store.name,
    brandColor: store.brandColor,
    rating: store.rating,
    reviewCount: store.reviewCount,
    textTone: store.textTone,
    products,
  };
  if (isOxyFileId(store.coverFileId)) {
    summary.coverFileId = store.coverFileId;
    summary.coverImageUrl = resolveMedia(store.coverFileId);
  }
  if (isOxyFileId(store.logoFileId)) {
    summary.logoFileId = store.logoFileId;
    summary.logoUrl = resolveMedia(store.logoFileId);
  }
  if (options.includePolicies && store.policiesRefundPolicy?.trim()) {
    summary.refundPolicy = store.policiesRefundPolicy;
  }
  if (options.includePolicies && store.policiesPrivacyPolicy?.trim()) {
    summary.privacyPolicy = store.policiesPrivacyPolicy;
  }
  return summary;
}

/**
 * Build a `ProductSummary` (browse/shelf card) from a listing + its variants.
 * `brand` is supplied by the caller (store name or seller display name).
 */
export function toProductSummary(
  listing: ListingRecord,
  variants: VariantRecord[],
  brand: string,
  images: ListingImageRecord[] = [],
): ProductSummary {
  const cheapest = cheapestVariant(variants);
  const firstImage = images.find((image) => isOxyFileId(image.fileId));
  const price =
    (cheapest ? variantPrice(cheapest) : null) ??
    (listing.priceRangeMinAmount !== null && listing.priceRangeMinCurrency !== null
      ? { amount: listing.priceRangeMinAmount, currency: listing.priceRangeMinCurrency }
      : NO_PRICE);

  const summary: ProductSummary = {
    id: listing.id,
    title: listing.title,
    brand,
    rating: listing.rating,
    reviewCount: listing.reviewCount,
    price,
  };
  if (firstImage) {
    summary.imageFileId = firstImage.fileId;
    summary.imageUrl = resolveMedia(firstImage.fileId);
  }
  const compareAt = cheapest ? variantCompareAtPrice(cheapest) : null;
  if (compareAt) {
    summary.compareAtPrice = compareAt;
  }
  // The SAME stock rule the product page applies to each variant (`toVariantDTO`),
  // so a card and the page it opens cannot disagree about whether it can be bought.
  if (variants.length > 0 && variants.every((variant) => !variantInStock(variant))) {
    summary.soldOut = true;
  }
  return summary;
}

/**
 * Resolve the brand label for a batch of product cards: the store name for
 * store listings, or the seller's Oxy display name for P2P listings.
 *
 * Moved here from `feed.service.ts` (#7): the home feed and the discovery feed
 * both build shelves of `ProductSummary` cards and both need this resolver, so
 * it lives beside {@link toProductSummary} rather than in either caller.
 */
async function buildBrandResolver(
  listings: ListingRecord[],
): Promise<(listing: ListingRecord) => string> {
  const storeIds = [
    ...new Set(listings.flatMap((l) => (l.ownerType === 'store' && l.storeId ? [l.storeId] : []))),
  ];
  const userIds = [
    ...new Set(
      listings.flatMap((l) => (l.ownerType === 'user' && l.oxyUserId ? [l.oxyUserId] : [])),
    ),
  ];

  const [storeDocs, oxyProfiles] = await Promise.all([
    findStoresByIds(storeIds),
    getProfiles(userIds),
  ]);

  const storeNameById = new Map(storeDocs.map((s) => [s.id, s.name]));

  return (listing: ListingRecord): string => {
    if (listing.ownerType === 'store' && listing.storeId) {
      return storeNameById.get(listing.storeId) ?? '';
    }
    if (listing.ownerType === 'user' && listing.oxyUserId) {
      return oxyProfiles.get(listing.oxyUserId)?.displayName ?? '';
    }
    return '';
  };
}

/**
 * Build `ProductSummary[]` for a set of listings, loading their variants and
 * gallery images in two batched queries for the whole shelf — the home feed's
 * and the discovery feed's shared shelf builder.
 */
export async function toProductSummaries(listings: ListingRecord[]): Promise<ProductSummary[]> {
  if (listings.length === 0) {
    return [];
  }
  const listingIds = listings.map((l) => l.id);
  const [variants, children, brandOf] = await Promise.all([
    findVariantsByListingIds(listingIds),
    findListingChildren(listingIds),
    buildBrandResolver(listings),
  ]);
  const variantsByListing = groupVariants(variants);

  return listings.map((listing) =>
    toProductSummary(
      listing,
      variantsByListing.get(listing.id) ?? [],
      brandOf(listing),
      children.images.get(listing.id) ?? [],
    ),
  );
}

/** Options for hydrating listings. */
export interface HydrateOptions {
  /** When set, drives the `saved` flag from the viewer's favorites. */
  viewerId?: string;
  /** Reserved for future linked-client injection; defaults to the shared client. */
  oxyClient?: OxyServices;
  /**
   * Emit connector provenance (`Listing.source`) into the DTO. ADMIN paths only
   * (dashboard/POS): the store owner sees where a listing was synced from, while
   * public storefront reads keep this internal integration detail hidden.
   */
  includeSource?: boolean;
}

/**
 * Batch-load the set of listing ids the viewer has favorited (one query for the
 * whole batch — no per-listing lookups), delegating to `favorite.service`. With
 * no viewer or no ids this short-circuits to an empty set (`saved: false`).
 */
async function loadSavedSet(
  viewerId: string | undefined,
  listingIds: string[],
): Promise<Set<string>> {
  if (!viewerId || listingIds.length === 0) {
    return new Set();
  }
  try {
    return await getFavoritedListingIds(viewerId, listingIds);
  } catch (err) {
    log.general.warn({ err }, 'Failed to load viewer favorites (treating all as unsaved)');
    return new Set();
  }
}

/** Group variant rows by their listing id, preserving the query's position order. */
function groupVariants(variants: VariantRecord[]): Map<string, VariantRecord[]> {
  const byListing = new Map<string, VariantRecord[]>();
  for (const variant of variants) {
    const bucket = byListing.get(variant.listingId);
    if (bucket) bucket.push(variant);
    else byListing.set(variant.listingId, [variant]);
  }
  return byListing;
}

/**
 * Load every batch a page of listings needs, so a caller that already has the
 * children (the feed builds shelves from one query) does not pay for them twice.
 */
async function loadBatches(listingIds: string[]): Promise<{
  variantsByListing: Map<string, VariantRecord[]>;
  optionValuesByVariant: Map<string, VariantOptionValueRecord[]>;
  variantImagesByVariant: Map<string, VariantImageRecord[]>;
  children: ListingChildren;
  conditionDetailsByListing: Map<string, ConditionDetailRecord[]>;
  conditionPhotosByListing: Map<string, ConditionPhotoRecord[]>;
  typedAxesByListing: Map<string, NativeVariantAxisWithLabel[]>;
  typedAssignmentsByVariant: Map<string, NativeVariantAxisAssignmentRow[]>;
}> {
  const [variants, children, conditionDetails, conditionPhotos] = await Promise.all([
    findVariantsByListingIds(listingIds),
    findListingChildren(listingIds),
    findConditionDetailsForListings(listingIds),
    findConditionPhotosForListings(listingIds),
  ]);
  const variantIds = variants.map((v) => v.id);
  // #367 line 324. Two more batched statements for the whole page, and ONLY
  // when a mode needs them: with `VARIANT_AXIS_READS=off` — the default, and
  // today's behaviour — this loads nothing and the read is byte-for-byte what
  // it was. The batching is not an optimisation but the condition of the
  // feature existing here at all: hydration's contract is zero queries per
  // listing, so a typed read that cost one would be a regression the DTO could
  // not show.
  const typedAxesWanted = config.variantAxes.reads !== 'off';
  const [optionValuesByVariant, variantImagesByVariant, typedAxes, typedAssignments] =
    await Promise.all([
      findVariantOptionValues(variantIds),
      findVariantImages(variantIds),
      typedAxesWanted ? listVariantAxesForListings(getDb(), listingIds) : [],
      typedAxesWanted ? listVariantAxisAssignments(getDb(), variantIds) : [],
    ]);
  return {
    variantsByListing: groupVariants(variants),
    optionValuesByVariant,
    variantImagesByVariant,
    children,
    conditionDetailsByListing: groupByListingId(conditionDetails),
    conditionPhotosByListing: groupByListingId(conditionPhotos),
    typedAxesByListing: groupByListingId(typedAxes),
    typedAssignmentsByVariant: groupTypedAssignments(typedAssignments),
  };
}

/** Bucket typed assignments by their variant, preserving the query's own order. */
function groupTypedAssignments(
  rows: readonly NativeVariantAxisAssignmentRow[],
): Map<string, NativeVariantAxisAssignmentRow[]> {
  const grouped = new Map<string, NativeVariantAxisAssignmentRow[]>();
  for (const row of rows) {
    const bucket = grouped.get(row.variantId);
    if (bucket) bucket.push(row);
    else grouped.set(row.variantId, [row]);
  }
  return grouped;
}

/** One listing's option pairs, and which representation they came from. */
interface ListingOptionSource {
  readonly options: ListingOption[];
  readonly valuesByVariant: ReadonlyMap<string, readonly ProjectedVariantOptionValue[]>;
}

/**
 * Decide which representation ONE listing's options are served from
 * (#367 line 324).
 *
 * This is the only place the decision is taken, and it is taken per LISTING
 * rather than per variant: a listing whose two variants were served from two
 * different tables would carry an option list matching neither.
 *
 * - `off` — legacy, exactly as before the lever existed.
 * - `shadow` — project both, count how they compared, serve LEGACY. Shadow
 *   never changes a byte of the response; it exists so the divergence
 *   `updateVariant` can create is a number before it is a shopper's problem.
 * - `on` — serve the typed projection when the listing declares axes, else fall
 *   back to legacy. That fallback IS line 324's "compatibility projection or
 *   fallback"; an un-migrated listing is the ordinary case, not a failure.
 */
function resolveListingOptionSource(
  legacy: ListingOptionSource,
  typed: ProjectedTypedAxes | null,
): ListingOptionSource {
  const mode = config.variantAxes.reads;
  if (mode === 'off') return legacy;
  if (mode === 'shadow') {
    recordVariantAxisShadow(classifyVariantAxisShadow(typed, legacy.valuesByVariant));
    return legacy;
  }
  return typed === null ? legacy : typed;
}

/** Bucket condition rows by their listing, preserving the query's own order. */
function groupByListingId<T extends { listingId: string }>(rows: readonly T[]): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const bucket = grouped.get(row.listingId);
    if (bucket) bucket.push(row);
    else grouped.set(row.listingId, [row]);
  }
  return grouped;
}

/**
 * Hydrate raw listing rows into client-ready `Listing` DTOs with batched
 * Oxy/database lookups. Preserves input order.
 */
export async function hydrateListings(
  rawListings: ListingRecord[],
  opts: HydrateOptions = {},
): Promise<Listing[]> {
  if (rawListings.length === 0) {
    return [];
  }

  const listingIds = rawListings.map((l) => l.id);

  // 1-2. Every variant, option value, image, selectable option and collection
  // membership for the whole page.
  const {
    variantsByListing,
    optionValuesByVariant,
    variantImagesByVariant,
    children,
    conditionDetailsByListing,
    conditionPhotosByListing,
    typedAxesByListing,
    typedAssignmentsByVariant,
  } = await loadBatches(listingIds);

  // 3. Split by ownerType; batch-load seller profiles and stores.
  const userOwnerIds = [
    ...new Set(
      rawListings.flatMap((l) => (l.ownerType === 'user' && l.oxyUserId ? [l.oxyUserId] : [])),
    ),
  ];
  const storeIds = [
    ...new Set(
      rawListings.flatMap((l) => (l.ownerType === 'store' && l.storeId ? [l.storeId] : [])),
    ),
  ];

  const [sellerProfileRows, storeDocs, sellerFacts] = await Promise.all([
    findSellerProfilesByUserIds(userOwnerIds),
    storeIds.length > 0 ? findStoresByIds(storeIds) : Promise.resolve([] as StoreRow[]),
    // DSA Art. 31: who is selling, and the trader's safety facts, in the same page load.
    loadPublicSellerFacts(userOwnerIds, storeIds, listingIds),
  ]);

  const sellerProfileByUser = new Map<string, SellerProfileRecord>();
  for (const p of sellerProfileRows) {
    sellerProfileByUser.set(p.oxyUserId, p);
  }
  const storeById = new Map(storeDocs.map((s) => [s.id, s]));

  // 4. Batch-load all owning users' Oxy profiles in one call.
  const oxyProfiles = await getProfiles(userOwnerIds);

  // 5. (optional) Batch-load the viewer's favorites.
  const savedSet = await loadSavedSet(opts.viewerId, listingIds);

  // 5b. #129: which of these variants Mercaria sells ITSELF, from the same live
  // `retail_offer_bindings` authority checkout partitions on. One batched read
  // for the whole page, so a listing with forty configurations costs one
  // statement. The seller label travels with each subject because a
  // marketplace presentation must name a real seller and this is the one place
  // that has already resolved both identities.
  const commercialByVariant = await resolveVariantCommercialPresentations(
    rawListings.flatMap((listing) => {
      const sellerKind = listing.ownerType === 'store' ? 'store' : 'user';
      const sellerLabel =
        listing.ownerType === 'store'
          ? (storeById.get(listing.storeId ?? '')?.name ?? '')
          : (oxyProfiles.get(listing.oxyUserId ?? '')?.displayName ?? listing.oxyUserId ?? '');
      return (variantsByListing.get(listing.id) ?? []).map((variant) => ({
        variantId: variant.id,
        sellerKind,
        sellerLabel,
      }));
    }),
  );

  // For each store, the listings it owns within THIS batch (for thumbnails).
  const listingsByStore = new Map<string, ListingRecord[]>();
  for (const l of rawListings) {
    if (l.ownerType === 'store' && l.storeId) {
      const bucket = listingsByStore.get(l.storeId);
      if (bucket) bucket.push(l);
      else listingsByStore.set(l.storeId, [l]);
    }
  }

  // 6. Assemble each DTO.
  return rawListings.map((listing) => {
    const id = listing.id;
    const variants = variantsByListing.get(id) ?? [];
    // Resolved once, here, because the variants below fall back to it (#850) AND
    // the listing's own `images` is built from it. Two `toListingImages` calls
    // over one row set would be two arrays a client could find differing.
    const gallery = toListingImages(children.images.get(id) ?? []);

    // #367 line 324: both halves of the answer — the listing's option list and
    // every variant's pairs — come from ONE decision, so they can never be
    // served from different tables.
    const variantIdsHere = variants.map((v) => v.id);
    const legacySource: ListingOptionSource = {
      options: (children.options.get(id) ?? []).map((o) => ({
        name: o.name,
        values: [...o.values],
      })),
      valuesByVariant: new Map(
        variantIdsHere.map((variantId) => [
          variantId,
          (optionValuesByVariant.get(variantId) ?? []).map((o) => ({
            name: o.name,
            value: o.value,
          })),
        ]),
      ),
    };
    const optionSource = resolveListingOptionSource(
      legacySource,
      projectTypedListingAxes(
        typedAxesByListing.get(id) ?? [],
        variantIdsHere.flatMap((variantId) => typedAssignmentsByVariant.get(variantId) ?? []),
        variantIdsHere,
      ),
    );

    const variantDTOs = variants.map((v) =>
      toVariantDTO(
        v,
        optionSource.valuesByVariant.get(v.id) ?? [],
        variantImagesByVariant.get(v.id) ?? [],
        gallery,
        commercialByVariant.get(v.id),
      ),
    );
    const cheapest = cheapestVariant(variants);

    const priceFallback: Money =
      listing.priceRangeMinAmount !== null && listing.priceRangeMinCurrency !== null
        ? { amount: listing.priceRangeMinAmount, currency: listing.priceRangeMinCurrency }
        : NO_PRICE;
    const price = (cheapest ? variantPrice(cheapest) : null) ?? priceFallback;
    const quantity = variants.reduce((sum, v) => sum + Math.max(0, v.inventoryAvailable), 0);

    const options: ListingOption[] = optionSource.options;

    // #90: `itemCondition` is the authoritative field and `condition` is the
    // derived v1 projection of it. Both come from ONE key, so a v1 client's
    // filter can never disagree with what the listing actually says.
    const conditionKey = narrowStoredCondition(listing.condition);

    const dto: Listing = {
      id,
      ownerType: listing.ownerType,
      title: listing.title,
      description: listing.description,
      price,
      variants: variantDTOs,
      itemCondition: projectItemCondition(
        {
          key: conditionKey,
          assertion: listing.conditionAssertion,
          sourceLabel: listing.conditionSourceLabel,
          acknowledgedAt: listing.conditionAcknowledgedAt,
        },
        conditionDetailsByListing.get(id) ?? [],
        conditionPhotosByListing.get(id) ?? [],
      ),
      condition: projectLegacyCondition(conditionKey),
      status: listing.status,
      category: listing.categorySlugs[listing.categorySlugs.length - 1] ?? '',
      images: gallery,
      media: (children.media?.get(id) ?? children.images.get(id) ?? [])
        .filter((item) => isOxyFileId(item.fileId))
        .map((item) => ({
          kind: item.kind ?? 'image',
          fileId: item.fileId,
          position: item.position,
          ...(item.alt ? { alt: item.alt } : {}),
        })),
      tags: [...listing.tags],
      quantity,
      saved: savedSet.has(id),
      createdAt: listing.createdAt.toISOString(),
      updatedAt: listing.updatedAt.toISOString(),
    };

    if (options.length > 0) {
      dto.options = options;
    }
    const compareAt = cheapest ? variantCompareAtPrice(cheapest) : null;
    if (compareAt) {
      dto.compareAtPrice = compareAt;
    }

    // The range is derived from the PRICED variants only; a listing whose
    // variants are all unpriced falls back to its denormalized facet, which the
    // facet recompute leaves NULL in exactly that case.
    const pricedAmounts = variants.flatMap((v) => (v.priceAmount !== null ? [v.priceAmount] : []));
    if (pricedAmounts.length > 0) {
      const currency = (cheapest ?? variants[0]).priceCurrency ?? NO_PRICE.currency;
      dto.priceRange = {
        min: { amount: Math.min(...pricedAmounts), currency },
        max: { amount: Math.max(...pricedAmounts), currency },
      };
    } else if (
      listing.priceRangeMinAmount !== null &&
      listing.priceRangeMinCurrency !== null &&
      listing.priceRangeMaxAmount !== null &&
      listing.priceRangeMaxCurrency !== null
    ) {
      dto.priceRange = {
        min: { amount: listing.priceRangeMinAmount, currency: listing.priceRangeMinCurrency },
        max: { amount: listing.priceRangeMaxAmount, currency: listing.priceRangeMaxCurrency },
      };
    }

    const ownerKey =
      listing.ownerType === 'store' ? `store:${listing.storeId}` : `user:${listing.oxyUserId}`;
    const sellerType = resolveSellerType(
      listing.ownerType,
      listing.oxyUserId ? sellerProfileByUser.get(listing.oxyUserId)?.legalType : undefined,
    );
    if (sellerType) dto.sellerType = sellerType;
    const traderIdentity = sellerFacts.traderByOwnerKey.get(ownerKey);
    if (traderIdentity) dto.trader = traderIdentity;
    const traderSafety = sellerFacts.safetyByListingId.get(id);
    if (traderSafety) dto.traderSafety = traderSafety;

    if (listing.ownerType === 'user' && listing.oxyUserId) {
      const oxyUserId = listing.oxyUserId;
      dto.seller = toSeller(
        oxyUserId,
        sellerProfileByUser.get(oxyUserId),
        oxyProfiles.get(oxyUserId),
      );
    } else if (listing.ownerType === 'store' && listing.storeId) {
      const store = storeById.get(listing.storeId);
      if (store) {
        dto.store = toStoreSummary(
          store,
          listingsByStore.get(listing.storeId) ?? [listing],
          children.images,
          { includePolicies: true },
        );
      }
    }

    if (listing.vendor) {
      dto.vendor = listing.vendor;
    }
    if (listing.productType) {
      dto.productType = listing.productType;
    }
    if (listing.handle) {
      dto.handle = listing.handle;
    }
    if (listing.seoTitle || listing.seoDescription) {
      const seo: { title?: string; description?: string } = {};
      if (listing.seoTitle) seo.title = listing.seoTitle;
      if (listing.seoDescription) seo.description = listing.seoDescription;
      dto.seo = seo;
    }
    const collectionIds = children.collectionIds.get(id);
    if (collectionIds && collectionIds.length > 0) {
      dto.collectionIds = [...collectionIds];
    }
    if (opts.includeSource) {
      const source = toListingSource(listing);
      if (source) {
        dto.source = source;
      }
      // #416: which fields stopped tracking the platform, on the same gate and
      // for the same reason as the provenance beside it — it is the store
      // owner's integration detail. A pin is written by an ordinary edit and
      // removed by nothing, so a merchant who cannot SEE the set has no way to
      // tell a field that is deliberately theirs from one the sync is quietly
      // skipping. Emitted only when non-empty: `[]` is the overwhelmingly common
      // state and means exactly what its absence does.
      if (listing.overriddenFields.length > 0) {
        dto.overriddenFields = [...listing.overriddenFields];
      }
    }

    return dto;
  });
}
