/**
 * The title and snippet of a product page (SEO M3) — what a price in them may
 * be, and what they do when there is none.
 */

import { describe, expect, it } from 'vitest';
import type { SeoVisibleFacts, SeoVisibleOffer } from '@mercaria/shared-types';
import { MAX_TITLE_CHARACTERS } from '../document.js';
import {
  currentPricedOffers,
  productDocumentTitle,
  productMetaDescription,
} from '../product-copy.js';

function offer(overrides: Partial<SeoVisibleOffer> = {}): SeoVisibleOffer {
  return {
    offerId: 'o',
    checkout: { kind: 'external', host: 'shop.example' },
    price: { known: true, amount: 12_900, currency: 'EUR' },
    availability: { known: true, schema: 'https://schema.org/InStock' },
    sellerName: 'Shop',
    conditionKey: 'new',
    ...overrides,
  };
}

function facts(offers: SeoVisibleOffer[], extra: Partial<SeoVisibleFacts> = {}): SeoVisibleFacts {
  return {
    title: 'Zoom H4n Pro',
    entityName: 'Zoom H4n Pro',
    imageUrls: [],
    breadcrumbs: [],
    gtins: [],
    offers,
    variantNames: [],
    ...extra,
  };
}

describe('productDocumentTitle', () => {
  it('is "{Brand} {Product}: prices and price history | Mercaria" with a current price', () => {
    expect(
      productDocumentTitle({ name: 'H4n Pro', brandName: 'Zoom', hasCurrentPrice: true }),
    ).toBe('Zoom H4n Pro: prices and price history | Mercaria');
  });

  it('does not repeat a brand the product name already starts with', () => {
    expect(
      productDocumentTitle({ name: 'Zoom H4n Pro', brandName: 'Zoom', hasCurrentPrice: true }),
    ).toBe('Zoom H4n Pro: prices and price history | Mercaria');
  });

  it('is "{Product}: details and sellers | Mercaria" with no current price', () => {
    expect(
      productDocumentTitle({ name: 'H4n Pro', brandName: 'Zoom', hasCurrentPrice: false }),
    ).toBe('H4n Pro: details and sellers | Mercaria');
  });

  it('always fits the title limit, keeping the suffix', () => {
    const long = 'A'.repeat(200);
    for (const hasCurrentPrice of [true, false]) {
      const title = productDocumentTitle({ name: long, brandName: 'Brand', hasCurrentPrice });
      expect(title.length).toBeLessThanOrEqual(MAX_TITLE_CHARACTERS);
      expect(title.endsWith('| Mercaria')).toBe(true);
    }
  });

  it('never carries a price', () => {
    expect(
      productDocumentTitle({ name: 'H4n Pro', brandName: 'Zoom', hasCurrentPrice: true }),
    ).not.toMatch(/\d+\.\d{2}/u);
  });
});

describe('currentPricedOffers', () => {
  it('leaves out an unpriced offer and a stale one', () => {
    const current = currentPricedOffers([
      offer(),
      offer({ price: { known: false } }),
      offer({ freshness: 'stale' }),
    ]);
    expect(current).toHaveLength(1);
  });
});

describe('productMetaDescription', () => {
  it('compares current offers in one currency with a stated range', () => {
    expect(
      productMetaDescription({
        facts: facts([offer(), offer({ price: { known: true, amount: 15_900, currency: 'EUR' } })]),
        history: {},
      }),
    ).toBe('Compare 2 current offers for Zoom H4n Pro from 129.00 EUR to 159.00 EUR.');
  });

  it('names the seller and the price of a single current offer', () => {
    expect(productMetaDescription({ facts: facts([offer()]), history: {} })).toBe(
      'Zoom H4n Pro from Shop for 129.00 EUR.',
    );
  });

  it('states no range across currencies', () => {
    const text = productMetaDescription({
      facts: facts([offer(), offer({ price: { known: true, amount: 100, currency: 'USD' } })]),
      history: {},
    });
    expect(text).toBe('Compare 2 current offers for Zoom H4n Pro across EUR, USD.');
  });

  it('mentions the recorded history only when some was recorded', () => {
    expect(
      productMetaDescription({ facts: facts([offer()]), history: { since: '2026-11-02' } }),
    ).toContain('since 2026-11-02');
    expect(productMetaDescription({ facts: facts([offer()]), history: {} })).not.toContain(
      'history',
    );
  });

  it('a STALE price is not quoted as current', () => {
    const text = productMetaDescription({
      facts: facts([offer({ freshness: 'stale' })]),
      history: {},
    });
    expect(text).not.toMatch(/\d+\.\d{2}/u);
    expect(text).toBe('Zoom H4n Pro on Mercaria: sellers.');
  });

  it('with no offer talks about the product’s own specifications', () => {
    const text = productMetaDescription({
      facts: facts([], {
        specifications: [
          { name: 'Channels', value: '4' },
          { name: 'Battery', value: '2 x AA' },
        ],
      }),
      history: {},
    });
    expect(text).toBe('Zoom H4n Pro on Mercaria: specifications (Channels, Battery) and sellers.');
  });
});
