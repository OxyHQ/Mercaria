/**
 * The title and the meta description of a canonical product page (SEO M3).
 *
 * Both are built from facts the page displays, and both state a price ONLY
 * while it is a CURRENT observed one — a stale offer, a historical low and an
 * unpriced offer never reach a title or a snippet, and the strings are rebuilt
 * on every resolve, so a price change regenerates them.
 *
 * English and static, like every server-composed string in this domain.
 */

import type { CurrencyCode, SeoVisibleFacts, SeoVisibleOffer } from '@mercaria/shared-types';
import { MAX_TITLE_CHARACTERS } from './document.js';
import { formatSchemaPrice } from './structured-data.js';

const SITE = 'Mercaria';

/** Offers that are current AND priced, with the fields a sentence needs. */
export interface CurrentPricedOffer {
  readonly amount: number;
  readonly currency: CurrencyCode;
  readonly sellerName?: string;
}

/** The offers a title or snippet may talk about: current and priced. */
export function currentPricedOffers(
  offers: readonly SeoVisibleOffer[],
): readonly CurrentPricedOffer[] {
  return offers.flatMap((offer) =>
    offer.freshness !== 'stale' && offer.price.known
      ? [
          {
            amount: offer.price.amount,
            currency: offer.price.currency,
            ...(offer.sellerName === undefined ? {} : { sellerName: offer.sellerName }),
          },
        ]
      : [],
  );
}

function money(amount: number, currency: CurrencyCode): string {
  return `${formatSchemaPrice(amount, currency)} ${currency}`;
}

/**
 * `{Brand} {Product}: prices and price history | Mercaria`.
 *
 * Falls back, in order, to a shorter form that still fits the length limit, and
 * to `{Product}: details and sellers | Mercaria` when there is no current price
 * to compare. The brand is not repeated when the product name already starts
 * with it ("Apple iPhone 16 Pro" by Apple).
 */
export function productDocumentTitle(input: {
  readonly name: string;
  readonly brandName?: string;
  readonly hasCurrentPrice: boolean;
}): string {
  const name = input.name.replace(/\s+/gu, ' ').trim();
  const brand = (input.brandName ?? '').trim();
  const branded =
    brand === '' || name.toLowerCase().startsWith(brand.toLowerCase()) ? name : `${brand} ${name}`;

  const candidates = input.hasCurrentPrice
    ? [
        `${branded}: prices and price history | ${SITE}`,
        `${branded}: prices | ${SITE}`,
        `${name}: prices | ${SITE}`,
      ]
    : [`${name}: details and sellers | ${SITE}`, `${name} | ${SITE}`];

  for (const candidate of candidates) {
    if (candidate.length <= MAX_TITLE_CHARACTERS) return candidate;
  }
  // Even the shortest form is too long: cut the NAME, never the suffix, so the
  // result still says what kind of page it is.
  const suffix = ` | ${SITE}`;
  const room = MAX_TITLE_CHARACTERS - suffix.length;
  return `${name.slice(0, Math.max(1, room - 1)).trimEnd()}…${suffix}`;
}

/** Whether a history section has at least one dated, recorded point. */
export interface HistoryMention {
  /** The first recorded day, `YYYY-MM-DD`, when any point exists. */
  readonly since?: string;
}

/**
 * The meta description: the comparison that is true now, then the history that
 * has been recorded. Never generic — a product with no offer and no history
 * still gets a sentence about ITS specifications or sellers rather than a
 * template shared by the catalogue.
 */
export function productMetaDescription(input: {
  readonly facts: SeoVisibleFacts;
  readonly history: HistoryMention;
}): string {
  const { facts, history } = input;
  const name = facts.entityName;
  const offers = currentPricedOffers(facts.offers);
  const historyClause =
    history.since === undefined ? '' : ` See its recorded price history since ${history.since}.`;

  if (offers.length === 0) {
    const bits: string[] = [];
    if (facts.specifications !== undefined && facts.specifications.length > 0) {
      bits.push(
        `specifications (${facts.specifications
          .slice(0, 3)
          .map((entry) => entry.name)
          .join(', ')})`,
      );
    }
    bits.push('sellers');
    return `${name} on ${SITE}: ${bits.join(' and ')}.${historyClause}`.trim();
  }

  const currencies = new Set(offers.map((offer) => offer.currency));
  if (offers.length === 1) {
    const [only] = offers;
    const seller = only?.sellerName === undefined ? '' : ` from ${only.sellerName}`;
    return `${name}${seller} for ${money(only?.amount ?? 0, only?.currency as CurrencyCode)}.${historyClause}`;
  }
  if (currencies.size === 1) {
    const [currency] = [...currencies] as CurrencyCode[];
    const amounts = offers.map((offer) => offer.amount);
    const low = Math.min(...amounts);
    const high = Math.max(...amounts);
    const range =
      low === high
        ? `at ${money(low, currency as CurrencyCode)}`
        : `from ${money(low, currency as CurrencyCode)} to ${money(high, currency as CurrencyCode)}`;
    return `Compare ${offers.length} current offers for ${name} ${range}.${historyClause}`;
  }
  return `Compare ${offers.length} current offers for ${name} across ${[...currencies].join(', ')}.${historyClause}`;
}
