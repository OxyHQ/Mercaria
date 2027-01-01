/**
 * The legal ruling's one list of providers, and the function that enforces it at
 * the ingestion boundary.
 */

import { describe, expect, it } from 'vitest';
import type { NormalizedSourceRecord } from '@mercaria/shared-types';
import {
  isScrapedStorefrontProvider,
  SCRAPED_STOREFRONT_PROVIDERS,
  SHOPIFY_STOREFRONT_PROVIDER,
  withoutScrapedStorefrontContent,
} from '../scraped-content.js';

function record(overrides: Partial<NormalizedSourceRecord> = {}): NormalizedSourceRecord {
  return {
    title: 'VEGA FLORENTIK BORDEAUX',
    identifiers: [],
    options: [{ name: 'Size', value: '40' }],
    media: ['https://cdn.shopify.com/a.jpg', 'https://cdn.shopify.com/b.jpg'],
    description: 'Fabricados a mano en Portugal',
    price: { amount: 17_900, currency: 'EUR' },
    availability: 'in_stock',
    sourceUrl: 'https://pompeiibrand.com/products/vega?variant=1',
    productGroupKey: '15632690119004',
    brandHint: 'Pompeii',
    facts: [{ key: 'shopify.vendor', value: 'Pompeii' }],
    ...overrides,
  } as NormalizedSourceRecord;
}

describe('which providers are scraped storefronts', () => {
  it('is the Shopify storefront provider, and the authorized connector is NOT one', () => {
    expect(SCRAPED_STOREFRONT_PROVIDERS).toEqual([SHOPIFY_STOREFRONT_PROVIDER]);
    expect(isScrapedStorefrontProvider('shopify_storefront')).toBe(true);
    // The merchant-authorized connector's provider id, and every other feed.
    for (const provider of ['shopify', 'woocommerce', 'awin', 'ebay', 'scryfall', '']) {
      expect(isScrapedStorefrontProvider(provider), provider).toBe(false);
    }
    // EXACT, never a prefix or a substring.
    expect(isScrapedStorefrontProvider('shopify_storefront_extra')).toBe(false);
    expect(isScrapedStorefrontProvider('my_shopify_storefront')).toBe(false);
    expect(isScrapedStorefrontProvider(null)).toBe(false);
    expect(isScrapedStorefrontProvider(undefined)).toBe(false);
  });
});

describe('withoutScrapedStorefrontContent', () => {
  it('removes the photographs and the description and nothing else', () => {
    const before = record();
    const after = withoutScrapedStorefrontContent(before);
    expect(after.media).toEqual([]);
    expect(after.description).toBeUndefined();
    expect('description' in after).toBe(false);
    // The four kept facts, and the structure that identifies the product.
    expect(after.title).toBe(before.title);
    expect(after.price).toEqual(before.price);
    expect(after.availability).toBe('in_stock');
    expect(after.sourceUrl).toBe(before.sourceUrl);
    expect(after.productGroupKey).toBe(before.productGroupKey);
    expect(after.options).toEqual(before.options);
    expect(after.brandHint).toBe('Pompeii');
    expect(after.facts).toEqual(before.facts);
    // The input is not mutated.
    expect(before.media).toHaveLength(2);
    expect(before.description).toBe('Fabricados a mano en Portugal');
  });

  it('takes a description off even when there is no photograph, and the reverse', () => {
    expect(withoutScrapedStorefrontContent(record({ media: [] })).description).toBeUndefined();
    const photoOnly = withoutScrapedStorefrontContent(record({ description: undefined }));
    expect(photoOnly.media).toEqual([]);
  });

  it('returns the SAME object when there is nothing to take off', () => {
    const clean = record({ media: [], description: undefined });
    expect(withoutScrapedStorefrontContent(clean)).toBe(clean);
  });
});
