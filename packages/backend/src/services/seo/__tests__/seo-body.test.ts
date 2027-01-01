/**
 * The server-rendered body (SEO M2) — what a crawler reads with no JavaScript.
 *
 * Three claims, each of which a mock-free unit test can hold:
 *
 *  1. **It is the same facts as the head and the JSON-LD.** The price in the
 *     offer table is byte-identical to the JSON-LD `price` + `priceCurrency`,
 *     so "every JSON-LD price equals a visible price" is a property of one
 *     formatter rather than two.
 *  2. **Everything is escaped and only paths are linked.** A hostile name,
 *     description or link target cannot inject markup, a `javascript:` URL or
 *     an off-site anchor.
 *  3. **No public template renders an empty body.** Every route that resolves a
 *     document carries exactly one `<h1>`, and the smoke list below is
 *     exhaustive over `PublicRouteId` so a new template fails the build until it
 *     is given a body — the guard that stops an empty catalog page shipping.
 */

import { describe, expect, it } from 'vitest';
import { PUBLIC_ROUTE_IDS, type PublicRouteId, type SeoVisibleFacts } from '@mercaria/shared-types';
import { composeDocument } from '../document.js';
import { renderSeoBody, SEO_BODY_ELEMENT_ID } from '../body.js';

const ORIGIN = 'https://mercaria.co';

function facts(overrides: Partial<SeoVisibleFacts> = {}): SeoVisibleFacts {
  return {
    title: 'Warhammer: Chaosbane',
    entityName: 'Warhammer: Chaosbane',
    description: 'An action RPG set in the Warhammer Fantasy world, playable solo or in co-op.',
    imageUrls: ['https://cdn.example/a.jpg', 'https://cdn.example/b.jpg'],
    breadcrumbs: [
      { name: 'Home', path: '/' },
      { name: 'Games', path: '/categories/games' },
      { name: 'Warhammer: Chaosbane', path: '/p/warhammer-chaosbane' },
    ],
    brandName: 'Bigben',
    gtins: ['3499550368215'],
    mpn: 'WH-CB',
    offers: [
      {
        offerId: 'o1',
        checkout: { kind: 'external', host: 'www.gog.com' },
        price: { known: true, amount: 149, currency: 'EUR' },
        availability: { known: true, schema: 'https://schema.org/InStock' },
        sellerName: 'GOG.com',
        conditionKey: 'new',
      },
    ],
    variantNames: ['PC'],
    ...overrides,
  };
}

describe('renderSeoBody', () => {
  const html = renderSeoBody(facts());

  it('is one element with one h1 carrying the entity name', () => {
    expect(html.startsWith(`<div id="${SEO_BODY_ELEMENT_ID}"`)).toBe(true);
    expect(html.match(/<h1>/gu)).toHaveLength(1);
    expect(html).toContain('<h1>Warhammer: Chaosbane</h1>');
  });

  it('renders breadcrumbs as crawlable links, the last one as text', () => {
    expect(html).toContain('<a href="/">Home</a>');
    expect(html).toContain('<a href="/categories/games">Games</a>');
    expect(html).toContain('<li aria-current="page">Warhammer: Chaosbane</li>');
  });

  it('renders the description, brand, identifiers and images with alt text', () => {
    expect(html).toContain('An action RPG set in the Warhammer Fantasy world');
    expect(html).toContain('Brand: Bigben');
    expect(html).toContain('GTIN: 3499550368215');
    expect(html).toContain('MPN: WH-CB');
    expect(html).toContain('<img src="https://cdn.example/a.jpg" alt="Warhammer: Chaosbane"');
    expect(html).toContain('alt="Warhammer: Chaosbane — image 2"');
  });

  it('renders an offer table whose price is exactly what the JSON-LD says', () => {
    const document = composeDocument({
      routeId: 'canonical_product',
      facts: facts(),
      canonicalUrl: `${ORIGIN}/p/warhammer-chaosbane`,
      origin: ORIGIN,
      indexability: { outcome: 'indexable' },
    });
    const product = document.structuredData.find((node) => node['@type'] === 'Product');
    const offer = product?.offers as { price: string; priceCurrency: string };
    expect(offer.price).toBe('1.49');
    expect(html).toContain(`<td>${offer.price}</td><td>${offer.priceCurrency}</td>`);
    expect(html).toContain('<td>GOG.com</td>');
    expect(html).toContain('<td>New</td>');
    expect(html).toContain('Sold on www.gog.com');
    expect(document.bodyHtml).toBe(html);
  });

  it('says plainly when a price, a seller or a condition is not known', () => {
    const out = renderSeoBody(
      facts({
        offers: [
          {
            offerId: 'o2',
            checkout: { kind: 'external', host: 'shop.example' },
            price: { known: false },
            availability: { known: false },
          },
        ],
      }),
    );
    expect(out).toContain('Price not published');
    expect(out).toContain('Seller not named');
    expect(out).toContain('Condition not stated');
    expect(out).toContain('Availability not stated');
    expect(out).not.toMatch(/\b0\.00\b/u);
  });

  it('renders sections: a heading, a table, and links to canonical paths', () => {
    const out = renderSeoBody(
      facts({
        sections: [
          {
            id: 'price-history',
            heading: 'Price history',
            table: {
              caption: 'Recorded prices',
              headers: ['Date', 'Price'],
              rows: [['2026-12-01', '1.49 EUR']],
            },
          },
          {
            heading: 'Related',
            links: [{ name: 'Other game', path: '/p/other-game', note: '2 offers' }],
          },
        ],
      }),
    );
    expect(out).toContain('<section id="price-history"><h2>Price history</h2>');
    expect(out).toContain('<th scope="col">Date</th>');
    expect(out).toContain('<td>2026-12-01</td>');
    expect(out).toContain('<a href="/p/other-game">Other game</a> <span>2 offers</span>');
  });
});

