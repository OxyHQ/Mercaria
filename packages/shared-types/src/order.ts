/**
 * Order DTOs for the Mercaria checkout + fulfilment flow.
 *
 * An order is the IMMUTABLE record of a single seller's portion of a checkout:
 * a multi-seller cart splits into one order per seller (`checkoutGroupId` ties
 * the siblings together). Order line items (`OrderItem`) are SNAPSHOTS copied at
 * checkout — title, variant, options, unit price and image are frozen at the
 * moment of purchase and never re-read from the live catalog, so a later price
 * change or listing edit can never mutate a placed order.
 */

import type { DualMoney, FxRateSnapshot, Money } from './money';
import type { CheckoutContactInput, CheckoutDestination } from './checkout';
import type {
  BuyerContactProjection,
  GuestCheckoutClaimState,
  GuestCheckoutLifecycle,
  MerchantBuyerLabel,
  OrderActorKind,
  OrderBuyer,
} from './order-buyer';
import type {
  CheckoutPaymentHandoff,
  CheckoutPaymentMethod,
  OrderPaymentStatus,
  PaymentProviderId,
  PaymentStatus,
} from './payment';
import type { CommercialPresentation, RetailOrderExperience } from './commercial-presentation';
import type { Seller } from './seller';
import type { StoreSummary } from './product';
import type { Timestamps } from './common';
import type { DiscountAllocation, DiscountValueType } from './discount';
import type { TaxLine } from './tax';
import type { ConnectorProviderId } from './integration';
import type { OrderItemConditionSnapshot } from './condition';
import type { DigitalLicenceUpdatePolicy } from './digital-licence';
import type { DigitalSupplyEvidenceKind, DigitalWithdrawalBasis } from './digital-supply';
import type { OrderFeeSummary } from './fees';

/**
 * Lifecycle status of an order.
 *
 * `pending_payment` (stock reserved, awaiting pay) → `paid` (sale committed) →
 * `processing` → `shipped` → `delivered`; `cancelled` and `refunded` are
 * terminal exits. `partially_refunded` is a non-terminal partial-refund state: a
 * paid/delivered order with SOME amount refunded that can still progress to a
 * full `refunded`. Allowed transitions are enforced server-side.
 *
 * `digitally_delivered` is the completion signal for a DIGITAL order (#1015, ADR
 * 0010 D9), and it is a ninth member rather than a reuse of `delivered` because
 * the two are answerable by different evidence: `delivered` is a carrier scan
 * and `digitally_delivered` is "every asset right this order owes exists and is
 * active". A digital order never reaches `processing` or `shipped` — there is
 * nothing to pick, pack or carry — so it goes `paid` → `digitally_delivered`,
 * and `order.service`'s transition table is what refuses the physical states to
 * it rather than a convention.
 *
 * `docs/commerce-types.md` listed `digitally_delivered` as the shape a
 * non-physical completion would arrive in and asked that it arrive visibly. This
 * is that arrival.
 */
export type OrderStatus =
  | 'pending_payment'
  | 'paid'
  | 'processing'
  | 'shipped'
  | 'delivered'
  | 'digitally_delivered'
  | 'cancelled'
  | 'refunded'
  | 'partially_refunded';

/** {@link OrderStatus} as the tuple the column types and CHECKs read. */
export const ORDER_STATUSES: readonly OrderStatus[] = [
  'pending_payment',
  'paid',
  'processing',
  'shipped',
  'delivered',
  'digitally_delivered',
  'cancelled',
  'refunded',
  'partially_refunded',
];

/** Buyer history views are derived from lifecycle state, never stored separately. */
export const BUYER_ORDER_VIEWS = ['active', 'past'] as const;
export type BuyerOrderView = (typeof BUYER_ORDER_VIEWS)[number];

/** Refund/cancellation states cannot resume fulfilment in Mercaria's lifecycle. */
export const BUYER_ORDER_VIEW_BY_STATUS: Readonly<Record<OrderStatus, BuyerOrderView>> = {
  pending_payment: 'active',
  paid: 'active',
  processing: 'active',
  shipped: 'active',
  delivered: 'past',
  digitally_delivered: 'past',
  cancelled: 'past',
  refunded: 'past',
  partially_refunded: 'past',
};

/**
 * The buyer-safe payment projection carried on an order.
 *
 * It is a POINTER plus the coarse state, never a copy of the payment's mutable
 * provider-side detail (#45 invariant 5). Amounts, attempts, provider events,
 * ledger entries, transfers and payouts all live on the payment aggregate and
 * are reached through `paymentId`; nothing here is recomputed from them, so a
 * payment moving through its lifecycle can never leave an order holding a stale
 * copy of a figure.
 */
