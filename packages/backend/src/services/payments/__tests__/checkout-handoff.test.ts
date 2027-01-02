/**
 * What the rail is told, and what the buyer's client is handed (#107, ADR 0006
 * G7/G10/G14).
 *
 * Two properties, and the reason they are asserted here rather than only in
 * the realdb suite is that each is a decision made in ONE pure-ish function
 * whose inputs a mocked provider can drive exhaustively:
 *
 *  - the payment's metadata carries exactly ADR 0006 G7's keys, gains
 *    `guestCheckoutId` on a guest-origin group and nothing else on an Oxy one;
 *  - the handoff's payment SURFACES come from the server and take no buyer as
 *    an input, and the handoff carries no key of any kind.
 *
 * The realdb sibling proves the guest id is the REAL row's, which needs a real
 * `guest_checkouts` insert. This file proves what is composed from it.
 */

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { uuidv7 } from '@oxy.so/db';
import { PAYMENT_METADATA_KEYS } from '@mercaria/shared-types';
import type { OrderRecord } from '../../../db/orders/orderRepository.js';

const GROUP = uuidv7();
const PAYMENT_ID = uuidv7();
const GUEST_CHECKOUT_ID = uuidv7();
const ORDER_A = uuidv7();
const ORDER_B = uuidv7();

/** What `findGuestCheckoutIdForGroup` answers for this case. */
const guestCheckoutId = vi.fn<() => Promise<string | undefined>>();
const openCheckoutSession = vi.fn();

vi.mock('../guest-correlation.js', () => ({
  findGuestCheckoutIdForGroup: () => guestCheckoutId(),
}));
vi.mock('../payment.service.js', () => ({
  ensurePayment: () =>
    Promise.resolve({
      id: PAYMENT_ID,
      checkoutGroupId: GROUP,
      providerObjectId: null,
      providerCheckoutSessionId: null,
      createdAt: new Date(),
    }),
}));
// ONE checkout session per cart (ADR 0021): the adapter's session opener.
vi.mock('../registry.js', () => ({
  resolvePaymentProvider: () => ({
    id: 'peable',
    createPayment: () => Promise.reject(new Error('a checkout opens a session, not an intent')),
    openCheckoutSession: (...args: unknown[]) => openCheckoutSession(...args),
    readCheckoutSession: () => Promise.reject(new Error('nothing to resume')),
    expireCheckoutSession: () => Promise.resolve(),
  }),
}));
vi.mock('../provider-account.service.js', () => ({
  parseSellerKey: (key: string) => {
    const [ownerType, ownerId] = key.split(':');
    return { ownerType, ownerId };
  },
  findSellerAccount: (owner: { ownerId: string }) =>
    Promise.resolve({ providerAccountId: `ca_${owner.ownerId}` }),
}));
vi.mock('../../../db/payments/paymentRepository.js', () => ({
  attachPaymentCheckoutSession: () => Promise.resolve(undefined),
  findNativePaymentByCheckoutGroupId: () => Promise.resolve(undefined),
  findNativePaymentsByCheckoutGroupId: () => Promise.resolve([]),
}));
/** The fee snapshots `listOrderFeeSnapshots` answers for this case (none by default). */
const feeSnapshots = vi.fn<() => Promise<Map<string, unknown>>>();
vi.mock('../../../db/fees/orderFeeSnapshotRepository.js', () => ({
  listOrderFeeSnapshots: () => feeSnapshots(),
}));
vi.mock('../../../db/postgres.js', () => ({ getDb: () => ({}) }));
// An ordinary checkout has no supervised purchase operation to guard.
vi.mock('../../supervised-shopping/purchase.service.js', () => ({
  permitSupervisedPayment: async () => true,
}));

let service: typeof import('../checkout-payment.service.js');

/**
 * Two seller orders in one group, the multi-seller shape of ADR 0001 D4 — paid
 * as one direct charge PER SELLER since ADR 0022 (Peable opens a card session
 * for exactly one seller).
 */
function orders(): OrderRecord[] {
  return [order(ORDER_A, 4_000), order(ORDER_B, 1_000)];
}