describe('escaping and link safety', () => {
  const hostile = '<script>alert(1)</script>"\'&';
  const html = renderSeoBody(
    facts({
      entityName: hostile,
      description: hostile,
      brandName: hostile,
      imageUrls: ['https://cdn.example/"><script>x</script>.jpg'],
      breadcrumbs: [
        { name: 'Home', path: '/' },
        { name: 'Bad', path: 'javascript:alert(1)' },
        { name: 'Offsite', path: '//evil.example/x' },
        { name: hostile, path: '/p/x' },
      ],
      sections: [
        {
          heading: hostile,
          paragraphs: [hostile],
          links: [{ name: hostile, path: 'https://evil.example/' }],
        },
      ],
    }),
  );

  it('never emits a raw script tag', () => {
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('links only absolute paths on this origin', () => {
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('evil.example');
    expect(html).not.toMatch(/href="\/\//u);
  });
});

describe('every public template renders a non-empty body', () => {
  /**
   * One minimal-but-real set of facts per route. The record is TOTAL over
   * `PublicRouteId`, so adding a route without deciding its body is a compile
   * error here.
   */
  const SMOKE: Readonly<Record<PublicRouteId, SeoVisibleFacts>> = {
    home: facts({ entityName: 'Mercaria', offers: [], variantNames: [], imageUrls: [] }),
    canonical_product: facts(),
    legacy_listing: facts({
      offers: [
        {
          offerId: 'l1',
          checkout: { kind: 'mercaria', url: '/products/l1' },
          price: { known: true, amount: 2_000, currency: 'EUR' },
          availability: { known: true, schema: 'https://schema.org/InStock' },
          sellerName: 'A seller',
          conditionKey: 'used_good',
        },
      ],
    }),
    native_store: facts({ entityName: 'The Oxy Store', offers: [], gtins: [] }),
    native_store_legacy: facts({ entityName: 'Legacy', offers: [] }),
    seller: facts({ entityName: 'A seller', offers: [] }),
    brand: facts({ entityName: 'Bigben', offers: [], gtins: [] }),
    product_family: facts({ entityName: 'Warhammer', offers: [], gtins: [] }),
    merchant: facts({ entityName: 'GOG.com', offers: [], gtins: [] }),
    category_browse: facts({ entityName: 'Games', offers: [], gtins: [] }),
    category_index: facts({ entityName: 'Explore', offers: [], gtins: [] }),
    deals: facts({ entityName: 'Deals', offers: [], gtins: [] }),
    price_tracker: facts({ entityName: 'Price tracker', offers: [], gtins: [] }),
    brand_index: facts({ entityName: 'Brands', offers: [], gtins: [] }),
    store_index: facts({ entityName: 'Shops', offers: [], gtins: [] }),
    second_hand: facts({ entityName: 'Second-hand', offers: [], gtins: [] }),
    second_hand_category: facts({ entityName: 'Second-hand Games', offers: [], gtins: [] }),
  };

  it('covers every route id', () => {
    expect(Object.keys(SMOKE).sort()).toEqual([...PUBLIC_ROUTE_IDS].sort());
  });

  it.each(Object.entries(SMOKE))('%s', (routeId, routeFacts) => {
    const document = composeDocument({
      routeId: routeId as PublicRouteId,
      facts: routeFacts,
      canonicalUrl: `${ORIGIN}/x`,
      origin: ORIGIN,
      indexability: { outcome: 'indexable' },
    });
    expect(document.bodyHtml.match(/<h1>[^<]+<\/h1>/gu)).toHaveLength(1);
    expect(document.bodyHtml).toMatch(/<a href="\//u);
    expect(document.bodyHtml.length).toBeGreaterThan(200);
  });
});
