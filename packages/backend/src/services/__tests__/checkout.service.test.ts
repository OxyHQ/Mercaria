/**
 * Unit tests for `checkout.service`.
 *
 * The catalogue lives in Postgres now, so the listing/variant REPOSITORIES are
 * what this file mocks on that side — `findListingsByIds` / `findListingChildren`
 * and `findVariantsByIds` / `findVariantOptionValues` — as plain async functions
 * returning FLAT rows. Checkout resolves each cart line into a `ResolvedLine`
 * carrying `{cartItem, listing, variant, images, collectionIds, optionValues}`,
 * and the last three come from those two batched child reads rather than off the
 * documents, so the fixtures supply them separately from the rows.
 *
 * The order side is a repository too now — `insertOrder` takes the whole
 * aggregate (order + items + status history + allocations + tax lines) and
 * `nextOrderNumber` comes from a sequence, so the assertions read
 * `insertOrder`'s input. The `redeemDiscountCode` ceiling check lives in the
 * repository, so what this file checks is that it is called EXACTLY once per
 * redeemed code on a fresh checkout and never on a replay.
 *
 * Everything else is mocked as before: the cart/inventory services, the address
 * and store repositories, the order-hydration summarizer, the media chokepoint,
 * the pricing engine and Redis.
 *
 * Tests assert the F4 checkout contract: multi-seller split (one order per
 * seller, shared `checkoutGroupId`), reservation rollback on a later
 * out-of-stock line, idempotent replay via Redis, the B4 totals shape
 * (subtotal/discountTotal/shipping/tax/grandTotal) with the line snapshot's
 * thumbnail and option values, that a redeemed discount's usage increments
 * EXACTLY once on a fresh checkout (never on replay), and that a variant with NO
 * price is REFUSED rather than snapshotted onto an order as free.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { uuidv7 } from '@oxy.so/db';
import type { PricingResult } from '../pricing.service.js';
import type { DualMoney, Money } from '@mercaria/shared-types';
import type {
  ListingChildren,
  ListingImageRecord,
  ListingRecord,
} from '../../db/catalog/listingRepository.js';
import type {
  VariantOptionValueRecord,
  VariantRecord,
} from '../../db/catalog/variantRepository.js';

const getCart = vi.fn();
const clearCart = vi.fn();
const removeCartLines = vi.fn();
const reserve = vi.fn();
const release = vi.fn();
const findListingsByIds = vi.fn();
const findListingChildren = vi.fn();
const findVariantsByIds = vi.fn();
const findVariantOptionValues = vi.fn();
const findStoresByIds = vi.fn();
const findAddress = vi.fn();
const insertOrder = vi.fn();
const findOrdersByCheckoutGroup = vi.fn();
const nextOrderNumber = vi.fn();
const summarizeOrders = vi.fn();
const getRedisClient = vi.fn();
const enqueueOrderEvent = vi.fn();
const calculateTotals = vi.fn();
const redeemDiscountCode = vi.fn();
const findProviderAccountByOwner = vi.fn();

// The trader / private-seller lookups (DSA Art. 30-31) read Postgres; this suite mocks
// its repositories, and a seller with no compliance row is exactly the unverified-legacy case.
vi.mock('../../db/dac7/dac7Repository.js', () => ({
  findTaxProfile: vi.fn(async () => undefined),
  findOwnersWithTaxProfile: vi.fn(async () => undefined),
  upsertTaxProfile: vi.fn(async () => undefined),
  findTaxProfilesForReport: vi.fn(async () => undefined),
  aggregateOrdersForYear: vi.fn(async () => undefined),
  replaceQuartersForYear: vi.fn(async () => undefined),
  findQuartersForSeller: vi.fn(async () => undefined),
  findQuartersForYear: vi.fn(async () => undefined),
  findRequest: vi.fn(async () => undefined),
  findOpenRequestsForOwner: vi.fn(async () => undefined),
  insertRequest: vi.fn(async () => undefined),
  listRequests: vi.fn(async () => undefined),
  setReminder: vi.fn(async () => undefined),
  markRequestActioned: vi.fn(async () => undefined),
  markRequestsProvided: vi.fn(async () => undefined),
  findActionedOwners: vi.fn(async () => []),
  recordAccess: vi.fn(async () => undefined),
}));
vi.mock('../../db/sellerCompliance/sellerComplianceRepository.js', () => ({
  findLatestDeclaration: vi.fn(async () => undefined),
  listDeclarations: vi.fn(async () => undefined),
  recordDeclaration: vi.fn(async () => undefined),
  markRepromptRequired: vi.fn(async () => undefined),
  countSellerPaidOrdersInYear: vi.fn(async () => undefined),
  findTraderProfile: vi.fn(async () => undefined),
  findTraderProfileById: vi.fn(async () => undefined),
  findTraderProfilesByOwners: vi.fn(async () => []),
  upsertTraderProfile: vi.fn(async () => undefined),
  setTraderStatus: vi.fn(async () => undefined),
  appendVerificationEvent: vi.fn(async () => undefined),
  listVerificationEvents: vi.fn(async () => undefined),
  findLapsedCorrections: vi.fn(async () => undefined),
  findListingTraderSafety: vi.fn(async () => undefined),
  upsertListingTraderSafety: vi.fn(async () => undefined),
  findListingBuyers: vi.fn(async () => undefined),
  findListingForNotice: vi.fn(async () => undefined),
  insertIllegalProductNotice: vi.fn(async () => undefined),
  listActiveIllegalProductNotices: vi.fn(async () => undefined),
  findListingTraderSafetyByListingIds: vi.fn(async () => []),
  listTraderProfiles: vi.fn(async () => undefined),
}));
vi.mock('../cart.service.js', () => ({
  getCart: (...args: unknown[]) => getCart(...args),
  clearCart: (...args: unknown[]) => clearCart(...args),
  removeCartLines: (...args: unknown[]) => removeCartLines(...args),
}));

vi.mock('../inventory.service.js', () => ({
  reserve: (...args: unknown[]) => reserve(...args),
  release: (...args: unknown[]) => release(...args),
}));

vi.mock('../../db/catalog/listingRepository.js', () => ({
  findListingsByIds: (...args: unknown[]) => findListingsByIds(...args),
  findListingChildren: (...args: unknown[]) => findListingChildren(...args),
}));

vi.mock('../../db/catalog/variantRepository.js', () => ({
  findVariantsByIds: (...args: unknown[]) => findVariantsByIds(...args),
  findVariantOptionValues: (...args: unknown[]) => findVariantOptionValues(...args),
}));

// #90: the condition domain's reads. Mocked as empty rather than left to hit a
// mocked `getDb()` that has no `.select` — this suite mocks REPOSITORIES, and a
// repository is exactly what these are.
vi.mock('../../db/condition/conditionRepository.js', () => ({
  findConditionDetailsForListings: vi.fn(async () => []),
  findConditionPhotosForListings: vi.fn(async () => []),
}));

vi.mock('../../db/stores/storeRepository.js', () => ({
  findStoresByIds: (...args: unknown[]) => findStoresByIds(...args),
}));

vi.mock('../../db/buyers/addressRepository.js', () => ({
  findAddress: (...args: unknown[]) => findAddress(...args),
}));

/**
 * No cart line is a Mercaria-retail line in these fixtures (#123).
 *
 * Mocked rather than left to reach Postgres, exactly as every other repository
 * in this file is: `partitionRetailLines` asks which variants carry a LIVE
 * binding, and it asks BEFORE grouping — so an unmocked lookup would be the one
 * database call in a suite that has no connection.
 *
 * An empty map means every line groups by its seller, which is what these
 * marketplace fixtures are about. The retail path's own behaviour is pinned by
 * `retail-checkout-isolation.test.ts` and `retail-checkout.realdb.test.ts`,
 * where a binding is a real row against a real server.
 */
