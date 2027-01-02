/**
 * ADR 0001 D9's readiness verdict, as a pure function of what a rail reported.
 *
 * The adapter reduces its own account object to an {@link AccountSnapshot}
 * (`peable/accounts.ts`); this file turns a snapshot into the ONE stored verdict,
 * `provider_accounts.onboarding_state`, and into the repository's state input.
 * Nothing downstream re-derives it: the checkout gate compares the stored value
 * to one literal (`provider-account.service.ts`).
 *
 * Split out of the adapter so the derivation is a truth table a test can walk
 * without a gateway, and so it is written once whatever rail reports the facts.
 */

import { PEABLE_MERCHANT_TERMS_VERSION } from '@peable.to/contracts/vocabulary/connect';
import type { ProviderCapabilityStatus, ProviderOnboardingState } from '@mercaria/shared-types';
import type { ProviderAccountState } from '../../db/payments/providerAccountRepository.js';

/** A rail's account reduced to what Mercaria stores. */
export interface AccountSnapshot {
  /** Whether the account may itself charge cards — a conjunct of direct-charge readiness (ADR 0022 D8). */
  chargesEnabled: boolean;
  payoutsEnabled: boolean;
  /**
   * The account's CARD-PAYMENTS capability: what a direct charge needs (ADR 0022 D8).
   * Absent is not active — readiness fails closed on a report that does not say.
   */
  cardPaymentsCapability?: ProviderCapabilityStatus;
  /**
   * The rail's own verdict that a direct charge can be made on this account
   * (`direct_charges_ready`): the same check a payment makes when it is created.
   * REQUIRED to be `true` — it is the one input that also covers what Mercaria cannot
   * see (how the account was configured at the provider), so a report that omits it, or
   * says `false`, is not ready however the parts below look.
   */
  directChargesReady: boolean;
  /**
   * The TRANSFERS capability — what a seller needs to be paid a transfer under the
   * platform-charge model, and nothing a direct charge uses. Kept for the payments
   * opened before ADR 0022, whose transfers still settle only to an account that has
   * it (`settleOneOrder`); it is NOT a readiness conjunct.
   */
  transfersCapability?: ProviderCapabilityStatus;
  /** The rail's "will a transfer settle now" — likewise the legacy model's, not readiness's. */
  payable: boolean;
  currentlyDue: number;
  eventuallyDue: number;
  pastDue: number;
  pendingVerification: number;
  deadlineAt?: Date;
  disabledReasonCodes: readonly string[];
  defaultCurrency?: string;
  /**
   * Whether the account has a CARD half at all. A seller who opened FairCoin
   * alone (ADR 0019 D2) has none, and its card verdict is `not_connected` —
   * never `action_required`, which would send them to finish a KYC flow they
   * never started.
   */
  cardOpened: boolean;
  /** The card half's country, when it has one. */
  country?: string;
  /**
   * The agreement version the seller accepted for card payments, as the gateway
   * reports it. A direct charge (ADR 0022) is refused for an account that has not
   * accepted the CURRENT one, so readiness requires it.
   */
  termsVersion?: string;
  /** The FairCoin half, as the same read observed it; absent when there is none. */
  faircoin?: ProviderAccountState['faircoin'];
}

/**
 * `disabled_reason` values from which an account does not recover by finishing
 * onboarding.
 *
 * Every `rejected.*` is matched by PREFIX rather than enumerated, so a value the
 * acquirer adds later lands on the safe side: a rejection Mercaria does not
 * recognise is still a rejection, and treating it as `action_required` would
 * send the seller round a hosted flow that cannot help them.
 */
const TERMINAL_DISABLED_REASONS: ReadonlySet<string> = new Set([
  'listed',
  'platform_paused',
  'other',
]);

/** Reasons that mean the provider is deciding — nothing for the seller to do. */
const REVIEW_DISABLED_REASONS: ReadonlySet<string> = new Set([
  'under_review',
  'requirements.pending_verification',
]);

/**
 * A machine token, and nothing that could be a sentence or a name.
 *
 * Applied to every reason code before it is stored, because these are shown to
 * the account's owner and the field is a string whose value set is the
 * provider's. Anything that does not match becomes `other` — information is
 * lost deliberately, and the alternative is forwarding whatever a provider put
 * in a free-text-capable field into Mercaria's database and UI.
 */
const REASON_CODE_SHAPE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/;

/** A provider's `disabled_reason`, reduced to safe machine tokens. */
export function safeReasonCodes(reason: string | null | undefined): readonly string[] {
  if (typeof reason !== 'string' || reason.trim() === '') return [];
  return [REASON_CODE_SHAPE.test(reason) ? reason : 'other'];
}

