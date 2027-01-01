/**
 * The ONE place the payment domain touches orders.
 *
 * Both domains are Postgres-native now, so this is no longer a bridge between
 * two stores — but it stays the single seam, because the payment domain should
 * read orders through a projection it owns rather than reaching into the order
 * repository from five places. `payment.service`, the outbox handlers and the
 * trace queries are written against these five functions.
 *
 * ## The transition is still NOT atomic with the payment, and that is stated, not hidden
 *
 * A payment reaching `succeeded` commits with its ledger postings and its outbox
 * row. The orders it funds move to `paid` afterwards, from the outbox handler —
 * a SEPARATE transaction, which is what the window is made of now that a second
 * store is no longer what makes it. So there is still an interval in which the
 * payment says succeeded and the order still says pending; #45 invariant 7
 * anticipates exactly this ("payment state and order state may temporarily
 * differ and have an explicit reconciliation path"), and the outbox IS that
 * path: the row is durable, the handler is idempotent, and a task dying
 * mid-window changes only how long it lasts.
 *
 * Collapsing the two into one transaction is not a rename of this file — the
 * same handler is run by `payment.service`'s inline drain AND by the poller, and
 * the poller has no payment transaction to join. Leaving the window explicit is
 * what keeps the reconciliation path real.
 */

import type {
  OrderCommercialRole,
  OrderSellerType,
  OrderStatus,
  PaymentProviderId,
} from '@mercaria/shared-types';
import {
  findOrderById,
  findOrderByOrderNumber as selectOrderByNumber,
  findOrdersFundedByPayment as selectOrdersFundedByPayment,
  findOrdersInCheckoutGroup as selectOrdersInCheckoutGroup,
  linkPaymentToCheckoutGroup,
  linkPaymentToOrderId,
  linkPaymentToOrderIds,
  type OrderRecord,
} from '../../db/orders/orderRepository.js';
import {
  effectiveFeeAmount,
  listOrderFeeSnapshots,
  type OrderFeeSnapshotRecord,
} from '../../db/fees/orderFeeSnapshotRepository.js';

/** The order facts the payment domain needs, with no order-table shape in the signature. */
export interface LinkedOrder {
  id: string;
  status: OrderStatus;
  sellerType: OrderSellerType;
  /**
   * The commercial model this order was sold under (ADR 0004 D1, #123).
   *
   * The payment domain reads it for exactly one decision — whether this order's
   * share of a charge is a seller's payable or Mercaria's own cost recovery —
   * and that decision is made ONCE, in `deriveSellerNetShares`. It is carried
   * here rather than re-derived from `sellerType === 'platform'` at each reader
   * because the two are tied by a CHECK precisely so nobody has to remember
   * which of them is authoritative, and a reader that picked the seller type
   * would be answering a question about ownership with a question about money.
   */
  commercialRole: OrderCommercialRole;
  /**
   * The store id or the P2P seller's Oxy user id — whichever this order has.
   *
   * EMPTY for a `platform` order, and that is not a missing value: a retail
   * order has no seller to name (ADR 0004 D1). Nothing may look a
   * provider account up with it — the partition in `deriveSellerNetShares`
   * removes retail orders before any reader reaches this field.
   */
  sellerOwnerId: string;
  buyerOxyUserId: string;
  /** The order's grand total on the SHOP side, in minor units. */
  shopTotalMinor: number;
  shopCurrency: string;
  /**
   * The order's grand total on the PRESENTMENT side — what the buyer was
   * charged for this seller's portion.
   *
   * Both sides are carried because the two answer different questions and the
   * payment domain asks both: the presentment side is what a charge is composed
   * of and what its ledger legs are denominated in today, while the shop side is
   * the merchant accounting basis a transfer and a payout will settle against
   * once a real rail lands (ADR 0001 D8).
   */
  presentmentTotalMinor: number;
  presentmentCurrency: string;
  /**
   * The payment funding this order, once one exists — the pointer `tracePayment`
   * follows when asked "which payment paid this order".
   */
  paymentId: string | null;
  /** The group this order was checked out in; the fallback handle for the trace. */
  checkoutGroupId: string | null;
  /**
   * The order's snapshotted marketplace fee (#88), presentment side, in minor
   * units — the ONE fee figure the settlement math reads
   * (`seller-net-shares.ts`). ZERO whenever no fee applies, and the three ways
   * that happens are deliberately indistinguishable here: a `not_applicable`
   * commercial mode, a `no_active_schedule` snapshot, and an order with no
   * snapshot row at all (pre-#88, POS, connector import) all deduct nothing
   * from the seller. The full snapshot, with the distinction intact, is read
   * through `db/fees/orderFeeSnapshotRepository.ts` — this projection carries
   * only what the money movement needs.
   */
  marketplaceFeePresentmentMinor: number;
}

/** Project one order record into the shape above. */
function toLinkedOrder(order: OrderRecord, feeSnapshot?: OrderFeeSnapshotRecord): LinkedOrder {
  return {
    id: order.id,
    status: order.status,
    sellerType: order.sellerType,
    commercialRole: order.commercialRole,
    sellerOwnerId:
      order.sellerType === 'store'
        ? (order.storeId ?? '')
        : order.sellerType === 'user'
          ? (order.sellerOxyUserId ?? '')
          : '',
    buyerOxyUserId: order.buyerOxyUserId,
    shopTotalMinor: order.totalsGrandTotalShopAmount,
    shopCurrency: order.totalsGrandTotalShopCurrency,
    presentmentTotalMinor: order.totalsGrandTotalPresentmentAmount,
    presentmentCurrency: order.totalsGrandTotalPresentmentCurrency,
    paymentId: order.paymentId,
    checkoutGroupId: order.checkoutGroupId,
    // The fee that STANDS: the outcome's once paid (FairCoin: 0, ADR 0021).
    marketplaceFeePresentmentMinor: effectiveFeeAmount(feeSnapshot),
  };
}