/**
 * One seller order whose charge is `amount`, with ONE item line priced at the whole
 * amount unless told otherwise (no delivery, no tax, no discount).
 */
function order(
  id: string,
  amount: number,
  extra: {
    items?: { lineTotal: number; discount?: number | null }[];
    seller?: string;
  } = {},
): OrderRecord {
  const items = extra.items ?? [{ lineTotal: amount, discount: null }];
  return {
    id,
    orderNumber: `MRC-${id.slice(0, 4)}`,
    sellerType: 'store',
    storeId: extra.seller ?? `store-${id}`,
    totalsGrandTotalPresentmentAmount: amount,
    totalsGrandTotalPresentmentCurrency: 'EUR',
    items: items.map((item) => ({
      lineTotalPresentmentAmount: item.lineTotal,
      discountTotalPresentmentAmount: item.discount ?? null,
    })),
  } as unknown as OrderRecord;
}

/** The metadata the one `createPayment` call carried. */
function capturedMetadata(): Record<string, string> {
  const [call] = openCheckoutSession.mock.calls;
  // biome-ignore lint/correctness/noUnsafeOptionalChaining: in a test, an absent call throwing here is the failure we want
  return (call?.[0] as { metadata: Record<string, string> }).metadata;
}

beforeAll(async () => {
  process.env.PEABLE_ENABLED = 'true';
  process.env.PEABLE_BASE_URL = 'https://api.peable.test';
  process.env.PEABLE_WEBHOOK_SECRET = 'pwhsec_handoff_not_a_real_one';
  // Explicit, not inherited: a sibling file narrowing this would silently
  // change what this file's surface assertions mean.
  delete process.env.CHECKOUT_PAYMENT_SURFACE_METHODS;

  service = await import('../checkout-payment.service.js');
});

beforeEach(() => {
  openCheckoutSession.mockReset();
  openCheckoutSession.mockResolvedValue({
    sessionId: 'cs_handoff',
    clientSecret: 'cs_handoff_secret',
    status: 'open',
    payment: null,
  });
  guestCheckoutId.mockReset();
  feeSnapshots.mockReset();
  feeSnapshots.mockResolvedValue(new Map());
});

describe('the payment metadata (ADR 0006 G7)', () => {
  it('carries the guest correlation on a guest-origin group', async () => {
    guestCheckoutId.mockResolvedValue(GUEST_CHECKOUT_ID);

    await service.openCheckoutPayment({ rail: 'card', checkoutGroupId: GROUP, orders: orders() });

    expect(capturedMetadata()).toEqual({
      paymentId: PAYMENT_ID,
      checkoutGroupId: GROUP,
      guestCheckoutId: GUEST_CHECKOUT_ID,
      // The FIRST seller's payment names only its own order (ADR 0022).
      orderCount: '1',
      orderIds: ORDER_A,
    });
  });

  it('omits the guest key entirely on an Oxy-origin group', async () => {
    guestCheckoutId.mockResolvedValue(undefined);

    await service.openCheckoutPayment({
      rail: 'card',
      checkoutGroupId: GROUP,
      buyerOxyUserId: 'buyer-handoff',
      orders: orders(),
    });

    expect(openCheckoutSession).toHaveBeenCalledWith(
      expect.objectContaining({ contactCollection: 'merchant_account' }),
    );
    const metadata = capturedMetadata();
    expect(metadata).not.toHaveProperty('guestCheckoutId');
    // And the buyer is NOT substituted for it. The metadata has no buyer field
    // for either actor kind, which is what makes "provider grouping never feeds
    // Mercaria identity" true of the write side as well as the read side.
    expect(Object.values(metadata)).not.toContain('buyer-handoff');
  });

  it('never carries a key outside ADR 0006 G7 s allow-list', async () => {
    guestCheckoutId.mockResolvedValue(GUEST_CHECKOUT_ID);
    await service.openCheckoutPayment({ rail: 'card', checkoutGroupId: GROUP, orders: orders() });

    for (const key of Object.keys(capturedMetadata())) {
      expect(PAYMENT_METADATA_KEYS as readonly string[], key).toContain(key);
    }
  });

  it('refuses a record carrying a forbidden key, by allow-list AND by substring', () => {
    // The gate the composition above runs through, driven directly. Both
    // detectors are exercised: `stripeCustomerId` is simply not on the
    // allow-list, and `sessionToken` would also trip the substring scan — which
    // is the one a future author extending the allow-list would still meet.
    expect(() =>
      service.assertPaymentMetadataKeys({ paymentId: 'p', stripeCustomerId: 'cus_x' }),
    ).toThrow(/stripeCustomerId/);
    expect(() => service.assertPaymentMetadataKeys({ sessionToken: 'mgs_x' })).toThrow(
      /sessionToken/,
    );
    expect(() => service.assertPaymentMetadataKeys({ buyerEmail: 'a@b.c' })).toThrow(/buyerEmail/);
    expect(() => service.assertPaymentMetadataKeys({ guestSessionId: 'gs' })).toThrow(
      /guestSessionId/,
    );
    // …and the legitimate record passes, so the gate is not vacuously strict.
    expect(() =>
      service.assertPaymentMetadataKeys({
        paymentId: 'p',
        checkoutGroupId: 'g',
        guestCheckoutId: 'gc',
        orderCount: '1',
        orderIds: 'o',
      }),
    ).not.toThrow();
  });
});

