/**
 * The page BODY a crawler reads without running JavaScript (SEO M2).
 *
 * The Cloudflare Worker used to splice only `<head>` metadata, so a catalog URL
 * answered 200 with an empty `#root` — a correct title above a blank page.
 * This module renders what the shopper sees, as escaped HTML, from the SAME
 * {@link SeoVisibleFacts} the head and the JSON-LD are built from:
 *
 *  - one `<h1>` (the entity's name), breadcrumbs as real `<a href>` links,
 *  - the description, the images with alt text, brand and identifiers,
 *  - the offers as a table whose prices are the exact strings the JSON-LD
 *    emits (`formatSchemaPrice` + the offer's own currency), so the visible
 *    price and the structured price cannot differ,
 *  - every further {@link SeoBodySection}: hub link lists, price history,
 *    related products.
 *
 * ## Same content for everyone
 *
 * The worker puts this inside `#root`, where React replaces it on mount — the
 * home page's pattern (`public/_seo.js`). It is hidden by a CSS rule only
 * while JavaScript runs (no flash of the snapshot) and never removed for a
 * crawler, so a reader with JavaScript and one without are shown the same
 * facts. Nothing here is cloaked: every fact is also drawn by the app.
 *
 * ## Escaping
 *
 * Every string that reaches the output goes through {@link escapeHtml}; there
 * is no raw-HTML member on any input type, so an author's description cannot
 * inject markup. Links are accepted only as absolute PATHS on this origin
 * (`/p/x`), never a scheme or a protocol-relative `//host`, so a hostile
 * facts value cannot produce a `javascript:` or off-site anchor either.
 */

import type {
  ItemConditionKey,
  SeoBodyLink,
  SeoBodySection,
  SeoVisibleFacts,
  SeoVisibleOffer,
} from '@mercaria/shared-types';
import { escapeHtml } from './head.js';
import { formatSchemaPrice } from './structured-data.js';

/** The element id the worker injects and the hide rule targets. */
export const SEO_BODY_ELEMENT_ID = 'seo-content';

/** How many images the snapshot shows — the gallery's first screen, not all of it. */
const MAX_BODY_IMAGES = 8;

/** Display names for #90's nine condition keys. English, like every server-composed string here. */
const CONDITION_LABELS: Readonly<Record<ItemConditionKey, string>> = {
  new: 'New',
  open_box: 'Open box',
  refurbished_manufacturer: 'Refurbished by the manufacturer',
  refurbished_seller: 'Refurbished by the seller',
  used_like_new: 'Used — like new',
  used_good: 'Used — good',
  used_fair: 'Used — fair',
  used_poor: 'Used — poor',
  for_parts: 'For parts',
};

const AVAILABILITY_LABELS: Readonly<Record<string, string>> = {
  'https://schema.org/InStock': 'In stock',
  'https://schema.org/OutOfStock': 'Out of stock',
  'https://schema.org/PreOrder': 'Pre-order',
};

/** A path on this origin, or `undefined` for anything that is not one. */
function safePath(path: string): string | undefined {
  return path.startsWith('/') && !path.startsWith('//') ? path : undefined;
}

function link(path: string, label: string): string {
  const safe = safePath(path);
  return safe === undefined
    ? escapeHtml(label)
    : `<a href="${escapeHtml(safe)}">${escapeHtml(label)}</a>`;
}

function renderLinks(links: readonly SeoBodyLink[]): string {
  const items = links
    .map((entry) => {
      const note = entry.note === undefined ? '' : ` <span>${escapeHtml(entry.note)}</span>`;
      return `<li>${link(entry.path, entry.name)}${note}</li>`;
    })
    .join('');
  return items === '' ? '' : `<ul>${items}</ul>`;
}

