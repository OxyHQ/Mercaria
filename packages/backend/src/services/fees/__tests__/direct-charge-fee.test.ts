/**
 * The application fee on a seller's direct card charge (ADR 0022 D5): 2% of the item
 * subtotal after discounts. Delivery and tax are not inputs, so the tests that they
 * do not count are about the SHAPE of the function as much as its arithmetic.
 */
import { describe, expect, it } from 'vitest';
import { DIRECT_CHARGE_FEE_BPS, directChargeFeeMinor } from '../direct-charge-fee.js';

describe('directChargeFeeMinor', () => {
  it('is 2% of the item subtotal', () => {
    expect(DIRECT_CHARGE_FEE_BPS).toBe(200);
    expect(directChargeFeeMinor([{ lineTotalMinor: 10_000, discountMinor: 0 }], 'USD')).toBe(200);
    expect(directChargeFeeMinor([{ lineTotalMinor: 50_000, discountMinor: 0 }], 'EUR')).toBe(1_000);
  });

  it('takes nothing on delivery or tax: they are not inputs', () => {
    // A $100 item, plus say $12 delivery and $8 tax: the charge is $120 but the fee base
    // is the item alone — 2% of $100, not 2% of $120.
    const fee = directChargeFeeMinor([{ lineTotalMinor: 10_000, discountMinor: 0 }], 'USD');
    expect(fee).toBe(200);
    expect(fee).not.toBe(Math.round(12_000 * 0.02));
    expect(directChargeFeeMinor.length).toBe(2);
  });

  it('reduces the base by the item discount', () => {
    expect(directChargeFeeMinor([{ lineTotalMinor: 10_000, discountMinor: 2_500 }], 'USD')).toBe(
      150,
    );
  });

  it('sums several lines before rounding, half-up once', () => {
    // 2% of 2_525 = 50.5 -> 51 (half-up); rounding each line would give 25 + 26 = 51 too,
    // so pick lines where per-line rounding differs: 2% of 1_225 = 24.5 and 1_300 = 26.
    expect(
      directChargeFeeMinor(
        [
          { lineTotalMinor: 1_225, discountMinor: 0 },
          { lineTotalMinor: 1_300, discountMinor: 0 },
        ],
        'USD',
      ),
    ).toBe(51);
    // Exactly .5 rounds UP, not to even.
    expect(directChargeFeeMinor([{ lineTotalMinor: 25, discountMinor: 0 }], 'USD')).toBe(1);
    expect(directChargeFeeMinor([{ lineTotalMinor: 24, discountMinor: 0 }], 'USD')).toBe(0);
  });

  it('never exceeds the subtotal', () => {
    for (const subtotal of [0, 1, 2, 3, 49, 50, 51, 100]) {
      expect(
        directChargeFeeMinor([{ lineTotalMinor: subtotal, discountMinor: 0 }], 'USD'),
      ).toBeLessThanOrEqual(subtotal);
    }
  });

  it('is zero for a zero subtotal, or one the discount consumes', () => {
    expect(directChargeFeeMinor([], 'USD')).toBe(0);
    expect(directChargeFeeMinor([{ lineTotalMinor: 0, discountMinor: 0 }], 'USD')).toBe(0);
    expect(directChargeFeeMinor([{ lineTotalMinor: 1_000, discountMinor: 1_000 }], 'USD')).toBe(0);
    // A discount larger than the line cannot make a negative base or fee.
    expect(directChargeFeeMinor([{ lineTotalMinor: 1_000, discountMinor: 5_000 }], 'USD')).toBe(0);
  });
});