vi.mock('../../db/retailCheckout/retailCheckoutRepository.js', () => ({
  findLiveRetailBindingsForVariants: vi.fn(async () => new Map()),
  insertRetailProcurementIntents: vi.fn(async () => []),
}));

// #1015: the catalogue↔digital join. Empty, because every fixture in this file
// is a physical listing — which is what makes the absence of a digital snapshot on
// the orders it places a real assertion rather than a side effect of nothing
// having been configured.
vi.mock('../../db/digital/bindingRepository.js', () => ({
  findDigitalBindings: vi.fn(async () => []),
  upsertDigitalBinding: vi.fn(async () => undefined),
}));
vi.mock('../../db/orders/orderRepository.js', () => ({
  insertOrder: (...args: unknown[]) => insertOrder(...args),
  findOrdersByCheckoutGroup: (...args: unknown[]) => findOrdersByCheckoutGroup(...args),
  findOrderByIdempotencyKey: vi.fn(),
  nextOrderNumber: (...args: unknown[]) => nextOrderNumber(...args),
}));

vi.mock('../../db/merchandising/discountRepository.js', () => ({
  redeemDiscountCode: (...args: unknown[]) => redeemDiscountCode(...args),
}));

vi.mock('../order-hydration.service.js', () => ({
  summarizeOrders: (...args: unknown[]) => summarizeOrders(...args),
}));

vi.mock('../catalog-hydration.service.js', () => ({
  resolveMedia: (value: string) => `resolved:${value}`,
}));

vi.mock('../pricing.service.js', () => ({
  calculateTotals: (...args: unknown[]) => calculateTotals(...args),
}));

vi.mock('../../queue/producers.js', () => ({
  enqueueOrderEvent: (...args: unknown[]) => enqueueOrderEvent(...args),
}));

vi.mock('../../lib/redis.js', () => ({
  getRedisClient: () => getRedisClient(),
  withRedisTimeout: (p: Promise<unknown>) => p,
}));

// The payment-readiness gate's data source, mocked only so its ABSENCE of calls
// can be asserted. This suite runs with the card rail OFF (no PEABLE_ENABLED),
// which is the branch every other test in this file implicitly depends on: the
// gate must not query, must not reach Postgres, and must not change a single
// existing behaviour. The ON branch lives in `checkout.payment-gate.test.ts`,
// because `config` freezes `process.env` at module load and one registry cannot
// hold both.
vi.mock('../../db/payments/providerAccountRepository.js', () => ({
  findProviderAccountByOwner: (...args: unknown[]) => findProviderAccountByOwner(...args),
}));

