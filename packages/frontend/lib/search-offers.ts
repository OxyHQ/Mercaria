import type {
  CatalogPriceConditionScope,
  CatalogProductCardOffers,
  SearchProductResult,
} from '@mercaria/shared-types';

/**
 * A product result's offers, in the shape the catalogue card renders.
 *
 * ABSENT when the search reported no offer summary — the product has no current
 * eligible offer (`SearchProductResult.offerSummary`), which the card says in
 * its own words rather than printing a price somebody could not pay.
 *
 * The condition scope is derived from the groups the current offers actually
 * cover: an offer with no stated condition has no group, so a product whose only
 * offer is unstated reads "Condition not stated" instead of borrowing "New".
 */
export function searchResultOffers(
  result: SearchProductResult,
): CatalogProductCardOffers | undefined {
  if (result.offerSummary === undefined) return undefined;
  const hasNew = result.conditionGroups.includes('new');
  const hasUsed = result.conditionGroups.some((group) => group !== 'new');
  const conditionScope: CatalogPriceConditionScope = hasNew
    ? hasUsed
      ? 'mixed'
      : 'new'
    : hasUsed
      ? 'used'
      : 'unknown';
  return {
    summary: result.offerSummary,
    conditionGroups: result.conditionGroups,
    conditionScope,
  };
}
