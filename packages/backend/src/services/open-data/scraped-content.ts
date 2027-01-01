/**
 * What Mercaria may keep from a SCRAPED storefront — the legal ruling, as code.
 *
 * A store Clarity crawls has not joined Mercaria and has not handed it a feed,
 * so its public `/products.json` is read under the store's robots.txt and
 * nothing more. What Mercaria keeps from such a read is FACT, and only four
 * kinds of it:
 *
 *  - the product's name,
 *  - its price,
 *  - its availability, and
 *  - the link back to the store.
 *
 * Photographs and written descriptions are the store's own creative work. They
 * are neither stored nor shown until the store joins or provides an authorized
 * feed, at which point that path — the merchant connector, a feed import — is
 * the one that carries them, under the store's own grant.
 *
 * ## Why this lives in its own module
 *
 * Three places must agree on which providers this covers: the provider's
 * mapping (it never emits the content), the ingestion boundary (it refuses to
 * store it even if an adapter regresses) and the catalogue stages that mint a
 * product (they must not demand an image a scraped store can no longer supply).
 * A list spelled in each would be three answers to one legal question. The
 * migration that purged what was stored before this ruling names the same
 * provider in SQL, and `scraped-content.test.ts` asserts the two spellings
 * match.
 *
 * The authorized Shopify CONNECTOR (`connectors/shopify`, provider id
 * `shopify`) is a different thing and is NOT covered: a merchant connected it
 * and authorized its content.
 */

import type { NormalizedSourceRecord } from '@mercaria/shared-types';

/** The open-data provider that reads Shopify storefronts Clarity crawls. */
export const SHOPIFY_STOREFRONT_PROVIDER = 'shopify_storefront';

/** Every provider whose photographs and descriptions Mercaria may not keep. */
export const SCRAPED_STOREFRONT_PROVIDERS: readonly string[] = [SHOPIFY_STOREFRONT_PROVIDER];

/** Whether a source's provider is a scraped storefront (an EXACT slug match). */
export function isScrapedStorefrontProvider(provider: string | null | undefined): boolean {
  return (
    provider !== null && provider !== undefined && SCRAPED_STOREFRONT_PROVIDERS.includes(provider)
  );
}

/**
 * The record with the content Mercaria may not keep taken off it.
 *
 * `media` becomes empty and `description` is removed; everything else — name,
 * price, availability, the source URL, identity and structure — is untouched.
 * Returns the SAME object when there is nothing to take off, so the ingestion
 * boundary's call is free for every other source.
 */
export function withoutScrapedStorefrontContent(
  record: NormalizedSourceRecord,
): NormalizedSourceRecord {
  if (record.media.length === 0 && record.description === undefined) return record;
  const { description: _description, ...rest } = record;
  return { ...rest, media: [] };
}