export interface PaymentInfo {
  /** Where the payment is, in the coarse vocabulary an order lifecycle needs. */
  status: OrderPaymentStatus;
  /**
   * The rail that settled (or is settling) this order.
   *
   * ABSENT until a payment exists. A freshly checked-out order has reserved
   * stock and no payment at all, and naming a provider for it would be an
   * invented fact — which is exactly what the retired `oxy_pay` default was.
   */
  provider?: PaymentProviderId;
  /** Provider-side reference/transaction id, when one exists. */
  reference?: string;
  /** ISO-8601 time the order was paid, when paid. */
  paidAt?: string;
  /**
   * The Mercaria payment aggregate funding this order, once one exists.
   *
   * One payment covers a whole checkout group (ADR 0001 D4), so sibling orders
   * of a multi-seller cart share this id — it is not one payment per order.
   */
  paymentId?: string;
}

/**
 * Provenance of an order synced from an external commerce platform. Present only
 * on connector-sourced orders; native Mercaria orders omit it. `externalId` +
 * `connectionId` are the idempotency key — a re-sync/webhook of the same external
 * order updates the existing Mercaria order instead of creating a duplicate.
 */
export interface OrderSource {
  /** The `Connection` this order was imported through. */
  connectionId: string;
  /** External platform the order came from. */
  provider: ConnectorProviderId;
  /** The order's id on the external platform (the upsert key with the connection). */
  externalId: string;
  /** The external platform's `updated_at` for the order at last sync, when known. */
  externalUpdatedAt?: string;
}

/**
 * How one order is FULFILLED — a shipping speed, a collection, or bytes.
 *
 * The name is legacy and the tuple is not: `pickup` has been a non-shipping
 * member since #93, so this has been a fulfilment vocabulary under a shipping
 * name for as long as collection has existed. `digital` joins it on the same
 * footing (#1015, ADR 0010 D9).
 *
 * The alternative was making `orders.shipping_method` nullable for a digital
 * order, and it is worse: every existing read of that column is typed
 * non-nullable, so a `NULL` would reach four hydration paths that have no branch
 * for it, and "this order has no fulfilment method" is not what a digital order
 * means — it has one, and it is this.
 *
 * A `digital` order carries NO shipping address. That is enforced by
 * `orders_shipping_address_digital_check`, which requires all five required
 * address columns to be NULL when the method is `digital` and NOT NULL
 * otherwise — the NOT NULL it replaced could be satisfied by a fabricated
 * street, and this cannot.
 */
export type ShippingMethod = 'standard' | 'express' | 'pickup' | 'digital';

/** The chosen shipping method, its human label, cost and (later) tracking. */
export interface ShippingInfo {
  /** The shipping method selected for this order. */
  method: ShippingMethod;
  /** Human-readable label for the method (e.g. "Standard shipping"). */
  label: string;
  /** Shipping cost added to the order total, in shop + presentment currency. */
  cost: DualMoney;
  /** Carrier tracking number, set by the seller once shipped. */
  trackingNumber?: string;
}

/**
 * An immutable line item snapshot, copied from the cart at checkout. None of
 * these fields are re-read from the live catalog after the order is placed.
 */
export interface OrderItem {
  /** The listing the item was bought from (reference only). */
  listingId: string;
  /** The concrete variant purchased (reference only). */
  variantId: string;
  /** Listing title at purchase time. */
  title: string;
  /** Variant title at purchase time (e.g. `Size / M`). */
  variantTitle: string;
  /** First listing image, resolved through the media chokepoint, when present. */
  imageUrl?: string;
  /** Variant option assignments at purchase time. */
  optionValues: { name: string; value: string }[];
  /** Unit price at purchase time, in shop + presentment currency. */
  unitPrice: DualMoney;
  /** Quantity of this variant ordered. */
  quantity: number;
  /** `unitPrice * quantity`, in shop + presentment currency. */
  lineTotal: DualMoney;
  /** Total discount attributed to this line (shop + presentment), when discounted. */
  discountTotal?: DualMoney;
  /**
   * The store location this line's stock is committed at (POS sales). Absent for
   * storefront orders, which commit at the store's default location.
   */
  locationId?: string;
  /**
   * The item's condition AS PRESENTED AT CHECKOUT (#90 propagation rule 2,
   * acceptance 3) — a snapshot, not a pointer.
   *
   * A discriminated union whose absent branch has no `key`, because orders
   * placed before #90 carry no condition and nothing may invent one for them
   * (#90 migration rule 3). A later correction to the listing never reaches
   * here: the columns behind this refuse UPDATE outright, so refund and dispute
   * evidence can cite it (#90 propagation rule 3).
   */
  condition: OrderItemConditionSnapshot;
  /**
   * What was bought, when this line is DIGITAL — the snapshot #1015 boundary 9
   * and acceptance criterion 5 require.
   *
   * Absent on a physical line, and its presence is what MAKES a line digital:
   * there is no `isDigital` flag, for the reason ADR 0007 D15 refuses a
   * `commerce_type` column. A flag and these columns are two representations of
   * one fact and can disagree; the columns alone cannot.
   *
   * Every field is a pinned id, never a live lookup. A creator publishing v2 or
   * editing tomorrow's licence terms changes nothing here, because the rows these
   * ids name are immutable once published (ADR 0010 D3, D4).
   */
  digital?: OrderItemDigitalSnapshot;
}