// The fee context (#88), pinned to "no active schedule" — the zero-fee
// configuration every pre-#88 behaviour in this suite was written against.
// Only the SCHEDULE LOAD is stubbed (it is the one Postgres read); selection,
// calculation and the snapshot plan run for real, so every order this suite
// creates carries a real `no_active_schedule` snapshot through `insertOrder`.
vi.mock('../fees/order-fees.service.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../fees/order-fees.service.js')>();
  return {
    ...actual,
    loadFeeScheduleContext: () => Promise.resolve({ at: new Date(), schedules: [] }),
  };
});

// The merchant ACTIVATION settings row (#85), pinned to "unwritten" — a store
// that has decided nothing, which is what every pre-#85 fixture in this suite
// is. The gate's other input is the fee schedule, and the mock above pins that
// to "none applicable", so the whole activation gate is a no-op here and the
// behaviours below are unchanged. It is stubbed at the REPOSITORY rather than at
// the gate deliberately: mocking the gate itself would make this suite unable to
// notice if the gate started refusing.
vi.mock('../../db/merchantActivation/activationSettingsRepository.js', () => ({
  readMerchantActivationSettings: () =>
    Promise.resolve({
      exists: false,
      nativeCheckoutIntent: 'enabled',
      guestCheckoutIntent: 'enabled',
      supportEmail: null,
      supportUrl: null,
      platformHeld: false,
    }),
}));

import { checkout } from '../checkout.service.js';
import { isMercariaError, outOfStock } from '../../lib/errors/error-codes.js';
import { ErrorCodes } from '../../utils/api-response.js';

/** A `DualMoney` in FAIR where shop == presentment (a same-currency checkout). */
function fairDual(amount: number): DualMoney {
  const money: Money = { amount, currency: 'FAIR' };
  return { shop: { ...money }, presentment: { ...money } };
}

/**
 * A deterministic pricing result for a group: subtotal = sum of line totals,
 * zero discount/tax by default, grandTotal = subtotal (checkout adds shipping
 * afterward). `perLineDiscount` mirrors the group's line count. Totals are
 * `DualMoney` (shop == presentment in these FAIR fixtures).
 */
function pricingResultFor(lineCount: number, subtotal: number): PricingResult {
  return {
    subtotal: fairDual(subtotal),
    discountTotal: fairDual(0),
    tax: fairDual(0),
    shipping: fairDual(0),
    grandTotal: fairDual(subtotal),
    appliedDiscounts: [],
    taxLines: [],
    perLineDiscount: Array.from({ length: lineCount }, () => fairDual(0)),
  };
}

const USER = 'buyer-1';
/** The resolved actor checkout takes since #105 (ADR 0003 D1). */
const ACTOR = { kind: 'oxy', oxyUserId: USER } as const;
/** The cart OWNER checkout builds from that user id (#104). */
const OWNER = { kind: 'oxy_user', oxyUserId: USER } as const;
const ADDRESS_ID = uuidv7();

/** Every row fixture carries the same timestamps; none of them is asserted on. */
const AT = new Date('2026-01-01T00:00:00.000Z');

/** A cart item DTO as `getCart` returns it. */
function cartItem(overrides: {
  listingId: string;
  variantId: string;
  amount?: number;
  quantity?: number;
}) {
  return {
    listingId: overrides.listingId,
    variantId: overrides.variantId,
    title: 'Thing',
    variantTitle: 'Default Title',
    unitPrice: { amount: overrides.amount ?? 1000, currency: 'FAIR' as const },
    quantity: overrides.quantity ?? 1,
    available: 10,
    lineTotal: {
      amount: (overrides.amount ?? 1000) * (overrides.quantity ?? 1),
      currency: 'FAIR' as const,
    },
  };
}

/**
 * A `listings` ROW (store- or user-owned) as the repository returns it: flat,
 * `id` not `_id`, and with NO `images` array — the gallery is a child table.
 *
 * The owner argument moves BOTH owner columns, since
 * `listings_owner_exclusivity_check` refuses a row carrying an `oxyUserId` and a
 * `storeId` at once.
 */
function listingRow(
  id: string,
  owner: { ownerType: 'store'; storeId: string } | { ownerType: 'user'; oxyUserId: string },
): ListingRecord {
  return {
    isDemo: false,
    id,
    ownerType: owner.ownerType,
    oxyUserId: owner.ownerType === 'user' ? owner.oxyUserId : null,
    storeId: owner.ownerType === 'store' ? owner.storeId : null,
    productTypeDefinitionId: null,
    title: 'Thing',
    description: 'A thing',
    condition: 'new',
    conditionAssertion: 'seller_declared',
    conditionSourceLabel: null,
    conditionAcknowledgedAt: null,
    status: 'active',
    categoryId: null,
    categorySlugs: [],
    tags: [],
    priceRangeMinAmount: null,
    priceRangeMinCurrency: null,
    priceRangeMaxAmount: null,
    priceRangeMaxCurrency: null,
    hasInventory: true,
    variantCount: 1,
    vendor: null,
    productType: null,
    handle: null,
    seoTitle: null,
    seoDescription: null,
    sourceConnectionId: null,
    sourceProvider: null,
    sourceExternalId: null,
    sourceExternalUpdatedAt: null,
    overriddenFields: [],
    archivedBy: null,
    archivedFromStatus: null,
    rating: 0,
    reviewCount: 0,
    favoriteCount: 0,
    publishedAt: AT,
    createdAt: AT,
    updatedAt: AT,
    searchVector: '',
  };
}

