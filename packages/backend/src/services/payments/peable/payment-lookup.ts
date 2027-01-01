/**
 * Which Mercaria payment a Peable intent id belongs to.
 *
 * Peable's intent ids are unique across its rails, and a Mercaria payment is on
 * exactly one of three providers (ADR 0022): the platform card charge (`peable`,
 * every payment opened before ADR 0022 and Mercaria's own sales), the direct
 * charge on a seller's account (`peable_direct`) and FairCoin (`peable_faircoin`).
 * Every event about a charge — its status, a refund of it, a dispute on it —
 * starts here, so the three are listed once.
 */

import type { PaymentProviderId } from '@mercaria/shared-types';
import {
  findPaymentByProviderObjectId,
  type PaymentRow,
} from '../../../db/payments/paymentRepository.js';
import { getDb } from '../../../db/postgres.js';

/** The card providers: a refund or a dispute can only concern a card charge. */
export const PEABLE_CARD_PROVIDERS = [
  'peable',
  'peable_direct',
] as const satisfies readonly PaymentProviderId[];

/** Every provider a Peable payment intent can be recorded under. */
export const PEABLE_PAYMENT_PROVIDERS = [
  ...PEABLE_CARD_PROVIDERS,
  'peable_faircoin',
] as const satisfies readonly PaymentProviderId[];

async function firstMatch(
  providers: readonly PaymentProviderId[],
  intentId: string,
): Promise<PaymentRow | undefined> {
  for (const provider of providers) {
    const payment = await findPaymentByProviderObjectId(getDb(), provider, intentId);
    if (payment) return payment;
  }
  return undefined;
}

/** The payment of any Peable rail recorded for `intentId`. */
export async function findPeablePayment(intentId: string): Promise<PaymentRow | undefined> {
  return await firstMatch(PEABLE_PAYMENT_PROVIDERS, intentId);
}

/** The CARD payment (platform or direct) recorded for `intentId`. */
export async function findPeableCardPayment(intentId: string): Promise<PaymentRow | undefined> {
  return await firstMatch(PEABLE_CARD_PROVIDERS, intentId);
}
