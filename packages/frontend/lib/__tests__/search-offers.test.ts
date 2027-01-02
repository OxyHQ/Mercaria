import { describe, expect, it } from 'vitest';
import type { ConditionGroup, SearchProductResult } from '@mercaria/shared-types';
import { searchResultOffers } from '../search-offers';

const ID = '01a147fa-b9c4-7d19-91e8-b24e23b281fd';

function product(overrides: Partial<SearchProductResult> = {}): SearchProductResult {
  return {
    kind: 'product',
    canonicalProductId: ID,
    slug: 'warhammer-chaosbane-d547c3f894',
    name: 'Warhammer: Chaosbane',
    matchStages: ['exact_name'],
    relevance: 1,
    conditionGroups: [],
    ...overrides,
  } as SearchProductResult;
}

const summary = {
  canonicalProductId: ID,
  currentOfferCount: 1,
  availability: 'in_stock' as const,
  lowestPrice: { amount: 149, currency: 'EUR' },
  warningOfferCount: 0,
};

describe('searchResultOffers', () => {
  it("carries the search's own lowest price and offer count through untouched", () => {
    const offers = searchResultOffers(product({ offerSummary: summary }));
    expect(offers?.summary).toBe(summary);
    expect(offers?.summary.lowestPrice).toEqual({ amount: 149, currency: 'EUR' });
    expect(offers?.summary.currentOfferCount).toBe(1);
  });

  it('is absent, never a zero price, when the search reported no offer summary', () => {
    expect(searchResultOffers(product())).toBeUndefined();
  });

  it.each<[ConditionGroup[], string]>([
    [[], 'unknown'],
    [['new'], 'new'],
    [['used'], 'used'],
    [['refurbished'], 'used'],
    [['new', 'used'], 'mixed'],
  ])('reads conditions %j as scope %s', (conditionGroups, scope) => {
    const offers = searchResultOffers(product({ offerSummary: summary, conditionGroups }));
    expect(offers?.conditionScope).toBe(scope);
  });
});