/**
 * The deliverable, licence and update policy one digital order line bought.
 *
 * A snapshot by IDENTITY rather than by copy: the licence TEXT is not duplicated
 * here, because `asset_licence_versions` is append-only and the id is therefore
 * a stable reference to wording nothing can change. Copying the text would
 * create a second record of one fact, and the two would be compared in a dispute.
 */
export interface OrderItemDigitalSnapshot {
  /** The `asset_packages` row sold — the named deliverable. */
  packageId: string;
  /** The `asset_versions` row PINNED at purchase. Never the asset's newest. */
  assetVersionId: string;
  /** The `asset_licence_versions` row whose terms the buyer is held to. */
  licenceVersionId: string;
  /** Whether later versions are included, frozen at purchase. */
  updatePolicy: DigitalLicenceUpdatePolicy;
}

/**
 * Who SELLS an order: an individual P2P seller, a store, or Mercaria itself.
 *
 * `platform` is ADR 0004 D1's widening (#123): a `mercaria_retail` order's
 * seller IS Mercaria, so it carries neither `sellerOxyUserId` nor `storeId` —
 * the seller-identity CHECK on `orders` admits exactly that shape for it and no
 * other. It is deliberately NOT a third kind of "merchant": there is no
 * `provider_accounts` row for Mercaria on its own rail and creating one is
 * forbidden, so transfer creation — which iterates seller orders holding a
 * provider-account owner — passes a `platform` order by construction rather
 * than by a branch somebody could delete (ADR 0004 D1, D4 concern 8).
 *
 * The role and the seller type are two spellings of one fact and a CHECK ties
 * them: `sellerType = 'platform'` ⇔ `commercialRole = 'mercaria_retail'`. They
 * both exist because they answer different questions — "who is owed the money"
 * versus "under which commercial model was this sold" — and every reader that
 * needs one would otherwise re-derive it from the other.
 */
export type OrderSellerType = 'user' | 'store' | 'platform';

/** {@link OrderSellerType} as the tuple the column types and CHECKs read. */
export const ORDER_SELLER_TYPES: readonly OrderSellerType[] = ['user', 'store', 'platform'];

/**
 * The seller types a MARKETPLACE FEE can be scoped to (#88, #123).
 *
 * `platform` is excluded, and the exclusion is the point: a `mercaria_retail`
 * order pays no marketplace commission (ADR 0004 D7 proof 1) and its fee
 * snapshot is `not_applicable` with a NULL fee. A schedule scoped to `platform`
 * could therefore never be selected by anything — but it would be a
 * REPRESENTABLE state that reads like a policy somebody set, so the fee
 * domain's columns render their CHECKs from THIS tuple rather than the full one
 * and the state has no row shape.
 */
export const CONNECTED_MARKETPLACE_SELLER_TYPES: readonly OrderSellerType[] = ['user', 'store'];

/**
 * The commercial model one order was placed under — ADR 0004 D1, chosen BEFORE
 * checkout and immutable afterwards.
 *
 * Two members, not four. {@link CommercialMode} in `./fees` has four because it
 * classifies what a FEE calculation was asked about, and two of those
 * (`external_referral`, `informational`) never create a Mercaria order at all —
 * so they have no order-side spelling and must not acquire one. Existing orders
 * backfill `connected_marketplace`.
 *
 * A retail order's PAYMENT is indistinguishable from a marketplace order's at
 * the payment layer, and that is the point: `PAYMENT_PROVIDER_IDS` gains no
 * member, because at the rail both are a card charge Mercaria captured as
 * merchant of record. The role lives on the offer and the order and nowhere
 * else — inferring it from the payment provider, or the provider from it, is
 * exactly what D1 prohibits.
 */
export type OrderCommercialRole = 'connected_marketplace' | 'mercaria_retail';

/** {@link OrderCommercialRole} as the tuple the column types and CHECKs read. */
export const ORDER_COMMERCIAL_ROLES: readonly OrderCommercialRole[] = [
  'connected_marketplace',
  'mercaria_retail',
];

