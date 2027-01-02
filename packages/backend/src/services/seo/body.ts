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
import { buildRoutePath, routeIsLive } from './routes.js';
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
  if (section.chart !== undefined) parts.push(renderChart(section.chart));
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

/** The exact decimal string the JSON-LD emits for this offer's price, or `undefined`. */
export function displayAmount(offer: SeoVisibleOffer): string | undefined {
  if (!offer.price.known) return undefined;
  return formatSchemaPrice(offer.price.amount, offer.price.currency);
}

/**
 * The condition headings, in the order the page shows them. A fixed list walked
 * in order: nothing is sorted, so the display order is a statement here and not
 * an outcome of a comparator.
 */
const CONDITION_GROUP_LABELS = [
  'New',
  'Refurbished',
  'Used',
  'For parts',
  'Condition not stated',
] as const;

/** The heading an offer's condition is grouped under. */
function conditionGroupOf(key: string | undefined): (typeof CONDITION_GROUP_LABELS)[number] {
  if (key === 'new' || key === 'open_box') return 'New';
  if (key === 'refurbished_manufacturer' || key === 'refurbished_seller') return 'Refurbished';
  if (key?.startsWith('used_')) return 'Used';
  if (key === 'for_parts') return 'For parts';
  return 'Condition not stated';
}

/** `2026-12-01` from an ISO instant. The page states dates, never times. */
function dateOf(iso: string | undefined): string | undefined {
  return iso === undefined ? undefined : iso.slice(0, 10);
}

function shippingText(offer: SeoVisibleOffer): string {
  const shipping = offer.shipping;
  if (shipping === undefined || !shipping.known) return 'Unknown';
  if (shipping.amount === 0) return 'Free';
  return `${formatSchemaPrice(shipping.amount, shipping.currency)} ${shipping.currency}`;
}

function renderOfferRow(offer: SeoVisibleOffer): string {
  const condition =
    offer.conditionKey !== undefined && offer.conditionKey in CONDITION_LABELS
      ? CONDITION_LABELS[offer.conditionKey as ItemConditionKey]
      : 'Condition not stated';
  const amount = displayAmount(offer);
  const currency = offer.price.known ? offer.price.currency : undefined;
  const availability = offer.availability.known
    ? (AVAILABILITY_LABELS[offer.availability.schema] ?? 'Availability not stated')
    : 'Availability not stated';
  const checked = dateOf(offer.lastCheckedAt);
  const stale = offer.freshness === 'stale';
  const lastChecked =
    checked === undefined ? 'Not recorded' : stale ? `Last seen ${checked} (not current)` : checked;
  const seller = escapeHtml(offer.sellerName ?? 'Seller not named');
  const sellerCell =
    offer.sellerPath === undefined ? seller : link(offer.sellerPath, offer.sellerName ?? 'Seller');
  const where =
    offer.checkout === undefined
      ? 'Not sold through Mercaria'
      : offer.checkout.kind === 'mercaria'
        ? link(offer.checkout.url, 'Buy on Mercaria')
        : `Sold on ${escapeHtml(offer.checkout.host)}`;
  return (
    `<tr><td>${sellerCell}</td><td>${escapeHtml(condition)}</td>` +
    `<td>${escapeHtml(amount ?? 'Price not published')}</td>` +
    `<td>${escapeHtml(currency ?? '—')}</td><td>${escapeHtml(shippingText(offer))}</td>` +
    `<td>${escapeHtml(availability)}</td><td>${escapeHtml(lastChecked)}</td><td>${where}</td></tr>`
  );
}

const OFFER_TABLE_HEAD =
  '<thead><tr><th scope="col">Seller</th><th scope="col">Condition</th>' +
  '<th scope="col">Item price</th><th scope="col">Currency</th><th scope="col">Shipping</th>' +
  '<th scope="col">Availability</th><th scope="col">Last checked</th>' +
  '<th scope="col">Buy</th></tr></thead>';

/**
 * Offers, grouped by condition: one table per group, in a stable group order and
 * each group in the page's own ranked order. A stale offer is listed with the
 * date it was last seen; it is not part of the structured data.
 */