function renderSection(section: SeoBodySection): string {
  const id = section.id === undefined ? '' : ` id="${escapeHtml(section.id)}"`;
  const parts = [`<h2>${escapeHtml(section.heading)}</h2>`];
  for (const paragraph of section.paragraphs ?? []) parts.push(`<p>${escapeHtml(paragraph)}</p>`);
  if (section.table !== undefined) {
    const { caption, headers, rows } = section.table;
    parts.push(
      `<table><caption>${escapeHtml(caption)}</caption><thead><tr>${headers
        .map((header) => `<th scope="col">${escapeHtml(header)}</th>`)
        .join('')}</tr></thead><tbody>${rows
        .map((row) => `<tr>${row.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`)
        .join('')}</tbody></table>`,
    );
  }
  if (section.links !== undefined) parts.push(renderLinks(section.links));
  return `<section${id}>${parts.join('')}</section>`;
}

/** The exact price string the JSON-LD emits for this offer, or `undefined`. */
export function displayPrice(offer: SeoVisibleOffer): string | undefined {
  if (!offer.price.known) return undefined;
  return `${formatSchemaPrice(offer.price.amount, offer.price.currency)} ${offer.price.currency}`;
}

function renderOffers(offers: readonly SeoVisibleOffer[]): string {
  if (offers.length === 0) return '';
  const rows = offers
    .map((offer) => {
      const condition =
        offer.conditionKey !== undefined && offer.conditionKey in CONDITION_LABELS
          ? CONDITION_LABELS[offer.conditionKey as ItemConditionKey]
          : 'Condition not stated';
      const price = displayPrice(offer) ?? 'Price not published';
      const availability = offer.availability.known
        ? (AVAILABILITY_LABELS[offer.availability.schema] ?? 'Availability not stated')
        : 'Availability not stated';
      const where =
        offer.checkout.kind === 'mercaria'
          ? link(offer.checkout.url, 'Buy on Mercaria')
          : `Sold on ${escapeHtml(offer.checkout.host)}`;
      return (
        `<tr><td>${escapeHtml(offer.sellerName ?? 'Seller not named')}</td>` +
        `<td>${escapeHtml(condition)}</td><td>${escapeHtml(price)}</td>` +
        `<td>${escapeHtml(availability)}</td><td>${where}</td></tr>`
      );
    })
    .join('');
  return (
    '<section id="offers"><h2>Offers</h2><table><caption>Current offers</caption><thead><tr>' +
    '<th scope="col">Seller</th><th scope="col">Condition</th><th scope="col">Price</th>' +
    '<th scope="col">Availability</th><th scope="col">Where</th></tr></thead>' +
    `<tbody>${rows}</tbody></table></section>`
  );
}

/**
 * Render the body for one page.
 *
 * Pure: no database, no config. Returns a single `<div id="seo-content">`.
 */
export function renderSeoBody(facts: SeoVisibleFacts): string {
  const parts: string[] = [];

  if (facts.breadcrumbs.length > 0) {
    const crumbs = facts.breadcrumbs
      .map((crumb, index) =>
        index === facts.breadcrumbs.length - 1
          ? `<li aria-current="page">${escapeHtml(crumb.name)}</li>`
          : `<li>${link(crumb.path, crumb.name)}</li>`,
      )
      .join('');
    parts.push(`<nav aria-label="Breadcrumb"><ol>${crumbs}</ol></nav>`);
  }

  parts.push(`<h1>${escapeHtml(facts.entityName)}</h1>`);

  if (facts.brandName !== undefined && facts.brandName.trim() !== '') {
    parts.push(`<p>Brand: ${escapeHtml(facts.brandName)}</p>`);
  }
  if (facts.description !== undefined && facts.description.trim() !== '') {
    parts.push(`<p>${escapeHtml(facts.description)}</p>`);
  }
  if (facts.rating !== undefined && facts.rating.count > 0) {
    parts.push(
      `<p>Rated ${escapeHtml(String(facts.rating.value))} out of 5 from ` +
        `${escapeHtml(String(facts.rating.count))} reviews</p>`,
    );
  }

  facts.imageUrls.slice(0, MAX_BODY_IMAGES).forEach((url, index) => {
    const alt = index === 0 ? facts.entityName : `${facts.entityName} — image ${index + 1}`;
    parts.push(
      `<img src="${escapeHtml(url)}" alt="${escapeHtml(alt)}" loading="lazy" decoding="async" ` +
        'style="max-width:320px;height:auto">',
    );
  });

  const identifiers: string[] = [];
  if (facts.gtins.length > 0) identifiers.push(`GTIN: ${facts.gtins.join(', ')}`);
  if (facts.mpn !== undefined && facts.mpn.trim() !== '') identifiers.push(`MPN: ${facts.mpn}`);
  if (identifiers.length > 0) parts.push(`<p>${escapeHtml(identifiers.join(' · '))}</p>`);

  if (facts.variantNames.length > 0) {
    parts.push(
      '<section id="configurations"><h2>Configurations</h2><ul>' +
        facts.variantNames.map((name) => `<li>${escapeHtml(name)}</li>`).join('') +
        '</ul></section>',
    );
  }

  parts.push(renderOffers(facts.offers));
  for (const section of facts.sections ?? []) parts.push(renderSection(section));

  return (
    `<div id="${SEO_BODY_ELEMENT_ID}" style="flex:1;flex-direction:column;overflow:auto;` +
    'padding:24px;font-family:system-ui,sans-serif;line-height:1.5"><main>' +
    `${parts.join('')}</main><footer><p>${link('/', 'Mercaria')} — buy and sell new and ` +
    'secondhand items. Made by <a href="https://oxy.so/">Oxy</a>.</p></footer></div>'
  );
}
