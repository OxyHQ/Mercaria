/**
 * The hub pages' content (SEO M4): the lists a category, a brand, a shop, a
 * directory and the home page render, as crawlable links.
 *
 * Every list is a set of plain `<a href>` to a CANONICAL address — a product's
 * `/p/:slug`, an unattached listing's `/products/:id`, a shop's `/stores/:handle`
 * — never to a redirecting id, and every list comes from `hubRepository.ts`'s
 * three rules (real inventory, something to buy, canonical URL). The page body
 * and the `ItemList` structured data are built from the SAME entries, so the
 * list a crawler is told about is the list a shopper sees.
 *
 * Thresholds are constants here so the page, the directory and the sitemap judge
 * a hub by one number.
 */

import type { SeoBodyLink, SeoBodySection } from '@mercaria/shared-types';
import type { HubEntry, HubListingEntry } from '../../db/seo/hubRepository.js';
import { buildRoutePath } from './routes.js';

/** How many entries a hub lists on its first page. */
export const HUB_ENTRY_LIMIT = 24;

export { MIN_CATALOGUE_ENTRIES as MIN_HUB_ENTRIES, MIN_SHOP_ENTRIES } from './indexability.js';

export function productLinks(entries: readonly HubEntry[]): SeoBodyLink[] {
  return entries.map((entry) => ({
    name: entry.name,
    path: buildRoutePath('canonical_product', entry.slug),
  }));
}

export function listingLinks(entries: readonly HubListingEntry[]): SeoBodyLink[] {
  return entries.map((entry) => ({
    name: entry.title,
    path: buildRoutePath('legacy_listing', entry.id),
  }));
}

export function categoryLinks(entries: readonly HubEntry[]): SeoBodyLink[] {
  return entries.map((entry) => ({
    name: entry.name,
    path: buildRoutePath('category_browse', entry.slug),
  }));
}

function section(
  id: string,
  heading: string,
  links: readonly SeoBodyLink[],
): SeoBodySection | undefined {
  return links.length === 0 ? undefined : { id, heading, links };
}

function present(items: readonly (SeoBodySection | undefined)[]): SeoBodySection[] {
  return items.filter((item): item is SeoBodySection => item !== undefined);
}

/** A category: its subcategories, then what is for sale in it. */
export function categoryHub(input: {
  readonly children: readonly HubEntry[];
  readonly products: readonly HubEntry[];
  readonly listings: readonly HubListingEntry[];
}): { sections: SeoBodySection[]; itemList: SeoBodyLink[] } {
  const products = productLinks(input.products);
  const listings = listingLinks(input.listings);
  return {
    sections: present([
      section('subcategories', 'Subcategories', categoryLinks(input.children)),
      section('products', 'Products', products),
      section('items-for-sale', 'Items for sale', listings),
    ]),
    itemList: [...products, ...listings],
  };
}

/** A brand: its products. */
export function brandHub(products: readonly HubEntry[]): {
  sections: SeoBodySection[];
  itemList: SeoBodyLink[];
} {
  const links = productLinks(products);
  return { sections: present([section('products', 'Products', links)]), itemList: links };
}

/** A shop: its main categories and its stock. */
export function shopHub(input: {
  readonly categories: readonly HubEntry[];
  readonly listings: readonly HubListingEntry[];
}): { sections: SeoBodySection[]; itemList: SeoBodyLink[] } {
  const listings = listingLinks(input.listings);
  return {
    sections: present([
      section('categories', 'Main categories', categoryLinks(input.categories)),
      section('items-for-sale', 'Items for sale', listings),
    ]),
    itemList: listings,
  };
}

/** The `/explore` tree: every published category, nested one level under its parent. */
export function categoryTreeSections(
  all: readonly (HubEntry & { readonly id: string; readonly parentId: string | null })[],
): { sections: SeoBodySection[]; itemList: SeoBodyLink[] } {
  const roots = all.filter((category) => category.parentId === null);
  const sections = roots.map<SeoBodySection>((root) => ({
    id: `category-${root.slug}`,
    heading: root.name,
    links: [
      { name: `All ${root.name}`, path: buildRoutePath('category_browse', root.slug) },
      ...categoryLinks(all.filter((category) => category.parentId === root.id)),
    ],
  }));
  return { sections, itemList: categoryLinks(roots) };
}