/**
 * The channel an order originated from: the online `storefront`, an in-store
 * `pos` sale, or a `draft` order converted to a sale.
 */
export type OrderSourceChannel = 'storefront' | 'pos' | 'draft';

/**
 * Immutable copy of the buyer's shipping destination at checkout. Snapshotted so
 * a later edit/deletion of the saved `Address` never changes a placed order.
 */
export interface AddressSnapshot {
  /** Optional address label (e.g. "Home"). */
  label?: string;
  /** Recipient full name. */
  recipientName: string;
  /** Street address line 1. */
  line1: string;
  /** Street address line 2 (apt/suite), when present. */
  line2?: string;
  /** City / locality. */
  city: string;
  /** State / region / province, when present. */
  region?: string;
  /** Postal / ZIP code. */
  postalCode: string;
  /** ISO-3166 alpha-2 country code. */
  country: string;
  /** Contact phone, when present. */
  phone?: string;
}

/**
 * The seller identity attached to an order, discriminated by `type`: a P2P order
 * carries a `Seller`, a store order carries a `StoreSummary`.
 */
export type OrderSellerMini =
  { type: 'user'; seller: Seller } | { type: 'store'; store: StoreSummary };

/** A single entry in an order's status history (audit trail of transitions). */
export interface OrderStatusEvent {
  /** The status the order moved INTO. */
  status: OrderStatus;
  /** ISO-8601 time of the transition. */
  at: string;
  /**
   * WHICH KIND of actor drove the transition (ADR 0003 D16).
   *
   * Carried because "nobody" and "a guest" were previously the same absence:
   * before #106, a guest's own cancellation and an automated sweep both left a
   * row with no actor at all. The guest's SESSION id is deliberately not here —
   * it is a credential's audit handle, it is registered in `PROTECTED_COLUMNS`
   * so the row type this DTO is built from does not even carry it, and it is
   * readable only through the operator surface that names the column.
   */
  actorKind: OrderActorKind;
  /**
   * Oxy user id of the actor who triggered it, when known.
   *
   * Written ONLY for an `oxy` or `operator` actor kind — a guest id never
   * enters this field, in the DTO or in the column behind it (I1).
   */
  byOxyUserId?: string;
  /** Optional free-text note attached to the transition. */
  note?: string;
}

/**
 * One discount's contribution to a PLACED order.
 *
 * Identical to a `DiscountAllocation` except that `valueType` is OPTIONAL, and
 * that is the whole difference between a discount Mercaria applied and one it
 * imported. Mercaria's own pricing engine knows the value type because it read
 * the `Discount` row; a connector reads somebody else's order, and a platform
 * that reports the money a coupon removed without reporting whether the coupon
 * was a percentage or a fixed amount leaves the field genuinely unknown.
 * Recording `fixed_amount` there would be a false snapshot of somebody else's
 * shop, so it is stored as ABSENT — never as a default and never as zero.
 *
 * `DiscountAllocation` is assignable to this, so the pricing engine, checkout
 * and draft orders are unaffected; only the connector import can produce a row
 * without a value type.
 */
export interface OrderDiscountAllocation extends Omit<DiscountAllocation, 'valueType'> {
  /** The discount's value type at apply time; absent when the source never stated one. */
  valueType?: DiscountValueType;
}

/**
 * One tax rate's contribution to a PLACED order — a `TaxLine` whose `rateBps` is
 * OPTIONAL, for the reason `OrderDiscountAllocation.valueType` is: a platform
 * can report the tax a rate collected without reporting the rate itself, and a
 * line claiming "0 bps produced 4.00" is a worse record than one that says the
 * rate is unknown.
 */
export interface OrderTaxLine extends Omit<TaxLine, 'rateBps'> {
  /** The rate in basis points at apply time; absent when the source never stated one. */
  rateBps?: number;
}

/**
 * A placed order — one seller's portion of a checkout. `seller` (P2P) or `store`
 * (store) is hydrated for display; `checkoutGroupId` ties together the sibling
 * orders created from the same multi-seller cart.
 */