describe('the handoff (ADR 0006 G14)', () => {
  it('names the server-authoritative surfaces and carries no key', async () => {
    guestCheckoutId.mockResolvedValue(GUEST_CHECKOUT_ID);

    const handoffs = await service.openCheckoutPayment({
      rail: 'card',
      checkoutGroupId: GROUP,
      orders: orders(),
    });
    // One direct-charge handoff per seller (ADR 0022), in the cart's order.
    expect(handoffs).toHaveLength(2);
    const handoff = handoffs?.[0];

    expect(openCheckoutSession).toHaveBeenCalledWith(
      expect.objectContaining({ contactCollection: 'email' }),
    );
    expect(openCheckoutSession.mock.calls[0]?.[0]).not.toHaveProperty('customerEmail');
    expect(handoff?.methods).toEqual(['card', 'apple_pay', 'google_pay', 'link']);
    expect(handoff?.provider).toBe('peable_direct');
    expect(handoff?.amount.amount).toBe(4_000);
    expect(handoffs?.[1]?.amount.amount).toBe(1_000);
    // The cart's checkout session and the payer's secret over it are the ONLY
    // client material: no publishable key, no Mercaria credential, no return url
    // (ADR 0009 D20, ADR 0021).
    expect(handoff?.checkoutSessionId).toBe('cs_handoff');
    expect(handoff?.clientSecret).toBe('cs_handoff_secret');
    expect(Object.keys(handoff ?? {}).sort()).toEqual(
      ['amount', 'checkoutSessionId', 'clientSecret', 'methods', 'paymentId', 'provider'].sort(),
    );
    // ONE session per seller, each with one line naming that seller and summing
    // to that seller's payment (Peable ADR 0015 §2: a card session never names
    // two sellers).
    const [first, second] = openCheckoutSession.mock.calls;
    expect(((first?.[0] ?? { lines: [] }) as { lines: unknown[] }).lines).toEqual([
      {
        orderId: ORDER_A,
        name: expect.any(String),
        amountMinor: 4_000,
        providerAccountId: `ca_store-${ORDER_A}`,
      },
    ]);
    expect(((second?.[0] ?? { lines: [] }) as { lines: unknown[] }).lines).toEqual([
      {
        orderId: ORDER_B,
        name: expect.any(String),
        amountMinor: 1_000,
        providerAccountId: `ca_store-${ORDER_B}`,
      },
    ]);
  });

  it('gives a guest and an Oxy buyer the SAME surfaces (ADR 0006 B11)', async () => {
    guestCheckoutId.mockResolvedValue(GUEST_CHECKOUT_ID);
    const guest = await service.openCheckoutPayment({
      rail: 'card',
      checkoutGroupId: GROUP,
      orders: orders(),
    });

    guestCheckoutId.mockResolvedValue(undefined);
    const oxy = await service.openCheckoutPayment({
      rail: 'card',
      checkoutGroupId: GROUP,
      buyerOxyUserId: 'buyer-handoff',
      orders: orders(),
    });

    expect(guest?.[0]?.methods).toEqual(oxy?.[0]?.methods);
    // The stronger form of the same claim: the function that answers it takes
    // no arguments at all, so buyer origin is not merely unused — it is
    // unrepresentable as an input.
    expect(service.checkoutPaymentSurfaces.length).toBe(0);
  });
});