/**
 * A `product_variants` ROW. Its NATIVE `priceAmount`/`priceCurrency` drive
 * pricing and the order money (default ⊜1000); both columns are nullable and
 * absent TOGETHER, which is the `product_variants_price_paired_check` shape.
 */
function variantRow(id: string, listingId: string, amount: number | null = 1000): VariantRecord {
  return {
    id,
    listingId,
    title: 'Default Title',
    sku: null,
    barcode: null,
    priceAmount: amount,
    priceCurrency: amount === null ? null : 'FAIR',
    compareAtPriceAmount: null,
    compareAtPriceCurrency: null,
    inventoryTracked: true,
    inventoryAvailable: 10,
    inventoryCommitted: 0,
    sourceConnectionId: null,
    sourceProvider: null,
    sourceExternalVariantId: null,
    sourceExternalInventoryItemId: null,
    position: 0,
    createdAt: AT,
    updatedAt: AT,
  };
}

/** One `listing_images` row. */
function imageRow(listingId: string, fileId: string, position = 0): ListingImageRecord {
  return {
    id: uuidv7(),
    kind: 'image',
    listingId,
    fileId,
    alt: null,
    position,
    createdAt: AT,
    updatedAt: AT,
  };
}

/** One `product_variant_option_values` row. */
function optionValueRow(variantId: string, name: string, value: string): VariantOptionValueRecord {
  return { id: uuidv7(), variantId, name, value, position: 0, createdAt: AT, updatedAt: AT };
}

/**
 * The default `findListingChildren` batch: every listing asked for has a single
 * gallery image `img-1` and no options/collection memberships. This mirrors the
 * old fixture, where each listing document carried `images: [{fileId: 'img-1'}]`.
 */
function childrenWithOneImageEach(listingIds: readonly string[]): ListingChildren {
  return {
    media: new Map(),
    images: new Map(listingIds.map((id) => [id, [imageRow(id, 'img-1')]])),
    options: new Map(),
    collectionIds: new Map(),
  };
}

/**
 * An `addresses` ROW as `findAddress` returns it: flat, `id` rather than `_id`,
 * and every optional field NULL rather than absent. `snapshotAddress` must leave
 * all four off the order's address snapshot — a snapshot carrying `line2: null`
 * prints a blank line on the shipping label.
 */
const addressRow = {
  id: ADDRESS_ID,
  oxyUserId: USER,
  label: null,
  recipientName: 'Buyer One',
  line1: '1 Main St',
  line2: null,
  city: 'Town',
  region: null,
  postalCode: '00001',
  country: 'US',
  phone: null,
  isDefault: true,
  createdAt: AT,
  updatedAt: AT,
};

beforeEach(() => {
  getCart.mockReset();
  clearCart.mockReset().mockResolvedValue(undefined);
  removeCartLines.mockReset().mockResolvedValue(undefined);
  reserve.mockReset().mockResolvedValue(undefined);
  release.mockReset().mockResolvedValue(undefined);
  findListingsByIds.mockReset();
  findVariantsByIds.mockReset();
  // The gallery and the variant option values are batched child reads now.
  findListingChildren
    .mockReset()
    .mockImplementation((listingIds: readonly string[]) =>
      Promise.resolve(childrenWithOneImageEach(listingIds)),
    );
  findVariantOptionValues.mockReset().mockResolvedValue(new Map());
  // No store docs found → shop currency falls back to a line's native currency (FAIR).
  findStoresByIds.mockReset().mockResolvedValue([]);
  findAddress.mockReset();
  insertOrder.mockReset();
  findOrdersByCheckoutGroup.mockReset();
  nextOrderNumber.mockReset();
  summarizeOrders.mockReset();
  getRedisClient.mockReset().mockReturnValue(null);
  enqueueOrderEvent.mockReset().mockResolvedValue(undefined);
  redeemDiscountCode.mockReset().mockResolvedValue(true);
  findProviderAccountByOwner.mockReset();
  // Default pricing: zero discount/tax, subtotal derived from the group's lines.
  calculateTotals
    .mockReset()
    .mockImplementation(
      (input: { lines: { unitPrice: { amount: number }; quantity: number }[] }) => {
        const subtotal = input.lines.reduce((s, l) => s + l.unitPrice.amount * l.quantity, 0);
        return Promise.resolve(pricingResultFor(input.lines.length, subtotal));
      },
    );
});

