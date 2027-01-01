/**
 * The second-hand hub and its category pages (SEO M6/M7): what they list, and
 * the one read the SEO document and the storefront screen share.
 *
 * `/second-hand` and `/second-hand/:handle` are the targets for "used X"
 * searches. They are approved SINGLE-FACET landings, not a filter: the set is
 * one category of live second-hand listings, with a unique title and H1, a
 * self-canonical, and an index verdict from five eligible listings. Anything
 * finer (condition, price, location, sort) stays `noindex,follow` on the browse
 * screens and is in no sitemap.
 */

import type { SecondHandRead, SeoBodyLink, SeoBodySection } from '@mercaria/shared-types';
import { getDb } from '../../db/postgres.js';
import { findCategorySeoRow } from '../../db/seo/seoRepository.js';
import {
  countSecondHandListings,
  listSecondHandCategories,
  listSecondHandListings,
} from '../../db/seo/hubRepository.js';
import { MIN_SECOND_HAND_ENTRIES } from './indexability.js';
import { buildRoutePath } from './routes.js';

/** How many listings a second-hand page lists on its first page. */
export const SECOND_HAND_LISTING_LIMIT = 24;

/** The read behind `/second-hand` (no category) or `/second-hand/:handle`. */
export async function readSecondHand(category?: {
  readonly slug: string;
  readonly name: string;
}): Promise<SecondHandRead> {
  const db = getDb();
  const [listings, total, categories] = await Promise.all([
    listSecondHandListings(db, {
      ...(category === undefined ? {} : { categorySlug: category.slug }),
      limit: SECOND_HAND_LISTING_LIMIT,
    }),
    countSecondHandListings(db, category?.slug),
    category === undefined
      ? listSecondHandCategories(db, { min: MIN_SECOND_HAND_ENTRIES, limit: 48 })
      : Promise.resolve([]),
  ]);
  return {
    ...(category === undefined ? {} : { category }),
    categories,
    listings,
    total,
  };
}

/** The page's sections: category links (hub only) and the latest listings. */
export function secondHandSections(read: SecondHandRead): {
  sections: SeoBodySection[];
  itemList: SeoBodyLink[];
} {
  const listings: SeoBodyLink[] = read.listings.map((entry) => ({
    name: entry.title,
    path: buildRoutePath('legacy_listing', entry.id),
  }));
  const sections: SeoBodySection[] = [];
  if (read.categories.length > 0) {
    sections.push({
      id: 'categories',
      heading: 'Second-hand by category',
      links: read.categories.map((category) => ({
        name: category.name,
        path: buildRoutePath('second_hand_category', category.slug),
        note: `${category.count} listings`,
      })),
    });
  }
  sections.push(
    listings.length === 0
      ? { id: 'listings', heading: 'Latest listings', paragraphs: ['Nothing is listed here yet.'] }
      : { id: 'listings', heading: 'Latest listings', links: listings },
  );
  return { sections, itemList: listings };
}

/**
 * The read for a request's `category` handle: the hub when there is none, the
 * category page's when it names a published, active category, and `undefined`
 * (a 404) when it names anything else.
 */
export async function readSecondHandForHandle(
  handle: string | undefined,
): Promise<SecondHandRead | undefined> {
  if (handle === undefined || handle === '') return readSecondHand();
  const category = await findCategorySeoRow(getDb(), handle);
  if (!category || category.lifecycle !== 'published' || !category.isActive) return undefined;
  return readSecondHand({ slug: category.slug, name: category.name });
}