export interface Order extends Timestamps {
  /** Stable order id. */
  id: string;
  /** Sequential, human-friendly order number (e.g. `MRC-000123`). */
  orderNumber: string;
  /**
   * Who this order belongs to, historically and currently (#106, ADR 0003 D6).
   *
   * The AUTHORITATIVE buyer field. A `switch` on `buyer.origin` is the only way
   * to read a buyer id, which is what stops a guest's later Oxy claimant being
   * mistaken for the account that placed the purchase.
   */
  buyer: OrderBuyer;
  /**
   * Oxy user id of the buyer — the v1 spelling of `buyer.oxyUserId`.
   *
   * ## A versioned contract, not a deprecated shim
   *
   * Present on every `oxy`-origin order and absent on guest orders, which is
   * exactly what an old client needs: a client that predates #105 has no way to
   * EXPRESS a guest destination, so every order it can create is `oxy`-origin
   * and every order it can read of its own carries this field with its old
   * meaning and its old value. It is the same treatment `CheckoutInput.addressId`
   * gets and for the same reason — a shipped mobile build cannot be recalled,
   * and stranding a buyer mid-purchase over a field name is not a migration
   * strategy.
   *
   * It is also NOT the claim: a claimed guest order appears in the claimant's
   * order list with `buyer.origin === 'guest'` and NO `buyerOxyUserId`, because
   * filling it in would tell an old client that an Oxy account placed a purchase
   * it did not place. An old client shows such an order without a buyer id,
   * which is honest; a new client reads `buyer`.
   *
   * **Retirement condition** (#106 migration rule 7): it is removed once every
   * supported client version reads `buyer`, which is a client-fleet measurement
   * and not a server decision. Until then the server keeps writing it and
   * nothing derives anything from it — `orders.buyer_oxy_user_id` remains the
   * live ORIGIN-owner column and is never dropped (ADR 0003 M9).
   */
  buyerOxyUserId?: string;
  /**
   * The immutable contact this order was placed with, redacted.
   *
   * Present only on the BUYER's own view of their order — a merchant projection
   * has no field for it at all. Rendered from the order's own contact snapshot
   * and never from a live profile; see {@link BuyerContactProjection}.
   */
  buyerContact?: BuyerContactProjection;
  /** Whether this order is fulfilled by a user (P2P) or a store. */
  sellerType: OrderSellerType;
  /** Oxy user id of the seller, for P2P orders. */
  sellerOxyUserId?: string;
  /** Store id, for store orders. */
  storeId?: string;
  /** The store customer this order relates to, when one was attached (POS/draft). */
  customerId?: string;
  /** The channel the order originated from (defaults to `storefront`). */
  sourceChannel: OrderSourceChannel;
  /** Connector provenance — present only on orders synced from an external platform. */
  source?: OrderSource;
  /** Hydrated P2P seller identity, for `sellerType: 'user'`. */
  seller?: Seller;
  /** Hydrated store identity, for `sellerType: 'store'`. */
  store?: StoreSummary;
  /** Immutable line item snapshots. */
  items: OrderItem[];
  /**
   * Immutable shipping destination snapshot.
   *
   * ABSENT on a digital order, and absent rather than blank: #1015 boundary 16
   * forbids a fake shipping record, so there is no address object with empty
   * strings in it for a client to render. A client reading this field must
   * branch, and the optionality is what forces the branch to exist.
   */
  shippingAddress?: AddressSnapshot;
  /** Chosen shipping method + cost (+ tracking once shipped). */
  shipping: ShippingInfo;
  /**
   * Place of supply and withdrawal basis, present only when the order has a
   * digital line (#1015 W11).
   *
   * Carried on the order rather than per line because both are properties of the
   * BUYER and this checkout, not of a deliverable: two digital lines in one
   * order cannot be supplied in two countries.
   */
  digitalSupply?: OrderDigitalSupply;
  /** Money totals for the order, each carried in shop + presentment currency. */
  totals: {
    /** Sum of every line total. */
    subtotal: DualMoney;
    /** Total of every applied discount allocation (0 when none). */
    discountTotal: DualMoney;
    /** Shipping cost added to the order. */
    shipping: DualMoney;
    /** Total tax added to the order (0 when none / tax-inclusive). */
    tax: DualMoney;
    /** `subtotal - discountTotal + tax + shipping`. */
    grandTotal: DualMoney;
  };
  /**
   * The shop→presentment rate snapshot the order's presentment amounts were
   * formed with. Absent only on an imported order whose source platform reported
   * a single currency (nothing was converted).
   */
  fxRate?: FxRateSnapshot;
  /**
   * Per-discount breakdown of every reduction applied (empty when none). Amounts
   * are in the order's SHOP currency (the merchant accounting / refund basis).
   */
  appliedDiscounts?: OrderDiscountAllocation[];
  /**
   * Per-rate tax breakdown (empty when none). Amounts are in the order's SHOP
   * currency (the merchant accounting / refund basis).
   */
  taxLines?: OrderTaxLine[];
  /** Current lifecycle status. */
  status: OrderStatus;
  /** Audit trail of every status transition. */
  statusHistory: OrderStatusEvent[];
  /** Payment state + provider reference. */
  payment: PaymentInfo;
  /** Id tying together the sibling orders created from the same checkout. */
  checkoutGroupId: string;
  /**
   * Who sold this order, and what the buyer is told about it (#129 §"Order and
   * receipt").
   *
   * Derived from `sellerType` and `commercial_role`, which a CHECK ties
   * together — never re-derived from a retail binding, because a binding
   * retired after the sale must not change what a receipt says. For a
   * `platform` order this is the ONLY seller field: `seller` and `store` are
   * both absent by construction, so a surface reading them for a retail order
   * renders nothing at all.
   */
  commercial: CommercialPresentation;
  /**
   * The Mercaria-retail buyer experience, present exactly on a `platform` order
   * that has its #126 role snapshot.
   *
   * Carries ADR 0004 D9.1's progress stage and #126's two delivery statements
   * kept SEPARATE. Absent on every marketplace order — there is no supplier, no
   * accepted-versus-current distinction and no supply-confirmation window to
   * report, and an empty shape would invite a screen to render one.
   */
  retail?: RetailOrderExperience;
}