describe('checkout.service.checkout — multi-seller split', () => {
  it('creates one order per seller, all sharing the same checkoutGroupId', async () => {
    const L1 = uuidv7();
    const L2 = uuidv7();
    const L3 = uuidv7();
    const V1 = uuidv7();
    const V2 = uuidv7();
    const V3 = uuidv7();

    getCart.mockResolvedValueOnce({
      id: 'cart-1',
      currency: 'FAIR',
      items: [
        cartItem({ listingId: L1, variantId: V1 }),
        cartItem({ listingId: L2, variantId: V2 }),
        cartItem({ listingId: L3, variantId: V3 }),
      ],
      subtotal: { amount: 3000, currency: 'FAIR' },
    });
    findAddress.mockResolvedValueOnce(addressRow);
    findListingsByIds.mockResolvedValueOnce([
      listingRow(L1, { ownerType: 'store', storeId: 'store-A' }),
      listingRow(L2, { ownerType: 'store', storeId: 'store-B' }),
      listingRow(L3, { ownerType: 'user', oxyUserId: 'seller-X' }),
    ]);
    findVariantsByIds.mockResolvedValueOnce([
      variantRow(V1, L1),
      variantRow(V2, L2),
      variantRow(V3, L3),
    ]);
    nextOrderNumber
      .mockResolvedValueOnce('MRC-000001')
      .mockResolvedValueOnce('MRC-000002')
      .mockResolvedValueOnce('MRC-000003');
    insertOrder.mockImplementation((input: Record<string, unknown>) =>
      Promise.resolve({ ...input, id: `order-${String(input.orderNumber)}` }),
    );
    summarizeOrders.mockImplementation((orders: unknown[]) =>
      Promise.resolve(
        orders.map((_, i) => ({
          id: `o${i}`,
          orderNumber: `MRC-00000${i}`,
          status: 'pending_payment',
        })),
      ),
    );

    const result = await checkout(ACTOR, { addressId: ADDRESS_ID });

    expect(insertOrder).toHaveBeenCalledTimes(3);
    const groupIds = insertOrder.mock.calls.map(
      (c) => (c[0] as { checkoutGroupId: string }).checkoutGroupId,
    );
    expect(new Set(groupIds).size).toBe(1);
    expect(result.checkoutGroupId).toBe(groupIds[0]);
    expect(result.orders).toHaveLength(3);
    expect(reserve).toHaveBeenCalledTimes(3);
    expect(clearCart).toHaveBeenCalledWith(OWNER);

    // The disabled half of the #46 checkout gate, pinned where three real seller
    // groups have just gone through the whole path: not one readiness lookup
    // happened. So a deployment without Stripe behaves exactly as it did before
    // #46, and does not need Postgres reachable to take an order. The assertion
    // is the ABSENCE of the call rather than "checkout succeeded", which would
    // also hold if the gate had run and happened to pass. The enabled branch is
    // `checkout.payment-gate.test.ts`.
    expect(findProviderAccountByOwner).not.toHaveBeenCalled();
  });
});

describe('checkout.service.checkout — a native non-FAIR checkout', () => {
  it('places a EUR order end to end and snapshots a complete EUR→EUR rate', async () => {
    // Everything about this sale is EUR: the listing's native price, the P2P
    // seller's accounting currency and the buyer's presentment currency. Nothing
    // is converted, so no cross-currency rate is consulted and the sale does not
    // depend on FAIR being quotable — the point of the case.
    const L1 = uuidv7();
    const V1 = uuidv7();
    const eur = (amount: number): Money => ({ amount, currency: 'EUR' });

    getCart.mockResolvedValueOnce({
      id: 'cart-eur',
      currency: 'EUR',
      items: [
        {
          ...cartItem({ listingId: L1, variantId: V1, amount: 4500 }),
          unitPrice: eur(4500),
          lineTotal: eur(4500),
        },
      ],
      subtotal: eur(4500),
    });
    findAddress.mockResolvedValueOnce(addressRow);
    findListingsByIds.mockResolvedValueOnce([
      listingRow(L1, { ownerType: 'user', oxyUserId: 'seller-X' }),
    ]);
    // The variant's NATIVE price columns are what make this a EUR sale end to
    // end — the seller's accounting currency falls back to the line's own
    // currency for a P2P group, so nothing here is FAIR.
    findVariantsByIds.mockResolvedValueOnce([
      { ...variantRow(V1, L1, 4500), priceCurrency: 'EUR' },
    ]);
    calculateTotals.mockImplementationOnce(() => {
      const dual = (amount: number): DualMoney => ({ shop: eur(amount), presentment: eur(amount) });
      return Promise.resolve({
        subtotal: dual(4500),
        discountTotal: dual(0),
        tax: dual(0),
        shipping: dual(0),
        grandTotal: dual(4500),
        appliedDiscounts: [],
        taxLines: [],
        perLineDiscount: [dual(0)],
      });
    });
    nextOrderNumber.mockResolvedValueOnce('MRC-000900');
    insertOrder.mockImplementation((input: Record<string, unknown>) =>
      Promise.resolve({ ...input, id: 'order-eur' }),
    );
    summarizeOrders.mockResolvedValueOnce([
      { id: 'order-eur', orderNumber: 'MRC-000900', status: 'pending_payment' },
    ]);

    await checkout(ACTOR, { addressId: ADDRESS_ID });

    expect(insertOrder).toHaveBeenCalledTimes(1);
    const doc = insertOrder.mock.calls[0][0] as {
      totals: { grandTotal: DualMoney };
      fxRate: { from: string; to: string; rate: number; provider: string; asOf: string };
    };
    // The pricing engine was asked to price in EUR, and both money sides are EUR.
    expect(calculateTotals.mock.calls[0][0]).toMatchObject({
      currency: 'EUR',
      presentmentCurrency: 'EUR',
    });
    expect(doc.totals.grandTotal.shop.currency).toBe('EUR');
    expect(doc.totals.grandTotal.presentment.currency).toBe('EUR');
    // The snapshot is COMPLETE — a rate nobody can attribute is not reproducible.
    expect(doc.fxRate.from).toBe('EUR');
    expect(doc.fxRate.to).toBe('EUR');
    expect(doc.fxRate.rate).toBe(1);
    expect(doc.fxRate.provider).toEqual(expect.any(String));
    expect(doc.fxRate.provider.length).toBeGreaterThan(0);
    expect(Number.isNaN(Date.parse(doc.fxRate.asOf))).toBe(false);
  });
});

