/**
 * The brand and shop directories' data (SEO M4).
 *
 * ONE read per directory, used by the SEO document and by the screen's API, so a
 * crawler's copy of `/brands` and a shopper's name the same entries. Only brands
 * with enough real products and shops with enough real stock are listed — the
 * same thresholds the pages are judged by — so the directory never sends a
 * crawler to a page the policy withheld.
 */

import type { SeoDirectoryRead } from '@mercaria/shared-types';
import { getDb } from '../../db/postgres.js';
import { listDirectoryBrands, listDirectoryStores } from '../../db/seo/hubRepository.js';
import { MIN_CATALOGUE_ENTRIES, MIN_SHOP_ENTRIES } from './indexability.js';

/** How many entries a directory lists. */
export const DIRECTORY_LIMIT = 200;

export async function readBrandDirectory(): Promise<SeoDirectoryRead> {
  const rows = await listDirectoryBrands(getDb(), {
    min: MIN_CATALOGUE_ENTRIES,
    limit: DIRECTORY_LIMIT,
  });
  return {
    entries: rows.map((row) => ({ slug: row.slug, name: row.name, count: row.productCount })),
  };
}

export async function readStoreDirectory(): Promise<SeoDirectoryRead> {
  const rows = await listDirectoryStores(getDb(), {
    min: MIN_SHOP_ENTRIES,
    limit: DIRECTORY_LIMIT,
  });
  return {
    entries: rows.map((row) => ({ slug: row.slug, name: row.name, count: row.listingCount })),
  };
}