/** A compact order projection for buyer/seller order lists. */
export interface OrderSummary {
  /** Stable order id. */
  id: string;
  /** Sequential, human-friendly order number. */
  orderNumber: string;
  /** Current lifecycle status. */
  status: OrderStatus;
  /** The order grand total, in shop + presentment currency. */
  grandTotal: DualMoney;
  /** Total units across all line items. */
  itemCount: number;
  /** Purchased-line image snapshots, in line order. Never read from the current catalog. */
  images?: { url: string; alt: string }[];
  /** Whether this order is fulfilled by a user (P2P) or a store. */
  sellerType: OrderSellerType;
  /** Hydrated P2P seller identity, for `sellerType: 'user'`. */
  seller?: Seller;
  /** Hydrated store identity, for `sellerType: 'store'`. */
  store?: StoreSummary;
  /**
   * Who sold it (#129). Present on a summary as well as on the full order,
   * because an order LIST is a purchase surface too: a row reading only a total
   * and a status cannot tell a buyer whether Mercaria or a merchant sold it,
   * and `sellerType: 'platform'` leaves `seller` and `store` both empty.
   */
  commercial: CommercialPresentation;
  /** ISO-8601 creation time. */
  createdAt: string;
}

/**
 * What a SELLER receives for an order they fulfil — ADR 0003 D13, #106 DTO
 * rule 2.
 *
 * A DIFFERENT type rather than {@link Order} with fields blanked at runtime.
 * The three buyer-identity fields are `Omit`ted, so a merchant serializer that
 * reaches for one fails `tsc` rather than shipping it, and a field added to
 * `Order` later cannot leak into a merchant response by being picked up
 * automatically — the `publicColumns` guarantee, expressed in the DTO layer.
 *
 * What a merchant DOES receive is unchanged and complete: the lines, the
 * totals, the immutable shipping snapshot (recipient name, address, delivery
 * phone), the chosen method and the status trail. That snapshot IS "only the
 * fulfilment contact required for that order" — a parcel needs a name, an
 * address and a number to ring at the door, and the buyer's account email is
 * not among them. Buyer contact for a transactional message goes through
 * Mercaria's own relay (#110), never to the seller raw.
 */
export interface MerchantOrder extends Omit<Order, 'buyer' | 'buyerOxyUserId' | 'buyerContact'> {
  /** The display label and, for an `oxy` order only, the account id. */
  buyer: MerchantBuyerLabel;
  /**
   * The order's immutable marketplace-fee snapshot (#88), on the single-order
   * read only, and absent for an order that has none (POS, connector import).
   */
  marketplaceFee?: OrderFeeSummary;
}

/** {@link MerchantOrder}'s list projection — {@link OrderSummary} plus the label. */
export interface MerchantOrderSummary extends OrderSummary {
  /** The display label and, for an `oxy` order only, the account id. */
  buyer: MerchantBuyerLabel;
}

/**
 * A guest's whole checkout GROUP, as the order portal renders it (#106 DTO
 * rule 7).
 *
 * Grouped by `checkoutGroupId` because that is the SCOPE a portal grant is
 * issued against (ADR 0003 D5): there is no grant to "an email's orders", so
 * there is no DTO for one either. The sibling orders of a multi-seller cart are
 * exactly the set one grant authorizes, and they arrive together or not at all.
 *
 * ## The ACCESS is #108's; the SHAPE is here
 *
 * Nothing in this repository can construct one of these for a guest today —
 * `guest_order_access_grants` does not exist, so the portal subject in
 * `services/orders/order-access.service.ts` is unconstructible and the whole
 * path fails closed. What exists now is the contract and the grouping, so #108
 * adds a grant table and a route and changes no projection.
 */