describe('checkout.service.checkout — reservation rollback', () => {
  it('releases prior reservations and creates no order when a later line is out of stock', async () => {
    const L1 = uuidv7();
    const L2 = uuidv7();
    const V1 = uuidv7();
    const V2 = uuidv7();

    getCart.mockResolvedValueOnce({
      id: 'cart-1',
      currency: 'FAIR',
      items: [
        cartItem({ listingId: L1, variantId: V1, quantity: 2 }),
        cartItem({ listingId: L2, variantId: V2, quantity: 5 }),
      ],
      subtotal: { amount: 7000, currency: 'FAIR' },
    });
    findAddress.mockResolvedValueOnce(addressRow);
    findListingsByIds.mockResolvedValueOnce([
      listingRow(L1, { ownerType: 'user', oxyUserId: 'seller-X' }),
      listingRow(L2, { ownerType: 'store', storeId: 'store-A' }),
    ]);
    findVariantsByIds.mockResolvedValueOnce([variantRow(V1, L1), variantRow(V2, L2)]);

    // First reserve succeeds; second throws OUT_OF_STOCK.
    reserve
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(outOfStock('Insufficient stock to reserve'));

    await expect(checkout(ACTOR, { addressId: ADDRESS_ID })).rejects.toSatisfy(
      (err: unknown) => isMercariaError(err) && err.code === ErrorCodes.OUT_OF_STOCK,
    );

    // Only the first (succeeded) line is released; the failing line is not.
    expect(release).toHaveBeenCalledTimes(1);
    // The third argument is the LOCATION, and `undefined` is asserted rather
    // than elided: a delivery routes to the store's default location, and a
    // rollback that released at a location the reservation was not taken at
    // would move stock between branches silently (#93).
    expect(release).toHaveBeenCalledWith(V1, 2, undefined);
    expect(release).not.toHaveBeenCalledWith(V2, 5, undefined);
    expect(insertOrder).not.toHaveBeenCalled();
  });
});

describe('checkout.service.checkout — idempotent replay', () => {
  it.each(['__pending__', '__pending__:another-request'])(
    'refuses an in-flight legacy or owned claim: %s',
    async (marker) => {
      getRedisClient.mockReturnValue({
        set: vi.fn().mockResolvedValue(null),
        get: vi.fn().mockResolvedValue(marker),
      });
      await expect(checkout(ACTOR, { addressId: ADDRESS_ID }, 'pending-key')).rejects.toThrow(
        'Checkout already in progress',
      );
      expect(getCart).not.toHaveBeenCalled();
      expect(insertOrder).not.toHaveBeenCalled();
    },
  );

  it('does not release a claim for an unknown failure', async () => {
    const redis = { set: vi.fn().mockResolvedValue('OK'), eval: vi.fn() };
    getRedisClient.mockReturnValue(redis);
    getCart.mockRejectedValueOnce(new Error('database unavailable'));
    await expect(checkout(ACTOR, { addressId: ADDRESS_ID }, 'unknown-key')).rejects.toThrow(
      'database unavailable',
    );
    expect(redis.eval).not.toHaveBeenCalled();
    expect(insertOrder).not.toHaveBeenCalled();
  });

  it('returns the original orders without reserving or creating again', async () => {
    const storedGroupId = 'group-prior-1';
    const redis = {
      set: vi.fn().mockResolvedValue(null), // claim lost → already exists
      get: vi.fn().mockResolvedValue(storedGroupId),
    };
    getRedisClient.mockReturnValue(redis);

    const priorOrders = [{ id: 'o1', checkoutGroupId: storedGroupId }];
    findOrdersByCheckoutGroup.mockResolvedValueOnce(priorOrders);
    summarizeOrders.mockResolvedValueOnce([
      { id: 'o1', orderNumber: 'MRC-000001', status: 'paid' },
    ]);

    const result = await checkout(ACTOR, { addressId: ADDRESS_ID }, 'idem-key-1');

    expect(result.checkoutGroupId).toBe(storedGroupId);
    expect(reserve).not.toHaveBeenCalled();
    expect(insertOrder).not.toHaveBeenCalled();
    expect(getCart).not.toHaveBeenCalled();
  });
});

