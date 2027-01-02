/**
 * The published commission is the one ADR 0018 decided: 5% + $0.30 per order on
 * every marketplace card sale in USD — a store's and a private seller's alike —
 * processing included, and nothing on any sale that is not a USD card sale —
 * FairCoin above all.
 *
 * Run through the SAME pure selection and arithmetic checkout runs, so what
 * this pins is what an order is charged, not what the catalogue literally says.
 */

import { describe, expect, it } from 'vitest';
import type { CurrencyCode, OrderSellerType } from '@mercaria/shared-types';
import { FEE_SCHEDULE_CATALOG, type FeeScheduleDefinition } from '../catalog.js';
import { calculateFee, selectFeeSchedule, type EffectiveFeeSchedule } from '../fee-calculation.js';

function effective(definition: FeeScheduleDefinition): EffectiveFeeSchedule {
  return {
    scheduleKey: definition.scheduleKey,
    version: definition.version,
    name: definition.name,
    effectiveStart: definition.effectiveStart,
    effectiveEnd: null,
    eligibleSellerType: definition.eligibleSellerType ?? null,
    eligibleCurrency: definition.eligibleCurrency ?? null,
    percentageBps: definition.percentageBps,
    fixedFeeAmount: definition.fixedFee?.amount ?? null,
    fixedFeeCurrency: definition.fixedFee?.currency ?? null,
    minFeeMinor: null,
    maxFeeMinor: null,
    taxTreatment: definition.taxTreatment ?? 'unknown',
    refundPolicy: 'proportional',
    termsVersion: definition.termsVersion,
  };
}

/**
 * The versions IN FORCE: a later version of a key is a DRAFT until an operator
 * activates it (`catalog.ts`), and activating one supersedes the version before —
 * so at most one version of a key is ever selectable at once, and the published
 * commission this file pins is the lowest version of each key.
 */
const IN_FORCE = FEE_SCHEDULE_CATALOG.filter((entry) => entry.version === 1);
const schedules = IN_FORCE.map(effective);
// The instant the newest in-force version takes effect: derived from the
// catalogue rather than a literal, so the real clock never overtakes it.
const at = new Date(Math.max(...IN_FORCE.map((entry) => entry.effectiveStart.getTime())));

function select(sellerType: OrderSellerType, currency: CurrencyCode) {
  return selectFeeSchedule({ schedules, facts: { sellerType, currency }, at });
}

function feeOn(subtotalMinor: number, sellerType: OrderSellerType = 'store'): number {
  const schedule = select(sellerType, 'USD');
  if (!schedule) throw new Error(`no USD ${sellerType} schedule in the catalogue`);
  return calculateFee({
    schedule,
    currency: 'USD',
    lines: [{ lineTotalMinor: subtotalMinor, discountMinor: 0 }],
  }).feeMinor;
}

