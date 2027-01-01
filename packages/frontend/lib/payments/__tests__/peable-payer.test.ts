import { describe, expect, it } from 'vitest';
import type { CheckoutPaymentStatus, PaymentStatus } from '@mercaria/shared-types';
import {
  checkoutReturnUrl,
  groupPaymentStatus,
  nextPaymentToPay,
  paymentStatusOf,
  sheetOutcome,
} from '../peable-payer';

describe('the 3-D Secure return', () => {
  it('returns to the polling route with the group only', () => {
    expect(checkoutReturnUrl('https://mercaria.co', 'group-1')).toBe(
      'https://mercaria.co/checkout/return?checkoutGroupId=group-1',
    );
  });
});

describe('what the sheet is told', () => {
  it('shows paid only when the server says the payment succeeded', () => {
    expect(sheetOutcome('succeeded')).toBe('succeeded');
    expect(sheetOutcome('canceled')).toBe('failed');
  });

  it('keeps waiting on every other answer, a declined attempt included', () => {
    for (const status of ['created', 'requires_action', 'processing', 'failed'] as const) {
      expect(sheetOutcome(status)).toBeNull();
    }
    expect(sheetOutcome(undefined)).toBeNull();
  });
});

/** A status of a card cart with one direct-charge payment per seller (ADR 0022). */
function cart(...statuses: PaymentStatus[]): CheckoutPaymentStatus {
  return {
    checkoutGroupId: 'group-1',
    ...(statuses[0] ? { status: statuses[0] } : {}),
    payments: statuses.map((status, index) => ({
      paymentId: `pay-${String(index)}`,
      status,
      provider: 'peable_direct' as const,
      amount: { amount: 1_000, currency: 'USD' as const },
      orderIds: [`order-${String(index)}`],
    })),
    orders: [],
  };
}

describe('a card cart of several sellers: one payment each (ADR 0022)', () => {
  it('reads each payment by its own id', () => {
    const data = cart('succeeded', 'created');
    expect(paymentStatusOf(data, 'pay-0')).toBe('succeeded');
    expect(paymentStatusOf(data, 'pay-1')).toBe('created');
    expect(paymentStatusOf(data, 'missing')).toBeUndefined();
    expect(paymentStatusOf(undefined, 'pay-0')).toBeUndefined();
  });

  it('falls back to the one payment of a status with no list', () => {
    expect(paymentStatusOf({ checkoutGroupId: 'g', status: 'processing', orders: [] }, 'x')).toBe(
      'processing',
    );
  });

  it('is succeeded only when EVERY payment is paid, never on the first alone', () => {
    expect(groupPaymentStatus(cart('succeeded', 'succeeded'))).toBe('succeeded');
    expect(groupPaymentStatus(cart('succeeded', 'created'))).toBe('created');
    expect(groupPaymentStatus(cart('succeeded', 'processing', 'created'))).toBe('processing');
  });

  it('is canceled once every payment is over and one was given up on', () => {
    expect(groupPaymentStatus(cart('succeeded', 'canceled'))).toBe('canceled');
    expect(groupPaymentStatus(cart('canceled', 'canceled'))).toBe('canceled');
  });

  it('answers a single payment and an empty status as before', () => {
    expect(groupPaymentStatus({ checkoutGroupId: 'g', status: 'succeeded', orders: [] })).toBe(
      'succeeded',
    );
    expect(groupPaymentStatus({ checkoutGroupId: 'g', orders: [] })).toBeUndefined();
    expect(groupPaymentStatus(undefined)).toBeUndefined();
  });

  it('points at the first seller still to pay', () => {
    const handoffs = [{ paymentId: 'pay-0' }, { paymentId: 'pay-1' }, { paymentId: 'pay-2' }];
    expect(nextPaymentToPay(handoffs, cart('created', 'created', 'created'))).toBe(0);
    expect(nextPaymentToPay(handoffs, cart('succeeded', 'created', 'created'))).toBe(1);
    expect(nextPaymentToPay(handoffs, cart('succeeded', 'canceled', 'failed'))).toBe(2);
    expect(nextPaymentToPay(handoffs, cart('succeeded', 'succeeded', 'succeeded'))).toBe(-1);
  });
});