export interface GuestOrderPortalView {
  /** The scope. Every order below shares it. */
  checkoutGroupId: string;
  /** Where the group stands as a whole, derived from its orders. */
  lifecycle: GuestCheckoutLifecycle;
  /** Whether an Oxy account has claimed the group (#109). */
  claim: GuestCheckoutClaimState;
  /** The contact the group was placed with, redacted. */
  contact: BuyerContactProjection;
  /** Every sibling order of the group, oldest first. */
  orders: Order[];
}

/**
 * Body for `POST /checkout` — place orders from the buyer's current cart.
 *
 * ## `destination` and `addressId` are ONE field in two contract versions
 *
 * `addressId` is the v1 spelling and is still accepted: it means exactly
 * `{type: 'saved_address', addressId}` and the server maps it to that before
 * anything else looks at it (#105 migration rules 1-2). This is a VERSIONED
 * CONTRACT, not a compatibility shim — a shipped mobile build cannot be
 * recalled, and refusing its checkout would strand a buyer mid-purchase over a
 * field name. It retires when the supported client versions have migrated
 * (#105 migration rule 7), and until then exactly one of the two may be
 * present: sending both is a 400 rather than a precedence rule nobody would
 * remember.
 *
 * An OLD client is therefore an authenticated client by construction — it has
 * no way to express a guest destination — which is why the guest path can be
 * added without any client-version negotiation at all.
 */
export interface CheckoutInput {
  /**
   * Where this checkout's goods go. Required unless the v1 `addressId` is used.
   *
   * A guest actor may name `inline_shipping_address` or `pickup` and can never
   * name `saved_address`: the address book is Oxy-scoped, and a guest carries no
   * Oxy id to scope a lookup with (ADR 0003 I1).
   */
  destination?: CheckoutDestination;
  /**
   * v1: the saved address to ship to. Equivalent to
   * `{type: 'saved_address', addressId}`; see the interface docblock.
   */
  addressId?: string;
  /**
   * How to reach the buyer about this order.
   *
   * REQUIRED for a guest — ADR 0003 D4's contact record cannot exist without
   * it — and optional for an authenticated buyer, whose transactional channel
   * is their Oxy account. It is never filled in from an Oxy profile behind the
   * buyer's back (#105 actor rule 6): absent means absent.
   */
  contact?: CheckoutContactInput;
  /**
   * Opt in to marketing email. Defaults to FALSE, is never required to buy, and
   * is deliberately a field of its own rather than a property of `contact`:
   * permission to send a receipt comes from the purchase, permission to market
   * comes from here, and one must never be read as the other (#105 privacy
   * rules 1-2, 10).
   */
  marketingOptIn?: boolean;
  /**
   * Restrict the checkout to these seller groups, keyed exactly like the order
   * grouping (`store:<storeId>` or `user:<oxyUserId>`). When provided, only the
   * matching cart lines are placed (one order per listed group) and every other
   * line stays in the cart. When absent, the WHOLE cart is checked out and
   * emptied — the original behavior.
   */
  sellerKeys?: string[];
  /**
   * Per-seller shipping method selection, keyed by the seller group key
   * (`store:<storeId>` or `user:<oxyUserId>`). Absent groups default to
   * `standard`.
   */
  shippingSelections?: Record<string, ShippingMethod>;
  /**
   * Discount codes to apply at checkout, merged with any codes already pinned to
   * the cart. Only honored for store-owned seller groups; ignored for P2P.
   */
  discountCodes?: string[];
  /**
   * Which rail to fund this checkout through.
   *
   * Absent means "whatever this deployment offers": the card rail when it is
   * enabled, and no payment at all when it is not — which is exactly the
   * behaviour every client had before a rail existed, so an old client keeps
   * working unchanged.
   *
   * Naming a rail the deployment does not offer is REFUSED rather than silently
   * downgraded. A buyer who asked to pay by card and got an unpayable order back
   * with a 201 has been told the wrong thing.
   */
  paymentMethod?: CheckoutPaymentMethod;
  /**
   * The country the buyer is in, for the place of supply of any DIGITAL line
   * (#1015 W11, ADR 0010 D10). ISO 3166-1 alpha-2.
   *
   * **Required** when the destination is `digital_delivery`: that checkout has no
   * address, so there is nothing to derive a country from and a digital supply
   * with no place of supply cannot be taxed. **Optional** for a mixed
   * physical + digital checkout, where absence derives it from the fulfilment
   * country — the shipping address's, or the pickup location's — and records the
   * evidence as `saved_address_country` rather than as a declaration the buyer
   * never made.
   *
   * One field with one documented fallback, deliberately. A second spelling
   * (a field on the destination, say) would need a precedence rule, and a
   * precedence rule between two names for one value is the thing
   * `destinationFromInput` refuses to have for `addressId`.
   */
  digitalSupplyCountry?: string;
  /**
   * Express consent to immediate digital supply, and acknowledgement that the
   * statutory withdrawal right is lost with it (#1015 W11 requirement 6).
   *
   * Required when the checkout contains any digital line, because without it the
   * order's withdrawal basis is `statutory_cooling_off` and supply may not begin
   * — which for a download means the thing the buyer came for does not happen.
   * Refusing the checkout is the honest outcome: an order that takes the money
   * and withholds the file is worse than one that explains what the tick box is.
   */
  digitalSupplyConsent?: boolean;
}