describe('checkout.service.checkout — totals', () => {
  it('sets grandTotal = pricing.grandTotal + standard shipping (B4 shape)', async () => {
    const L1 = uuidv7();
    const V1 = uuidv7();

    getCart.mockResolvedValueOnce({
      id: 'cart-1',
      currency: 'FAIR',
      items: [cartItem({ listingId: L1, variantId: V1, amount: 2500, quantity: 2 })], // line 5000
      subtotal: { amount: 5000, currency: 'FAIR' },
    });
    findAddress.mockResolvedValueOnce(addressRow);
    findListingsByIds.mockResolvedValueOnce([
      listingRow(L1, { ownerType: 'store', storeId: 'store-A' }),
    ]);
    // Native variant price ⊜2500 × 2 = the ⊜5000 line the mock pricing sums.
    findVariantsByIds.mockResolvedValueOnce([variantRow(V1, L1, 2500)]);
    // The snapshotted option values come from the variant's CHILD table.
    findVariantOptionValues.mockResolvedValueOnce(
      new Map([[V1, [optionValueRow(V1, 'Size', 'M')]]]),
    );
    nextOrderNumber.mockResolvedValueOnce('MRC-000010');
    insertOrder.mockImplementation((input: Record<string, unknown>) =>
      Promise.resolve({ ...input, id: 'order-1' }),
    );
    summarizeOrders.mockResolvedValueOnce([
      { id: 'o1', orderNumber: 'MRC-000010', status: 'pending_payment' },
    ]);

    await checkout(ACTOR, { addressId: ADDRESS_ID });

    const doc = insertOrder.mock.calls[0][0] as {
      items: {
        imageUrl?: string;
        optionValues: { name: string; value: string }[];
      }[];
      totals: {
        subtotal: { shop: { amount: number } };
        discountTotal: { shop: { amount: number } };
        shipping: { shop: { amount: number } };
        tax: { shop: { amount: number } };
        grandTotal: { shop: { amount: number }; presentment: { amount: number } };
      };
    };
    // subtotal 5000, no discount/tax + standard shipping 500 = 5500 (shop side).
    expect(doc.totals.subtotal.shop.amount).toBe(5000);
    expect(doc.totals.discountTotal.shop.amount).toBe(0);
    expect(doc.totals.shipping.shop.amount).toBe(500);
    expect(doc.totals.tax.shop.amount).toBe(0);
    expect(doc.totals.grandTotal.shop.amount).toBe(5500);
    // FAIR shop == FAIR presentment, so the presentment grand total matches.
    expect(doc.totals.grandTotal.presentment.amount).toBe(5500);
    // The immutable line snapshot still carries the thumbnail and the option
    // values, which now travel with the resolved line from the two child reads
    // rather than off the listing/variant documents.
    expect(doc.items[0].imageUrl).toBe('resolved:img-1');
    expect(doc.items[0].optionValues).toEqual([{ name: 'Size', value: 'M' }]);
  });
});

describe('checkout.service.checkout — unpriced variant', () => {
  it('refuses the checkout with CONFLICT rather than snapshotting a free line', async () => {
    const L1 = uuidv7();
    const V1 = uuidv7();

    getCart.mockResolvedValueOnce({
      id: 'cart-1',
      currency: 'FAIR',
      items: [cartItem({ listingId: L1, variantId: V1 })],
      subtotal: { amount: 1000, currency: 'FAIR' },
    });
    findAddress.mockResolvedValueOnce(addressRow);
    findListingsByIds.mockResolvedValueOnce([
      listingRow(L1, { ownerType: 'store', storeId: 'store-A' }),
    ]);
    // Both price columns NULL together — the shape the paired CHECK allows.
    findVariantsByIds.mockResolvedValueOnce([variantRow(V1, L1, null)]);

    await expect(checkout(ACTOR, { addressId: ADDRESS_ID })).rejects.toSatisfy(
      (err: unknown) => isMercariaError(err) && err.code === ErrorCodes.CONFLICT,
    );

    // Nothing is priced, ordered or taken out of the cart: a zero snapshotted
    // onto an order is a price the buyer would be held to.
    expect(calculateTotals).not.toHaveBeenCalled();
    expect(insertOrder).not.toHaveBeenCalled();
    expect(clearCart).not.toHaveBeenCalled();
    expect(removeCartLines).not.toHaveBeenCalled();
  });
});