/** Every order a checkout group split into, oldest first. */
export async function findOrdersInCheckoutGroup(checkoutGroupId: string): Promise<LinkedOrder[]> {
  const rows = await selectOrdersInCheckoutGroup(checkoutGroupId);
  const feeSnapshots = await listOrderFeeSnapshots(rows.map((row) => row.id));
  return rows.map((row) => toLinkedOrder(row, feeSnapshots.get(row.id)));
}

/**
 * The orders ONE payment funds (ADR 0022).
 *
 * A checkout group is no longer funded by a single payment: a card cart of
 * several sellers is one direct-charge payment per seller, and a Mercaria-sold
 * (retail) order beside them is the group-level platform payment's. So "the
 * group's orders" is the wrong question for anything that acts on a payment —
 * settlement, refunds, disputes, the fee outcome — and this is the right one:
 * the orders stamped with the payment's id.
 *
 * A group-level payment whose orders carry no pointer yet (a row from before
 * orders were stamped, or a link that failed) falls back to the whole group,
 * which is exactly what it funded before ADR 0022. A seller payment never does:
 * its group holds other sellers' orders.
 */
export async function findOrdersFundedBy(payment: {
  id: string;
  checkoutGroupId: string;
  sellerKey: string | null;
}): Promise<LinkedOrder[]> {
  const funded = await selectOrdersFundedByPayment(payment.id);
  const rows =
    funded.length > 0 || payment.sellerKey !== null
      ? funded
      : await selectOrdersInCheckoutGroup(payment.checkoutGroupId);
  const feeSnapshots = await listOrderFeeSnapshots(rows.map((row) => row.id));
  return rows.map((row) => toLinkedOrder(row, feeSnapshots.get(row.id)));
}

/** One order, or `undefined`. */
export async function findLinkedOrder(orderId: string): Promise<LinkedOrder | undefined> {
  const row = await findOrderById(orderId);
  if (!row) return undefined;
  const feeSnapshots = await listOrderFeeSnapshots([row.id]);
  return toLinkedOrder(row, feeSnapshots.get(row.id));
}

/**
 * One order by the number PRINTED ON IT, or `undefined`.
 *
 * The operator surface's first trace handle (#50, operator surface 1), and the
 * only one that is not an internal id: an order number is what a buyer quotes in
 * a support message and what a receipt carries, so it is the handle an incident
 * actually starts from. `UNIQUE(orders.order_number)` is what makes it a single
 * row rather than a search.
 *
 * It is a lookup by a Mercaria-issued identifier and stays firmly on the safe
 * side of #45's buyer boundaries: an order number names an ORDER, it is not a
 * credential, and it can neither authenticate a buyer nor claim an order. That
 * is the line — an email or a card fingerprint would be on the other side of it,
 * and there is deliberately no way to ask by either.
 */
export async function findLinkedOrderByNumber(
  orderNumber: string,
): Promise<LinkedOrder | undefined> {
  const row = await selectOrderByNumber(orderNumber);
  if (!row) return undefined;
  const feeSnapshots = await listOrderFeeSnapshots([row.id]);
  return toLinkedOrder(row, feeSnapshots.get(row.id));
}

/**
 * Stamp the payment pointer onto every order of a checkout group.
 *
 * Only the POINTER and the provider — never a status, never an amount. The
 * order's own payment status is moved by `order.service.transition`, which owns
 * the inventory effects that go with it; writing it here would produce an order
 * marked paid whose stock was never committed (#45 invariant 5).
 */
export async function linkPaymentToOrders(input: {
  checkoutGroupId: string;
  paymentId: string;
  provider: PaymentProviderId;
  reference?: string;
  /**
   * Only these orders (ADR 0022): a direct-charge payment funds its seller's
   * order, and the group-level payment of a mixed cart funds the Mercaria-sold
   * ones. Omitted, every order of the group — the only shape before ADR 0022.
   */
  orderIds?: readonly string[];
}): Promise<number> {
  const { orderIds, ...link } = input;
  return orderIds
    ? await linkPaymentToOrderIds({ ...link, orderIds })
    : await linkPaymentToCheckoutGroup(link);
}

/**
 * Stamp the payment pointer onto ONE order.
 *
 * The `external` case: an imported payment stands for exactly one order, and its
 * checkout group is a synthetic `ext:<provider>:<externalId>` that two connected
 * shops can legitimately collide on. Linking by group there would point one
 * shop's order at another shop's payment.
 */
export async function linkPaymentToOrder(input: {
  orderId: string;
  paymentId: string;
  provider: PaymentProviderId;
}): Promise<boolean> {
  return await linkPaymentToOrderId(input);
}

/**
 * Load the order record `order.service.transition` needs, fresh.
 *
 * A re-read rather than reusing the projection above, and it is not redundant
 * with the CAS: `transition` compare-and-swaps on STATUS, but it reads
 * `moderationHold` off the record it is handed, outside that swap. A hold placed
 * between listing the group and transitioning it would be missed if a stale copy
 * were passed in — which is the one case this seam exists to get right, since a
 * frozen order being marked paid is exactly what the freeze is for.
 */
export async function loadOrderForTransition(orderId: string): Promise<OrderRecord | null> {
  return await findOrderById(orderId);
}
