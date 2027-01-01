/**
 * When a private seller's activity suggests they are trading (Omnibus Directive;
 * DSA Art. 30), ask them to declare again.
 *
 * The thresholds are the DAC7 ones (Directive 2021/514, Annex V): 30 sales in a
 * calendar year is the same line past which Oxy has to report a goods seller, and
 * it is a line a regulator already draws for "more than occasional". Counting is
 * by PAID orders (`pending_payment` and `cancelled` excluded), read from `orders`;
 * no amount is compared here, so no currency conversion happens (the EUR
 * consideration test belongs to the DAC7 rollup, which holds the FX snapshots).
 *
 * A re-prompt is a STAMP (`seller_profiles.reprompt_required_at`), not a block on
 * live sales: the seller is asked at their next listing or settings visit, and a
 * fresh declaration clears it.
 */

import {
  countSellerPaidOrdersInYear,
  markRepromptRequired,
} from '../../db/sellerCompliance/sellerComplianceRepository.js';
import { findSellerProfile } from '../../db/buyers/sellerProfileRepository.js';

/** Paid sales in one calendar year past which a private seller is asked to re-declare. */
export const PRIVATE_SELLER_SALES_REPROMPT_THRESHOLD = 30;

/** Pure: does this sales count suggest commercial trading? */
export function suggestsTrading(paidSalesInYear: number): boolean {
  return paidSalesInYear >= PRIVATE_SELLER_SALES_REPROMPT_THRESHOLD;
}

/**
 * Evaluate one seller after a sale. Stamps the re-prompt when a declared private
 * seller crosses the line; a trader, or a seller who has not declared, is not
 * re-prompted (the publish gate already asks the latter).
 */
export async function evaluateReprompt(
  oxyUserId: string,
  now: Date = new Date(),
): Promise<{ repromptRequired: boolean }> {
  const profile = await findSellerProfile(oxyUserId);
  if (profile?.legalType !== 'private') return { repromptRequired: false };
  if (profile.repromptRequiredAt !== null) return { repromptRequired: true };
  const { count } = await countSellerPaidOrdersInYear(oxyUserId, now.getUTCFullYear());
  if (!suggestsTrading(count)) return { repromptRequired: false };
  await markRepromptRequired(oxyUserId, now);
  return { repromptRequired: true };
}
