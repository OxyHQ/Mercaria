/**
 * Which adapter serves which rail.
 *
 * `external` and `manual_pos` have no adapter and never will: they are payments
 * Mercaria RECORDS rather than makes, so `resolvePaymentProvider` answers
 * `undefined` for them and that is their defining property rather than a
 * failure. The two rails that DO have adapters — the dev-only synthetic one and
 * Peable — are resolved here, each gated on its own configuration.
 *
 * ## Why a resolver is gated, and why it returns `undefined`
 *
 * A rail that is off has no configuration to call it with. A resolver that
 * constructed the adapter anyway would move that failure from "asked for a rail
 * that is off" to "took a checkout and blew up mid-request", which is the same
 * bug the webhook mount's 404 avoids.
 */

import type { PaymentProviderId } from '@mercaria/shared-types';
import { isRailConfigured } from './native-rail.js';
import type { PaymentProvider } from './provider.js';
import { PeableFaircoinPaymentProvider } from './peable/faircoin-provider.js';
import { PeablePaymentProvider } from './peable/peable-provider.js';
import { SyntheticPaymentProvider } from './synthetic-provider.js';

let instance: SyntheticPaymentProvider | undefined;
let peableInstance: PeablePaymentProvider | undefined;
let faircoinInstance: PeableFaircoinPaymentProvider | undefined;

/**
 * The process-wide synthetic rail.
 *
 * One instance, because its payment state is in memory and a second would not
 * recognise the first's objects — a `capture` after a `createPayment` would fail
 * with `resource_missing`, which is exactly the bug a fresh instance per call
 * would produce and exactly the one that only shows up under a real flow.
 */
export function getMockPaymentProvider(): SyntheticPaymentProvider {
  instance ??= new SyntheticPaymentProvider();
  return instance;
}

/** Drop the instance. Test support — a suite must not inherit another's state. */
export function resetMockPaymentProvider(): void {
  instance = undefined;
}

/** Drop the rail adapters. Test support, and what a config change in a suite needs. */
export function resetRailPaymentProviders(): void {
  peableInstance = undefined;
  faircoinInstance = undefined;
}

/**
 * The adapter for a rail, if it has one and it is available.
 *
 * The ONE lookup, and it is provider-neutral on purpose: every caller knows a
 * payment's `provider` and needs whatever can act on it, without any of them
 * naming an acquirer. `undefined` is an ordinary answer with three ordinary causes —
 * a rail that records rather than makes payments, a card rail this deployment
 * has not configured, and the dev seam in production — and a caller that needs
 * an adapter says so itself rather than being handed a throw.
 *
 * Each rail is gated through `isRailConfigured` — the same total record
 * `resolveNativeRail` reads — rather than through its own copy of the config
 * expression, so "is this rail available" has ONE answer and a rail cannot be
 * resolvable to an adapter while being invisible to the rail choice. `mock` is gated for the
 * same reason: a rail production refuses to fund must not be reachable through a
 * lookup either.
 */
export function resolvePaymentProvider(provider: PaymentProviderId): PaymentProvider | undefined {
  // `peable_direct` (ADR 0022) is the SAME gateway adapter: what differs is the
  // charge's model, which the payment row records and the settlement, refund and
  // dispute paths read — not how a request is made.
  if (provider === 'peable' || provider === 'peable_direct') {
    if (!isRailConfigured(provider)) return undefined;
    // One instance per process: the adapter is cheap and holds no connection —
    // its published SDK owns token caching and single-flight minting — and a
    // fresh one per call would mint a service token per request against Oxy's
    // own rate limit.
    peableInstance ??= new PeablePaymentProvider();
    return peableInstance;
  }
  if (provider === 'peable_faircoin') {
    if (!isRailConfigured(provider)) return undefined;
    faircoinInstance ??= new PeableFaircoinPaymentProvider();
    return faircoinInstance;
  }
  if (provider === 'mock') return isRailConfigured(provider) ? getMockPaymentProvider() : undefined;
  // `external` and `manual_pos`: payments Mercaria records, never makes.
  return undefined;
}