function isTerminallyDisabled(codes: readonly string[]): boolean {
  return codes.some((code) => code.startsWith('rejected.') || TERMINAL_DISABLED_REASONS.has(code));
}

/**
 * ADR 0001 D9's readiness conjunction, as ADR 0022 D8 restated it for a direct
 * charge, and the ONLY place it is written.
 *
 * The account can charge cards (`charges_enabled`, the card-payments capability
 * active, and the rail's own `direct_charges_ready` verdict, which must be `true`), the seller
 * accepted the CURRENT payment terms, payouts are enabled, nothing is due or past
 * due, and there is no disabling reason. The transfers capability and `payable`
 * were the platform-charge model's conjuncts — an account opened for direct
 * charges carries card payments only, so requiring them made every such seller
 * permanently unready — and are gone from it. Every conjunct fails closed: a
 * report that omits one is not a report that it holds.
 *
 * `currentlyDue === 0` is stricter than the ADR's own summary line, which names
 * only `past_due`. It is deliberate: a requirement that is merely `currently_due`
 * becomes `past_due` on a deadline nobody is watching, and the difference is a
 * seller who is ready on Monday and has failing checkouts on Tuesday morning.
 */
export function isPaymentReady(snapshot: AccountSnapshot): boolean {
  return (
    snapshot.chargesEnabled &&
    snapshot.cardPaymentsCapability === 'active' &&
    snapshot.directChargesReady === true &&
    snapshot.payoutsEnabled &&
    snapshot.termsVersion === PEABLE_MERCHANT_TERMS_VERSION &&
    snapshot.pastDue === 0 &&
    snapshot.currentlyDue === 0 &&
    snapshot.disabledReasonCodes.length === 0
  );
}

/**
 * The single stored verdict, derived in a fixed order.
 *
 *  1. a rejection — terminal, and the seller must not be sent back into a
 *     hosted flow that will not change it.
 *  2. `past_due` — this must beat `ready`, and it does not merely because
 *     readiness already excludes it: an account can be past due AND under
 *     review, and `restricted` is the more actionable of the two.
 *  3. readiness — the D9 conjunction.
 *  4. review — the provider is deciding; telling someone to act here opens a
 *     support ticket about an action that does not exist.
 *  5. everything else is the seller's move.
 */
export function deriveOnboardingState(snapshot: AccountSnapshot): ProviderOnboardingState {
  if (!snapshot.cardOpened) return 'not_connected';
  if (isTerminallyDisabled(snapshot.disabledReasonCodes)) return 'disabled';
  if (snapshot.pastDue > 0) return 'restricted';
  if (isPaymentReady(snapshot)) return 'ready';
  if (snapshot.disabledReasonCodes.some((code) => REVIEW_DISABLED_REASONS.has(code))) {
    return 'under_review';
  }
  // Nothing asked of the seller, and the provider still working: review, not a
  // call to action. The capability check matters on its own because a
  // submitted account clears its requirements before `card_payments` goes active.
  if (snapshot.currentlyDue === 0 && snapshot.pastDue === 0) {
    if (snapshot.pendingVerification > 0 || snapshot.cardPaymentsCapability === 'pending') {
      return 'under_review';
    }
  }
  return 'action_required';
}

/** The snapshot as the repository's state input, stamped with when it was READ. */
export function toAccountState(snapshot: AccountSnapshot, syncedAt: Date): ProviderAccountState {
  return {
    onboardingState: deriveOnboardingState(snapshot),
    chargesEnabled: snapshot.chargesEnabled,
    payoutsEnabled: snapshot.payoutsEnabled,
    ...(snapshot.transfersCapability ? { transfersCapability: snapshot.transfersCapability } : {}),
    requirementsCurrentlyDue: snapshot.currentlyDue,
    requirementsEventuallyDue: snapshot.eventuallyDue,
    requirementsPastDue: snapshot.pastDue,
    requirementsPendingVerification: snapshot.pendingVerification,
    ...(snapshot.deadlineAt ? { requirementsDeadlineAt: snapshot.deadlineAt } : {}),
    disabledReasonCodes: snapshot.disabledReasonCodes,
    ...(snapshot.defaultCurrency ? { defaultCurrency: snapshot.defaultCurrency } : {}),
    ...(snapshot.faircoin ? { faircoin: snapshot.faircoin } : {}),
    ...(snapshot.country ? { country: snapshot.country } : {}),
    ...(snapshot.termsVersion ? { termsVersion: snapshot.termsVersion } : {}),
    syncedAt,
  };
}
