/**
 * The readiness conjunction and the state derivation, as truth tables.
 *
 * These are the two functions a checkout gate ultimately consults, and they are
 * pure precisely so they can be tested exhaustively without a database or a
 * gateway. ADR 0001 D9 is a conjunction, and the failure that matters is a
 * conjunct silently dropped — so every conjunct gets its own case where it
 * alone is false, which is the shape that fails if `&&` becomes `||` or a term
 * is deleted.
 */

import { describe, expect, it } from 'vitest';
import { PEABLE_MERCHANT_TERMS_VERSION } from '@peable.to/contracts/vocabulary/connect';
import {
  type AccountSnapshot,
  deriveOnboardingState,
  isPaymentReady,
  safeReasonCodes,
  toAccountState,
} from '../account-readiness.js';

/** A snapshot that satisfies every conjunct — the base each case perturbs by one. */
function readySnapshot(overrides: Partial<AccountSnapshot> = {}): AccountSnapshot {
  return {
    cardOpened: true,
    chargesEnabled: true,
    payoutsEnabled: true,
    // A DIRECT-charge account (ADR 0022 D8): it can take cards, and carries NO transfers
    // capability at all — which must not make it unready.
    cardPaymentsCapability: 'active',
    // Peable's own verdict that a direct charge can be made here (required to be true).
    directChargesReady: true,
    payable: false,
    // The seller accepted the CURRENT payment terms (ADR 0022 D6).
    termsVersion: PEABLE_MERCHANT_TERMS_VERSION,
    currentlyDue: 0,
    eventuallyDue: 0,
    pastDue: 0,
    pendingVerification: 0,
    disabledReasonCodes: [],
    ...overrides,
  };
}

describe('a FairCoin-only account (ADR 0019 D2)', () => {
  it('has no card half, so its card verdict is not_connected rather than action_required', () => {
    expect(
      deriveOnboardingState(
        readySnapshot({ cardOpened: false, payoutsEnabled: false, payable: false }),
      ),
    ).toBe('not_connected');
  });
});

describe('isPaymentReady — ADR 0001 D9', () => {
  it('is true when every conjunct holds', () => {
    expect(isPaymentReady(readySnapshot())).toBe(true);
  });

  it.each([
    ['payouts are disabled', { payoutsEnabled: false }],
    ['the account cannot charge cards', { chargesEnabled: false }],
    ['the card-payments capability is pending', { cardPaymentsCapability: 'pending' as const }],
    ['the card-payments capability is inactive', { cardPaymentsCapability: 'inactive' as const }],
    ['the card-payments capability was never reported', { cardPaymentsCapability: undefined }],
    ['the gateway says direct charges are not ready', { directChargesReady: false }],
    [
      'the gateway did not report direct_charges_ready at all',
      { directChargesReady: undefined as unknown as boolean },
    ],
    ['the seller never accepted the payment terms', { termsVersion: undefined }],
    ['the seller accepted an OLDER version of the payment terms', { termsVersion: '2020-01-01.0' }],
    ['a requirement is currently due', { currentlyDue: 1 }],
    ['a requirement is past due', { pastDue: 1 }],
    ['the provider gave a disabling reason', { disabledReasonCodes: ['requirements.past_due'] }],
  ])('is false when %s', (_label, overrides: Partial<AccountSnapshot>) => {
    expect(isPaymentReady(readySnapshot(overrides))).toBe(false);
  });

  it('is ready for a card-only direct-charge account with no transfers capability (ADR 0022 D8)', () => {
    const direct = readySnapshot({ transfersCapability: undefined, payable: false });
    expect(isPaymentReady(direct)).toBe(true);
    expect(isPaymentReady(readySnapshot({ transfersCapability: 'inactive', payable: false }))).toBe(
      true,
    );
  });

  it('does not depend on the platform-charge model’s transfers capability or payable verdict', () => {
    for (const transfersCapability of ['active', 'pending', 'inactive', undefined] as const) {
      for (const payable of [true, false]) {
        expect(isPaymentReady(readySnapshot({ transfersCapability, payable }))).toBe(true);
      }
    }
  });

  it('requires the gateway’s own direct-charge verdict to be true, whatever the parts say', () => {
    expect(isPaymentReady(readySnapshot({ directChargesReady: true }))).toBe(true);
    // False, or absent, beats every part that looks fine: it is the input that also covers
    // what Mercaria cannot see, so it fails closed.
    expect(isPaymentReady(readySnapshot({ directChargesReady: false }))).toBe(false);
    expect(
      isPaymentReady(readySnapshot({ directChargesReady: undefined as unknown as boolean })),
    ).toBe(false);
  });

  it('ignores eventually-due requirements, which are collected but not blocking', () => {
    expect(isPaymentReady(readySnapshot({ eventuallyDue: 4 }))).toBe(true);
  });
});

describe('deriveOnboardingState', () => {
  it('is ready when the conjunction holds', () => {
    expect(deriveOnboardingState(readySnapshot())).toBe('ready');
  });

  it.each([['rejected.fraud'], ['rejected.something_new'], ['listed'], ['platform_paused']])(
    'is disabled for the terminal reason %s, even with everything else enabled',
    (reason) => {
      expect(deriveOnboardingState(readySnapshot({ disabledReasonCodes: [reason] }))).toBe(
        'disabled',
      );
    },
  );

  it('is restricted when something is past due, and that beats review', () => {
    expect(
      deriveOnboardingState(readySnapshot({ pastDue: 1, disabledReasonCodes: ['under_review'] })),
    ).toBe('restricted');
  });

  it('is under review when the provider names review as the reason', () => {
    expect(
      deriveOnboardingState(
        readySnapshot({ payoutsEnabled: false, disabledReasonCodes: ['under_review'] }),
      ),
    ).toBe('under_review');
  });

  it('is under review when nothing is asked and verification or the capability is pending', () => {
    expect(
      deriveOnboardingState(readySnapshot({ pendingVerification: 2, payoutsEnabled: false })),
    ).toBe('under_review');
    expect(deriveOnboardingState(readySnapshot({ cardPaymentsCapability: 'pending' }))).toBe(
      'under_review',
    );
  });

  it('is action required for a freshly opened account with requirements due', () => {
    expect(
      deriveOnboardingState({
        cardOpened: true,
        chargesEnabled: false,
        payoutsEnabled: false,
        cardPaymentsCapability: 'inactive',
        directChargesReady: false,
        payable: false,
        currentlyDue: 3,
        eventuallyDue: 3,
        pastDue: 0,
        pendingVerification: 0,
        disabledReasonCodes: ['requirements.past_due'],
      }),
    ).toBe('action_required');
  });
});

describe('safeReasonCodes', () => {
  it('keeps a machine token and drops prose to `other`', () => {
    expect(safeReasonCodes('requirements.past_due')).toEqual(['requirements.past_due']);
    expect(safeReasonCodes('Your account was flagged by J. Smith')).toEqual(['other']);
  });

  it('is empty for no reason at all', () => {
    expect(safeReasonCodes(null)).toEqual([]);
    expect(safeReasonCodes('  ')).toEqual([]);
  });
});

describe('toAccountState', () => {
  it('carries the observation time and the derived verdict, never a stored ready flag', () => {
    const syncedAt = new Date('2025-03-14T10:00:00.000Z');
    const state = toAccountState(readySnapshot({ defaultCurrency: 'EUR' }), syncedAt);
    expect(state).toMatchObject({
      onboardingState: 'ready',
      payoutsEnabled: true,
      defaultCurrency: 'EUR',
      syncedAt,
    });
    expect(state).not.toHaveProperty('ready');
  });
});