/**
 * What a digital order records about where it was supplied and on what terms.
 *
 * Three fields and no fourth. There is no region, no postal code, no locale and
 * no IP-derived anything: an electronically supplied service is taxed at the
 * member-state level, and `FORBIDDEN_DIGITAL_SUPPLY_EVIDENCE_KINDS` names what
 * may never establish the country so the absence reads as a decision.
 */
export interface OrderDigitalSupply {
  /** ISO 3166-1 alpha-2, uppercased. */
  country: string;
  /** What established the country — never an IP geolocation. */
  evidence: DigitalSupplyEvidenceKind;
  /** Which withdrawal regime this order's digital lines fall under. */
  withdrawalBasis: DigitalWithdrawalBasis;
  /**
   * When the buyer acknowledged the immediate-supply waiver, ISO-8601.
   *
   * Present exactly when `withdrawalBasis` is `waived_on_immediate_supply`,
   * paired by a database CHECK: a waiver nobody can date is, in a dispute, the
   * same as no waiver.
   */
  consentAt?: string;
}

/** Result of a successful checkout: the group id + a summary of each new order. */
export interface CheckoutResult {
  /** Id tying together the orders created from this checkout. */
  checkoutGroupId: string;
  /** A summary of each order created (one per seller). */
  orders: OrderSummary[];
  /**
   * What the buyer's client needs to pay, when a rail was engaged.
   *
   * Absent when no payment was opened — a deployment with no rail enabled, or a
   * `mock` checkout whose dev seam funds the group from its own endpoint. A
   * replay of the same `Idempotency-Key` returns the SAME handoff, because both
   * the payment record and the rail's own object converge (ADR 0001 D11) rather
   * than being created a second time.
   */
  payment?: CheckoutPaymentHandoff;
  /**
   * EVERY payment this checkout needs, `payment` being the first.
   *
   * A card cart with several sellers is one direct charge per seller (Peable ADR
   * 0015 §2: a card Checkout Session names exactly one seller), so the buyer pays
   * one session after another. Carts of one seller, FairCoin-only carts and a
   * cart's Mercaria-sold (retail) orders are one session each; a cart of those
   * has exactly one entry. Absent when no payment was opened.
   */
  payments?: CheckoutPaymentHandoff[];
}

/**
 * What a buyer may learn about their checkout group's payment while it is in
 * flight.
 *
 * The read side of "a client cannot forge paid state" (#45 invariant 6): a
 * client that has just finished a rail's payment sheet asks HERE what happened,
 * rather than reporting what it thinks happened. So this endpoint is the reason
 * the client's own result callback can stay purely cosmetic.
 *
 * Coarse on purpose. Order status and payment status are facts the buyer already
 * sees on their own orders; provider objects, transfers and ledger entries are
 * merchant and operator detail and are not projected here.
 */
export interface CheckoutPaymentStatus {
  checkoutGroupId: string;
  /**
   * The payment's status, absent when no payment has been opened for the group
   * — a checkout placed on a deployment with no rail enabled is the ordinary
   * case, not an error.
   */
  status?: PaymentStatus;
  provider?: PaymentProviderId;
  /** What the buyer is being charged, once a payment exists. */
  amount?: Money;
  /**
   * Every payment of the group and where it stands — one per seller for a card
   * cart of several sellers (ADR 0022). `status`, `provider` and `amount` above
   * stay the first payment's (and the only one's) for older clients.
   */
  payments?: CheckoutPaymentSummary[];
  /** The group's orders and where each one stands. */
  orders: CheckoutPaymentOrderState[];
}

/** One payment of a checkout group inside {@link CheckoutPaymentStatus}. */
export interface CheckoutPaymentSummary {
  paymentId: string;
  status: PaymentStatus;
  provider: PaymentProviderId;
  amount: Money;
  /** The orders this payment funds. */
  orderIds: string[];
}

/** One order's coarse state inside {@link CheckoutPaymentStatus}. */
export interface CheckoutPaymentOrderState {
  id: string;
  orderNumber: string;
  status: OrderStatus;
  paymentStatus: OrderPaymentStatus;
}