function renderOffers(offers: readonly SeoVisibleOffer[]): string {
  if (offers.length === 0) return '';
  const tables = CONDITION_GROUP_LABELS.flatMap((label) => {
    const rows = offers
      .filter((offer) => conditionGroupOf(offer.conditionKey) === label)
      .map((offer) => renderOfferRow(offer));
    if (rows.length === 0) return [];
    return [
      `<h3>${escapeHtml(label)}</h3><table><caption>${escapeHtml(label)} offers</caption>` +
        `${OFFER_TABLE_HEAD}<tbody>${rows.join('')}</tbody></table>`,
    ];
  }).join('');
  return `<section id="offers"><h2>Offers</h2>${tables}</section>`;
}

/** A line chart as inline SVG. Recorded values only, in order, never smoothed. */
function renderChart(chart: NonNullable<SeoBodySection['chart']>): string {
  const { values } = chart;
  if (values.length < 2) return '';
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const width = 300;
  const height = 80;
  const points = values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * width;
      const y = height - ((value - min) / span) * (height - 8) - 4;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  return (
    `<svg role="img" aria-label="${escapeHtml(chart.title)}" viewBox="0 0 ${width} ${height}" ` +
    `width="${width}" height="${height}"><title>${escapeHtml(chart.title)}</title>` +
    `<desc>${escapeHtml(chart.description)}</desc>` +
    `<polyline fill="none" stroke="currentColor" stroke-width="2" points="${points}"/></svg>`
  );
}

function renderSpecifications(
  specifications: NonNullable<SeoVisibleFacts['specifications']>,
): string {
  if (specifications.length === 0) return '';
  const rows = specifications
    .map(
      (entry) =>
        `<tr><th scope="row">${escapeHtml(entry.name)}</th><td>${escapeHtml(entry.value)}</td></tr>`,
    )
    .join('');
  return `<section id="specifications"><h2>Specifications</h2><table><caption>Specifications</caption><tbody>${rows}</tbody></table></section>`;
}

/**
 * The site's own way in, as crawlable links in every page's footer: the
 * category tree, the brand and shop directories. A page with no category, brand
 * or seller of its own (a product nobody sells yet) would otherwise link nowhere
 * but the home page, and a crawler arriving on it could go no deeper.
 */
const FOOTER_BROWSE: readonly {
  id: 'category_index' | 'brand_index' | 'store_index';
  label: string;
}[] = [
  { id: 'category_index', label: 'All categories' },
  { id: 'brand_index', label: 'Brands' },
  { id: 'store_index', label: 'Shops' },
];

function renderFooterNav(): string {
  const links = FOOTER_BROWSE.filter((entry) => routeIsLive(entry.id))
    .map((entry) => `<li>${link(buildRoutePath(entry.id), entry.label)}</li>`)
    .join('');
  return links === '' ? '' : `<nav aria-label="Browse Mercaria"><ul>${links}</ul></nav>`;
}

/**
 * Render the body for one page.
 *
 * Pure: no database, no config. Returns a single `<div id="seo-content">`.
 */
export function renderSeoBody(facts: SeoVisibleFacts): string {
  const parts: string[] = [];

  if (facts.sectionsOnly === true) {
    for (const section of facts.sections ?? []) parts.push(renderSection(section));
    return (
      `<div id="${SEO_BODY_ELEMENT_ID}" style="flex:1;flex-direction:column;overflow:auto;` +
      `padding:0 24px 24px;font-family:system-ui,sans-serif;line-height:1.5">${parts.join('')}</div>`
    );
  }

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
    parts.push(
      `<p>Brand: ${facts.brandPath === undefined ? escapeHtml(facts.brandName) : link(facts.brandPath, facts.brandName)}</p>`,
    );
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
  if (facts.specifications !== undefined) parts.push(renderSpecifications(facts.specifications));
  for (const section of facts.sections ?? []) parts.push(renderSection(section));

  return (
    `<div id="${SEO_BODY_ELEMENT_ID}" style="flex:1;flex-direction:column;overflow:auto;` +
    'padding:24px;font-family:system-ui,sans-serif;line-height:1.5"><main>' +
    `${parts.join('')}</main><footer>${renderFooterNav()}<p>${link('/', 'Mercaria')} — buy and sell new and ` +
    'secondhand items. Made by <a href="https://oxy.so/">Oxy</a>.</p></footer></div>'
  );
}