describe('the application fee on a direct charge (ADR 0022 D5)', () => {
  const feeOfCall = (index: number): unknown => {
    const request = (openCheckoutSession.mock.calls[index]?.[0] ?? {}) as {
      applicationFeeMinor?: number;
    };
    return request.applicationFeeMinor;
  };
  const open = (list: OrderRecord[]) =>
    service.openCheckoutPayment({ rail: 'card', checkoutGroupId: GROUP, orders: list });

  it('is 2% of the seller’s item subtotal, whatever a schedule snapshot says', async () => {
    guestCheckoutId.mockResolvedValue(undefined);
    // Even an order carrying a fee snapshot (v1's 5% + $0.30 until v2 is active)
    // must never be what is stated.
    feeSnapshots.mockResolvedValue(
      new Map([[ORDER_A, { result: 'calculated', feeAmount: 530, feeCurrency: 'EUR' }]]),
    );

    await open(orders());

    expect(openCheckoutSession).toHaveBeenCalledTimes(2);
    expect(feeOfCall(0)).toBe(80); // 2% of 4_000
    expect(feeOfCall(1)).toBe(20); // 2% of 1_000
  });

  it('leaves delivery and tax out of the base', async () => {
    guestCheckoutId.mockResolvedValue(undefined);
    // Items $100.00; delivery $12.00 and tax $8.00 make the charge 12_000.
    await open([order(ORDER_A, 12_000, { items: [{ lineTotal: 10_000 }] })]);

    expect(feeOfCall(0)).toBe(200); // 2% of the item, not 2% of 12_000 (= 240)
  });

  it('takes the item discount off the base', async () => {
    guestCheckoutId.mockResolvedValue(undefined);
    await open([order(ORDER_A, 8_000, { items: [{ lineTotal: 10_000, discount: 2_500 }] })]);

    expect(feeOfCall(0)).toBe(150); // 2% of 7_500
  });

  it('rounds half-up once over the seller’s lines, across its orders', async () => {
    guestCheckoutId.mockResolvedValue(undefined);
    // Two orders of ONE seller are one payment and one fee: 2% of (1_225 + 1_300).
    await open([
      order(ORDER_A, 1_225, { seller: 'store-same' }),
      order(ORDER_B, 1_300, { seller: 'store-same' }),
    ]);

    expect(openCheckoutSession).toHaveBeenCalledTimes(1);
    expect(feeOfCall(0)).toBe(51);
  });

  it('never exceeds the charge', async () => {
    guestCheckoutId.mockResolvedValue(undefined);
    // A line priced above what the order totals (a coupon the item rows do not carry):
    // the fee is capped at what is charged.
    await open([order(ORDER_A, 10, { items: [{ lineTotal: 1_000_000 }] })]);

    expect(feeOfCall(0)).toBe(10);
  });

  it('states ZERO for a charge with no item subtotal, never Peable’s default on its delivery', async () => {
    guestCheckoutId.mockResolvedValue(undefined);
    // A free item, $5.00 delivery: a default 2% of the whole charge would be 10.
    await open([order(ORDER_A, 500, { items: [{ lineTotal: 0 }] })]);

    expect(feeOfCall(0)).toBe(0);
    expect(openCheckoutSession.mock.calls[0]?.[0]).toHaveProperty('applicationFeeMinor', 0);
  });
});
