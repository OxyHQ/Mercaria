/**
 * A priced offer with no place to buy it is still a visible, true price.
 *
 * Production's card-market quotes are `informational` offers: a price, a seller and
 * no destination. They used to be dropped from the page facts wholesale, so the page
 * showed no price and `Product` carried no `Offer`. The page facts now keep them,
 * describing only what is true: the price and currency, and no URL, no host and no
 * availability the source did not state.
 */

import { describe, expect, it } from 'vitest';
import type { SeoIndexability, SeoVisibleFacts, SeoVisibleOffer } from '@mercaria/shared-types';
import { composeDocument } from '../document.js';

const ORIGIN = 'https://mercaria.co';
const INDEXABLE: SeoIndexability = { outcome: 'indexable' };

function documentWith(offers: readonly SeoVisibleOffer[]) {
  const facts: SeoVisibleFacts = {
    title: 'A Case for K9',
    entityName: 'A Case for K9',
    description:
      'When this card is activated: you can add one K9 monster from your Deck to your hand.',
    imageUrls: ['https://cdn.example/k9.jpg'],
    breadcrumbs: [
      { name: 'Home', path: '/' },
      { name: 'A Case for K9', path: '/p/a-case-for-k9' },
    ],
    gtins: [],
    offers,
    variantNames: [],
  };
  return composeDocument({
    routeId: 'canonical_product',
    facts,
    canonicalUrl: `${ORIGIN}/p/a-case-for-k9`,
    origin: ORIGIN,
    indexability: INDEXABLE,
  });
}

const QUOTE: SeoVisibleOffer = {
  offerId: 'o-quote',
  price: { known: true, amount: 15, currency: 'EUR' },
  availability: { known: false },
  sellerName: 'Cardmarket',
  sellerPath: '/merchants/cardmarket',
  conditionKey: 'new',
};

describe('an offer with a price and no destination', () => {
  it('is shown with its price, its seller link and an honest "not sold here"', () => {
    const { bodyHtml } = documentWith([QUOTE]);
    expect(bodyHtml).toContain('<td>0.15</td><td>EUR</td>');
    expect(bodyHtml).toContain('<a href="/merchants/cardmarket">Cardmarket</a>');
    expect(bodyHtml).toContain('Not sold through Mercaria');
    expect(bodyHtml).toContain('Availability not stated');
  });

  it('becomes an Offer with the same price and currency, and nothing invented', () => {
    const { structuredData } = documentWith([QUOTE]);
    const product = structuredData.find((node) => node['@type'] === 'Product');
    const offer = product?.offers as Record<string, unknown>;
    expect(offer).toMatchObject({
      '@type': 'Offer',
      price: '0.15',
      priceCurrency: 'EUR',
      seller: { '@type': 'Organization', name: 'Cardmarket' },
    });
    for (const invented of ['url', 'availableAtOrFrom', 'availability']) {
      expect(offer, invented).not.toHaveProperty(invented);
    }
  });

  it('still names the purchase address when there is one', () => {
    const { structuredData } = documentWith([
      { ...QUOTE, checkout: { kind: 'external', host: 'cardmarket.example' } },
    ]);
    const product = structuredData.find((node) => node['@type'] === 'Product');
    expect(product?.offers).toMatchObject({
      availableAtOrFrom: { url: 'https://cardmarket.example' },
    });
  });
});