describe('checkout.service.checkout — discounts', () => {
  /** Set up a single-store-group checkout whose pricing applies a code discount. */
  function arrangeDiscountedCheckout(): { L1: string; V1: string } {
    const L1 = uuidv7();
    const V1 = uuidv7();

    getCart.mockResolvedValueOnce({
      id: 'cart-1',
      currency: 'FAIR',
      items: [cartItem({ listingId: L1, variantId: V1, amount: 1000, quantity: 1 })],
      subtotal: { amount: 1000, currency: 'FAIR' },
      pendingDiscountCodes: ['WELCOME15'],
    });
    findAddress.mockResolvedValueOnce(addressRow);
    findListingsByIds.mockResolvedValueOnce([
      listingRow(L1, { ownerType: 'store', storeId: 'store-A' }),
    ]);
    findVariantsByIds.mockResolvedValueOnce([variantRow(V1, L1)]);
    nextOrderNumber.mockResolvedValue('MRC-000020');
    insertOrder.mockImplementation((input: Record<string, unknown>) =>
      Promise.resolve({ ...input, id: 'order-1' }),
    );
    summarizeOrders.mockResolvedValue([
      { id: 'o1', orderNumber: 'MRC-000020', status: 'pending_payment' },
    ]);

    // Pricing returns a 15% order discount on the 1000 line (shop == presentment).
    calculateTotals.mockReset().mockResolvedValue({
      subtotal: fairDual(1000),
      discountTotal: fairDual(150),
      tax: fairDual(0),
      shipping: fairDual(0),
      grandTotal: fairDual(850),
      appliedDiscounts: [
        {
          discountId: 'd1',
          code: 'WELCOME15',
          title: 'Welcome 15% off',
          valueType: 'percentage',
          amount: { amount: 150, currency: 'FAIR' },
          target: 'order',
        },
      ],
      taxLines: [],
      perLineDiscount: [fairDual(150)],
    } satisfies PricingResult);

    return { L1, V1 };
  }

  it('persists the discount on the order and increments usage exactly once', async () => {
    arrangeDiscountedCheckout();

    await checkout(ACTOR, { addressId: ADDRESS_ID });

    const doc = insertOrder.mock.calls[0][0] as {
      totals: {
        discountTotal: { shop: { amount: number } };
        grandTotal: { shop: { amount: number } };
      };
      appliedDiscounts: { code: string }[];
      items: { discountTotal?: { shop: { amount: number } } }[];
    };
    expect(doc.totals.discountTotal.shop.amount).toBe(150);
    // grandTotal = pricing.grandTotal (850) + standard shipping (500).
    expect(doc.totals.grandTotal.shop.amount).toBe(1350);
    expect(doc.appliedDiscounts).toHaveLength(1);
    expect(doc.appliedDiscounts[0].code).toBe('WELCOME15');
    expect(doc.items[0].discountTotal?.shop.amount).toBe(150);

    // Usage counted EXACTLY once for the redeemed code. The ceiling guard lives
    // in the repository (which serializes on the parent discount before
    // counting); what checkout owns is calling it once per applied code.
    expect(redeemDiscountCode).toHaveBeenCalledTimes(1);
    expect(redeemDiscountCode).toHaveBeenCalledWith('WELCOME15');
  });

  it('does NOT increment usage on an idempotent Redis replay', async () => {
    const storedGroupId = 'group-prior-2';
    const redis = {
      set: vi.fn().mockResolvedValue(null), // claim lost → already exists
      get: vi.fn().mockResolvedValue(storedGroupId),
    };
    getRedisClient.mockReturnValue(redis);

    findOrdersByCheckoutGroup.mockResolvedValueOnce([{ id: 'o1', checkoutGroupId: storedGroupId }]);
    summarizeOrders.mockResolvedValueOnce([
      { id: 'o1', orderNumber: 'MRC-000020', status: 'paid' },
    ]);

    await checkout(ACTOR, { addressId: ADDRESS_ID, discountCodes: ['WELCOME15'] }, 'idem-key-2');

    // Replay returns the prior orders — no pricing, no creation, no usage increment.
    expect(insertOrder).not.toHaveBeenCalled();
    expect(redeemDiscountCode).not.toHaveBeenCalled();
  });
});

describe('checkout.service.checkout — per-seller (sellerKeys) subset', () => {
  const L1 = uuidv7();
  const L2 = uuidv7();
  const V1 = uuidv7();
  const V2 = uuidv7();

  /** A two-store cart (store-A line V1, store-B line V2) ready to check out. */
  function arrangeTwoStoreCart(): void {
    getCart.mockResolvedValueOnce({
      id: 'cart-1',
      currency: 'FAIR',
      items: [
        cartItem({ listingId: L1, variantId: V1 }),
        cartItem({ listingId: L2, variantId: V2 }),
      ],
      subtotal: { amount: 2000, currency: 'FAIR' },
    });
    findAddress.mockResolvedValueOnce(addressRow);
    findListingsByIds.mockResolvedValueOnce([
      listingRow(L1, { ownerType: 'store', storeId: 'store-A' }),
      listingRow(L2, { ownerType: 'store', storeId: 'store-B' }),
    ]);
    findVariantsByIds.mockResolvedValueOnce([variantRow(V1, L1), variantRow(V2, L2)]);
    nextOrderNumber.mockResolvedValue('MRC-000030');
    insertOrder.mockImplementation((input: Record<string, unknown>) =>
      Promise.resolve({ ...input, id: `order-${String(input.orderNumber)}` }),
    );
    summarizeOrders.mockResolvedValue([
      { id: 'o1', orderNumber: 'MRC-000030', status: 'pending_payment' },
    ]);
  }

  it('places only the requested seller group and removes just its lines (rest stays in cart)', async () => {
    arrangeTwoStoreCart();

    const result = await checkout(ACTOR, { addressId: ADDRESS_ID, sellerKeys: ['store:store-A'] });

    // Only store-A's single line is reserved + ordered.
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(reserve).toHaveBeenCalledWith(V1, 1, undefined);
    expect(insertOrder).toHaveBeenCalledTimes(1);
    expect((insertOrder.mock.calls[0][0] as { storeId: string }).storeId).toBe('store-A');
    expect(result.orders).toHaveLength(1);

    // Partial checkout: remove only the placed line, keep the rest — never clearCart.
    expect(removeCartLines).toHaveBeenCalledWith(OWNER, [V1]);
    expect(clearCart).not.toHaveBeenCalled();
  });

  it('rejects when no cart group matches sellerKeys, without touching stock or cart', async () => {
    arrangeTwoStoreCart();

    await expect(
      checkout(ACTOR, { addressId: ADDRESS_ID, sellerKeys: ['store:store-ZZZ'] }),
    ).rejects.toSatisfy((err: unknown) => isMercariaError(err) && err.code === ErrorCodes.CONFLICT);

    expect(reserve).not.toHaveBeenCalled();
    expect(insertOrder).not.toHaveBeenCalled();
    expect(removeCartLines).not.toHaveBeenCalled();
    expect(clearCart).not.toHaveBeenCalled();
  });
});
