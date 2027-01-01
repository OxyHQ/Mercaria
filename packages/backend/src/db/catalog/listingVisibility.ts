/**
 * When a listing is PUBLICLY LIVE — the one definition the SEO surface, the hubs
 * and the sitemaps share (SEO M5/M6).
 *
 * `ListingStatus` is `draft | active | sold | archived | restricted`. There is no
 * stored expiry, so "expired" is DERIVED: a private seller's `active` listing that
 * nobody has touched for {@link LISTING_EXPIRY_DAYS} days is treated as expired,
 * because an unattended second-hand ad is the one most likely to be for something
 * already sold offline. An edit, a relisting or a price change moves `updated_at`
 * and restores it; a store's listing (inventory managed through the dashboard or a
 * connector) never expires this way. The number is a stated policy, in one place.
 *
 * The pure {@link listingLifecycle} and the SQL {@link listingIsPubliclyLive} say
 * the same thing twice on purpose and are tested against each other, because a
 * page that answers 410 while its sitemap still lists it is the bug this exists
 * to prevent.
 */

import { sql } from 'drizzle-orm';
import { qualified } from '@oxy.so/db';
import { listings } from '../schema/catalog.js';
import { listingIsDemoExpression } from './demoInventoryRepository.js';

/** How long an untouched private-seller listing stays live. */
export const LISTING_EXPIRY_DAYS = 180;

const DAY_MS = 24 * 60 * 60 * 1_000;

/** Where a listing is in its public life. */
export type ListingLifecycle =
  /** Active, unexpired: it has a public page. */
  | 'live'
  /** Sold: the page is retired (301 to the product or a replacement, else 410). */
  | 'sold'
  /** Removed by its owner or a connector: retired the same way. */
  | 'archived'
  /** Active but derived-expired: retired the same way. */
  | 'expired'
  /** Draft or restricted: never public, never indexed, never confirmed to exist. */
  | 'hidden';

export function listingLifecycle(
  row: {
    readonly status: string;
    readonly ownerType: string;
    readonly updatedAt: Date;
  },
  now: Date,
): ListingLifecycle {
  switch (row.status) {
    case 'active':
      return row.ownerType === 'user' &&
        now.getTime() - row.updatedAt.getTime() > LISTING_EXPIRY_DAYS * DAY_MS
        ? 'expired'
        : 'live';
    case 'sold':
      return 'sold';
    case 'archived':
      return 'archived';
    default:
      return 'hidden';
  }
}

/** The SQL twin of `listingLifecycle(...) === 'live'`, and not demo. */
export function listingIsPubliclyLive() {
  return sql`(
    ${qualified(listings.status)} = 'active'
    and (
      ${qualified(listings.ownerType)} <> 'user'
      or ${qualified(listings.updatedAt)} > now() - make_interval(days => ${LISTING_EXPIRY_DAYS})
    )
    and not ${listingIsDemoExpression()}
  )`;
}
