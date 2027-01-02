/**
 * The application fee Mercaria states on a seller's DIRECT card charge (ADR 0022 D5).
 *
 * PURE: money in, fee out. The fee is **2% of that seller's item subtotal after
 * discounts**, rounded half-up once in minor units and never more than that subtotal.
 * Delivery and tax are not in it — they are not parameters here, so they cannot enter
 * by accident. That is ADR 0018's fee base (`discounted_item_subtotal`) and its
 * arithmetic (`calculateFee`: half-up once, capped at the base), reused rather than
 * restated, so the fee a seller is charged, the fee the terms describe and the fee the
 * schedule engine snapshots share ONE definition.
 *
 * It is stated to Peable EXPLICITLY, including when it is zero: Peable applies its own
 * default (2% of the WHOLE charge, delivery and tax included) only when none is sent,
 * and `"0"` takes no fee — so a zero computed here is sent, never left for the default
 * to fill.
 */

import type { CurrencyCode } from '@mercaria/shared-types';
import { calculateFee, type EffectiveFeeSchedule, type FeeBasisLine } from './fee-calculation.js';

/** 2%, in basis points: the owners' rate (2027-01-01), shared with the v2 terms in `catalog.ts`. */
export const DIRECT_CHARGE_FEE_BPS = 200;

/** A percentage and nothing else: no fixed part, no clamp, any seller, any currency. */
const DIRECT_CHARGE_SCHEDULE: EffectiveFeeSchedule = {
  scheduleKey: 'direct-charge',
  version: 0,
  name: 'Direct charge application fee',
  effectiveStart: new Date(0),
  effectiveEnd: null,
  eligibleSellerType: null,
  eligibleCurrency: null,
  percentageBps: DIRECT_CHARGE_FEE_BPS,
  fixedFeeAmount: null,
  fixedFeeCurrency: null,
  minFeeMinor: null,
  maxFeeMinor: null,
  taxTreatment: 'unknown',
  refundPolicy: 'proportional',
  termsVersion: 'direct-charge',
};

/**
 * The fee on one seller's charge, in minor units of `currency`.
 *
 * @param lines The seller's purchased lines — each line's presentment total and the
 *   item-level discount allocated to it, across ALL of the seller's orders in the
 *   charge. Nothing else about the order is an input.
 */
export function directChargeFeeMinor(
  lines: readonly FeeBasisLine[],
  currency: CurrencyCode,
): number {
  return calculateFee({ schedule: DIRECT_CHARGE_SCHEDULE, currency, lines }).feeMinor;
}
