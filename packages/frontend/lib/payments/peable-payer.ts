/**
 * The pure half of the storefront's Peable payment (ADR 0009 D13).
 *
 * The payment itself is Peable's sheet (`PeableSheetCheckout`, through
 * `components/payment/PeablePaymentSheet.tsx`); what is left here are the two
 * decisions Mercaria makes around it, unit-tested where the component cannot be
 * (`vitest.config.ts` runs `lib/**` only).
 *
 * Nothing here decides that a payment succeeded. The paid state is Mercaria's
 * payment aggregate, moved only by a verified gateway event and read through
 * `GET /checkout/:checkoutGroupId/payment-status`.
 */

import type { CheckoutPaymentStatus, PaymentStatus } from '@mercaria/shared-types';
import type { SheetOutcome } from '@peable.to/sdk/checkout/ui';

/**
 * Where a redirect-based confirmation (3-D Secure) returns the buyer: the
 * storefront's return route, which only POLLS the server. The return proves
 * nothing (ADR 0006 G10); the group id authorizes nothing either — the status
 * endpoint scopes its answer to the caller.
 */
export function checkoutReturnUrl(origin: string, checkoutGroupId: string): string {
  const url = new URL('/checkout/return', origin);
  url.searchParams.set('checkoutGroupId', checkoutGroupId);
  return url.toString();
}

/**
 * What the server's payment status tells the sheet. Only `succeeded` is shown
 * as paid and only `canceled` as over; a `failed` attempt is a decline the
 * buyer recovers from in the sheet itself, and everything else is still
 * waiting on the gateway.
 */
export function sheetOutcome(status: PaymentStatus | undefined): SheetOutcome {
  if (status === 'succeeded') return 'succeeded';
  if (status === 'canceled') return 'failed';
  return null;
}

/** A payment the buyer has nothing more to do about: paid, or given up on. */
function isFinished(status: PaymentStatus | undefined): boolean {
  return (
    status === 'succeeded' ||
    status === 'canceled' ||
    status === 'refunded' ||
    status === 'partially_refunded'
  );
}

/**
 * Where ONE payment of the checkout stands, from the server's status.
 *
 * A card cart of several sellers is one direct charge per seller (ADR 0022), so
 * the status lists a payment each. A status without that list — every cart a
 * client written before ADR 0022 could pay — has exactly one, which is the
 * top-level `status`.
 */
export function paymentStatusOf(
  data: CheckoutPaymentStatus | undefined,
  paymentId: string | undefined,
): PaymentStatus | undefined {
  if (!data) return undefined;
  if (data.payments && paymentId !== undefined) {
    return data.payments.find((payment) => payment.paymentId === paymentId)?.status;
  }
  return data.status;
}

/**
 * Where the WHOLE checkout stands: `succeeded` only when every payment is paid,
 * `canceled` when every payment is over and one of them was given up on, and
 * otherwise the status of the first payment still waiting — so the buyer keeps
 * being asked for the next seller's payment rather than told they are done.
 */
export function groupPaymentStatus(
  data: CheckoutPaymentStatus | undefined,
): PaymentStatus | undefined {
  if (!data) return undefined;
  const statuses = data.payments?.map((payment) => payment.status) ?? [];
  if (statuses.length === 0) return data.status;
  const waiting = statuses.find((status) => !isFinished(status));
  if (waiting !== undefined) return waiting;
  return statuses.some((status) => status === 'canceled') ? 'canceled' : 'succeeded';
}

/**
 * The index of the handoff the buyer should pay next: the first whose payment is
 * not finished, or -1 when every one is. `handoffs` is the checkout's
 * `payments`, in the order the server listed them.
 */
export function nextPaymentToPay(
  handoffs: readonly { paymentId: string }[],
  data: CheckoutPaymentStatus | undefined,
): number {
  return handoffs.findIndex((handoff) => !isFinished(paymentStatusOf(data, handoff.paymentId)));
}