describe('the published marketplace commission (ADR 0018)', () => {
  it('holds no EUR schedule: the unpublished EUR rate is retired, not kept', () => {
    expect(FEE_SCHEDULE_CATALOG.some((entry) => entry.eligibleCurrency === 'EUR')).toBe(false);
    expect(select('store', 'EUR')).toBeUndefined();
  });

  it('charges 5% + $0.30 per order on a store’s USD card sale', () => {
    expect(feeOn(10_000)).toBe(530); // $100.00 → $5.30
    expect(feeOn(2_000)).toBe(130); // $20.00 → $1.30
    expect(feeOn(999)).toBe(80); // $9.99 → 49.95¢ rounds half-up to 50¢, + 30¢
  });

  it('never charges more than the item subtotal', () => {
    expect(feeOn(25)).toBe(25);
  });

  it('charges nothing on a FairCoin sale', () => {
    expect(select('store', 'FAIR')).toBeUndefined();
    expect(select('user', 'FAIR')).toBeUndefined();
  });

  it('charges a private seller’s USD card sale exactly what a store’s is charged', () => {
    for (const subtotal of [10_000, 2_000, 999, 25]) {
      expect(feeOn(subtotal, 'user')).toBe(feeOn(subtotal, 'store'));
    }
  });

  it('keeps the store and private-seller schedules disjoint, under separate keys', () => {
    // Disjoint, or `selectFeeSchedule` refuses the order as ambiguous; separate
    // keys, or activating the private sellers' version would supersede the
    // stores' and ask every store to accept again (ADR 0018 D3).
    const store = select('store', 'USD');
    const user = select('user', 'USD');
    expect(store?.eligibleSellerType).toBe('store');
    expect(user?.eligibleSellerType).toBe('user');
    expect(store?.scheduleKey).not.toBe(user?.scheduleKey);
    expect(store?.termsVersion).not.toBe(user?.termsVersion);
  });

  it('offers a private seller the same words a store accepts', () => {
    for (const version of [1, 2]) {
      const [store, user] = (['store', 'user'] as const).map((type) =>
        FEE_SCHEDULE_CATALOG.find(
          (entry) =>
            entry.version === version &&
            entry.eligibleSellerType === type &&
            entry.eligibleCurrency === 'USD',
        ),
      );
      expect(user?.merchantSummary).toBe(store?.merchantSummary);
    }
  });

  it('every version is unique by key and version', () => {
    const ids = FEE_SCHEDULE_CATALOG.map((entry) => `${entry.scheduleKey}@${entry.version}`);
    expect(new Set(ids).size).toBe(ids.length);
  });

  /**
   * ADR 0022's terms for a direct charge: 2% of the item subtotal, no fixed part, chosen by
   * the owners on 2027-01-01. The BREAK-EVEN against v1 would have been 2.1% — the
   * seller pays the processor's fee itself now (modelled at ADR 0018's 2.9% + $0.30),
   * so v1's fee less that is 2.1% + $0 — and the test pins the decision as exactly
   * that distance from it: Oxy ~0.1 point worse off, the seller ~0.1 better.
   */
  it('publishes the direct-charge terms at the owners’ 2%, a tenth of a point under the break-even', () => {
    const drafts = FEE_SCHEDULE_CATALOG.filter((entry) => entry.version === 2);
    expect(drafts.map((entry) => entry.scheduleKey).sort()).toEqual([
      'marketplace-card',
      'marketplace-card-individual',
    ]);
    for (const draft of drafts) {
      expect(draft.percentageBps).toBe(200);
      expect(draft.fixedFee).toBeUndefined();
      expect(draft.eligibleCurrency).toBe('USD');
      expect(draft.merchantSummary).toMatch(/charged directly on your own payment account/);
      // The Seller Terms' words (clause 8.2): 2% of the item subtotal after discounts, capped at
      // that subtotal, no fixed part, Stripe's processing fees deducted from the seller separately.
      expect(draft.merchantSummary).toMatch(/2% of the item subtotal after discounts/);
      expect(draft.merchantSummary).toMatch(/delivery and tax are never included/i);
      expect(draft.merchantSummary).not.toMatch(/whole charge/);
      expect(draft.merchantSummary).toMatch(/never exceeds that subtotal/);
      expect(draft.merchantSummary).toMatch(/returned in proportion/);
      expect(draft.merchantSummary).toContain(
        'Payment processing fees charged by Stripe are deducted from your Stripe account separately and are not included in this commission.',
      );
      expect(draft.merchantSummary).toMatch(/fee schedule you accept prevails/);
      expect(draft.merchantSummary).not.toMatch(/0\.30|\$0/);
      expect(draft.merchantSummary).not.toMatch(/processing is included/i);
      const v1 = FEE_SCHEDULE_CATALOG.find(
        (entry) => entry.version === 1 && entry.scheduleKey === draft.scheduleKey,
      );
      expect(v1?.termsVersion).not.toBe(draft.termsVersion);
    }
    const v2 = drafts.map(effective);
    const v1 = FEE_SCHEDULE_CATALOG.filter((entry) => entry.version === 1).map(effective);
    const on = (schedule: EffectiveFeeSchedule | undefined, subtotalMinor: number) =>
      schedule
        ? calculateFee({
            schedule,
            currency: 'USD',
            lines: [{ lineTotalMinor: subtotalMinor, discountMinor: 0 }],
          }).feeMinor
        : Number.NaN;
    const pick = (list: EffectiveFeeSchedule[]) =>
      list.find((schedule) => schedule.eligibleSellerType === 'store');
    for (const subtotal of [2_000, 10_000, 50_000]) {
      const processor = Math.round(subtotal * 0.029) + 30;
      // What the seller pays all-in under v2, against v1's fee: cheaper by 0.1% of
      // the subtotal (to within a unit of rounding).
      const sellerSaves = on(pick(v1), subtotal) - (on(pick(v2), subtotal) + processor);
      expect(Math.abs(sellerSaves - subtotal * 0.001)).toBeLessThanOrEqual(1);
    }
  });
});
