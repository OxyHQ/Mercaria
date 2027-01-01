/**
 * Seller legal type, trader verification and illegal-product notices against a
 * real server (DSA Art. 30-32): the declaration log is append-only at the database,
 * a trader is only `verified` on a reliable result, the publish gate and the
 * checkout lever read the same profile, the six-month buyer window has the right
 * edges, and a public notice expires.
 *
 * Every seller, store, listing and order is minted by this file under its own RUN
 * id, and every assertion is scoped to ids this file owns.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { uuidv7 } from '@oxy.so/db';
import type { OrderStatus, TraderProfileInput } from '@mercaria/shared-types';
import { closePostgres, connectPostgres, type Database } from '../../../db/postgres.js';
import { listings, productVariants } from '../../../db/schema/catalog.js';
import { orderItems, orders } from '../../../db/schema/orders.js';
import { stores } from '../../../db/schema/stores.js';
import { sellerProfiles } from '../../../db/schema/buyers.js';
import {
  illegalProductNotices,
  sellerTypeDeclarations,
  traderVerificationEvents,
} from '../../../db/schema/sellerCompliance.js';
import {
  findTraderProfile,
  insertIllegalProductNotice,
  markRepromptRequired,
} from '../../../db/sellerCompliance/sellerComplianceRepository.js';
import {
  declareSellerType,
  getDeclarationHistory,
  getSellerComplianceStatus,
} from '../declaration.service.js';
import {
  endTraderRelationship,
  recordTraderVerification,
  reinstateTrader,
  requestTraderCorrection,
  saveTraderProfile,
  submitTraderProfile,
  suspendLapsedCorrections,
  suspendTrader,
} from '../trader-profile.service.js';
import { evaluatePublishGate, findSuspendedSellerKeys } from '../trader-gate.js';
import {
  evaluateReprompt,
  PRIVATE_SELLER_SALES_REPROMPT_THRESHOLD,
  suggestsTrading,
} from '../reprompt.service.js';
import {
  findBuyersForIllegalListing,
  listPublicIllegalProductNotices,
  publishIllegalProductNotice,
} from '../illegal-product-notice.service.js';
import { loadPublicSellerFacts } from '../public-identity.js';

let db: Database;
const RUN = uuidv7().slice(-12);
const DAY = 86_400_000;
const NOW = new Date();
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);
const seller = (label: string) => `realdb-compliance-${RUN}-${label}`;

beforeAll(async () => {
  db = await connectPostgres();
}, 120_000);

afterAll(async () => {
  await closePostgres();
});

/** Drizzle wraps a server error as "Failed query"; the trigger's own message is on `cause`. */
async function expectRefusedByDatabase(run: PromiseLike<unknown>, message: RegExp): Promise<void> {
  const error = await Promise.resolve(run).then(
    () => undefined,
    (caught: unknown) => caught,
  );
  expect(error, 'the statement must be refused').toBeInstanceOf(Error);
  const cause = (error as Error & { cause?: unknown }).cause;
  expect(`${(error as Error).message} ${cause instanceof Error ? cause.message : ''}`).toMatch(
    message,
  );
}

const PROFILE: TraderProfileInput = {
  legalName: 'Taller Mercaria S.L.',
  tradeName: 'Taller',
  address: { line1: 'Carrer de Prova 1', city: 'Barcelona', postalCode: '08001', country: 'ES' },
  phone: '+34 600 000 000',
  email: 'taller@example.test',
  idDocumentRef: 'oxy-file-fixture',
  register: { none: false, name: 'Registro Mercantil de Barcelona', number: 'B12345678' },
  productComplianceCertified: true,
};

describe('the declaration log', () => {
  it('appends a row per declaration and mirrors the newest on the seller profile', async () => {
    const who = seller('decl');
    const first = await declareSellerType(
      who,
      { sellerType: 'private', termsVersion: '0.1' },
      'first_listing',
    );
    expect(first.sellerType).toBe('private');
    const second = await declareSellerType(
      who,
      { sellerType: 'trader', termsVersion: '0.1' },
      'settings',
    );
    expect(second.sellerType).toBe('trader');

    const history = await getDeclarationHistory(who);
    expect(history.map((row) => row.sellerType)).toEqual(['trader', 'private']);
    expect(history[0]?.previousType).toBe('private');
    expect(history[1]?.previousType).toBeUndefined();
    expect(history[1]?.source).toBe('first_listing');
  });

  it('refuses to edit or delete a declaration, at the database', async () => {
    const who = seller('immutable');
    await declareSellerType(who, { sellerType: 'private', termsVersion: '0.1' }, 'first_listing');
    await expectRefusedByDatabase(
      db
        .update(sellerTypeDeclarations)
        .set({ sellerType: 'trader' })
        .where(eq(sellerTypeDeclarations.oxyUserId, who)),
      /append-only/,
    );
    await expectRefusedByDatabase(
      db.delete(sellerTypeDeclarations).where(eq(sellerTypeDeclarations.oxyUserId, who)),
      /append-only/,
    );
  });

  it('a fresh declaration answers a re-prompt', async () => {
    const who = seller('reprompt-cleared');
    await declareSellerType(who, { sellerType: 'private', termsVersion: '0.1' }, 'first_listing');
    await markRepromptRequired(who, NOW);
    expect((await getSellerComplianceStatus(who)).repromptRequired).toBe(true);
    await declareSellerType(who, { sellerType: 'private', termsVersion: '0.1' }, 'reprompt');
    expect((await getSellerComplianceStatus(who)).repromptRequired).toBe(false);
  });
});

describe('trader verification', () => {
  it('will not submit an incomplete profile, and only a reliable result verifies', async () => {
    const who = seller('verify');
    await saveTraderProfile('user', who, { ...PROFILE, productComplianceCertified: false }, who);
    await expect(submitTraderProfile('user', who, who)).rejects.toThrow(/incomplete/);

    await saveTraderProfile('user', who, PROFILE, who);
    const submitted = await submitTraderProfile('user', who, who);
    expect(submitted.status).toBe('pending');

    const profile = await findTraderProfile('user', who);
    if (!profile) throw new Error('profile missing');

    const unreliable = await recordTraderVerification(profile.id, 'op-1', {
      method: 'official_database',
      result: 'unreliable',
      detail: 'Register number not found',
    });
    expect(unreliable.status).toBe('correction_requested');
    expect(unreliable.correctionDueAt).toBeDefined();
    expect(unreliable.verification?.result).toBe('unreliable');

    const back = await submitTraderProfile('user', who, who);
    expect(back.status).toBe('pending');

    const verified = await recordTraderVerification(profile.id, 'op-1', {
      method: 'official_database',
      result: 'reliable',
    });
    expect(verified.status).toBe('verified');
    expect(verified.verification?.method).toBe('official_database');

    const events = await db
      .select()
      .from(traderVerificationEvents)
      .where(eq(traderVerificationEvents.traderProfileId, profile.id));
    expect(events.map((event) => event.kind).sort()).toEqual(
      ['corrected', 'correction_requested', 'submitted', 'verified'].sort(),
    );
  });

  it('sends a verified trader back to pending when identity information changes', async () => {
    const who = seller('edit-after');
    await saveTraderProfile('user', who, PROFILE, who);
    await submitTraderProfile('user', who, who);
    const profile = await findTraderProfile('user', who);
    if (!profile) throw new Error('profile missing');
    await recordTraderVerification(profile.id, 'op-1', { method: 'eid', result: 'reliable' });

    const unchanged = await saveTraderProfile('user', who, PROFILE, who);
    expect(unchanged.status).toBe('verified');
    const changed = await saveTraderProfile(
      'user',
      who,
      { ...PROFILE, phone: '+34 611 111 111' },
      who,
    );
    expect(changed.status).toBe('pending');
    expect(changed.verification).toBeUndefined();
  });

  it('suspends, refuses to verify while suspended, and reinstates to pending', async () => {
    const who = seller('suspend');
    await saveTraderProfile('user', who, PROFILE, who);
    await submitTraderProfile('user', who, who);
    const profile = await findTraderProfile('user', who);
    if (!profile) throw new Error('profile missing');

    const suspended = await suspendTrader(
      profile.id,
      { kind: 'operator', oxyUserId: 'op-2' },
      'Unreliable',
    );
    expect(suspended.status).toBe('suspended');
    await expect(
      recordTraderVerification(profile.id, 'op-2', { method: 'manual_review', result: 'reliable' }),
    ).rejects.toThrow(/Reinstate/);
    await expect(submitTraderProfile('user', who, who)).rejects.toThrow(/suspended/);

    const reinstated = await reinstateTrader(profile.id, 'op-2', 'Documents received');
    expect(reinstated.status).toBe('pending');
  });

  it('suspends a lapsed correction window and leaves a live one alone', async () => {
    const lapsed = seller('lapsed');
    const live = seller('live');
    for (const who of [lapsed, live]) {
      await saveTraderProfile('user', who, PROFILE, who);
      await submitTraderProfile('user', who, who);
    }
    const lapsedProfile = await findTraderProfile('user', lapsed);
    const liveProfile = await findTraderProfile('user', live);
    if (!lapsedProfile || !liveProfile) throw new Error('profile missing');
    await requestTraderCorrection(lapsedProfile.id, 'op-3', 'Address unclear');
    await requestTraderCorrection(liveProfile.id, 'op-3', 'Address unclear');

    // Pretend the window for one of them is over: the clock is the only input.
    const later = new Date(NOW.getTime() + 15 * DAY);
    const result = await suspendLapsedCorrections(
      later,
      [lapsedProfile].map((row) => ({ ...row, correctionDueAt: new Date(NOW.getTime() + DAY) })),
    );
    expect(result).toBe(1);
    expect((await findTraderProfile('user', lapsed))?.status).toBe('suspended');
    expect((await findTraderProfile('user', live))?.status).toBe('correction_requested');
  });

  it('starts the six-month retention clock when the relationship ends', async () => {
    const who = seller('retention');
    await saveTraderProfile('user', who, PROFILE, who);
    const at = new Date(Date.UTC(2024, 0, 31, 12));
    await endTraderRelationship('user', who, at);
    const row = await findTraderProfile('user', who);
    expect(row?.relationshipEndedAt?.toISOString()).toBe(at.toISOString());
    expect(row?.retainUntil?.getUTCFullYear()).toBe(2024);
    expect(row?.retainUntil?.getUTCMonth()).toBe(6);
    // Idempotent: a second call does not move the clock.
    await endTraderRelationship('user', who, new Date(Date.UTC(2025, 0, 1)));
    expect((await findTraderProfile('user', who))?.relationshipEndedAt?.toISOString()).toBe(
      at.toISOString(),
    );
  });
});

describe('the publish gate and the checkout lever', () => {
  it('asks for a declaration first, lets a private seller through, and holds a trader to verification', async () => {
    const undeclared = seller('gate-none');
    expect(await evaluatePublishGate(undeclared)).toEqual({
      allowed: false,
      reason: 'seller_type_declaration_required',
    });

    const priv = seller('gate-private');
    await declareSellerType(priv, { sellerType: 'private', termsVersion: '0.1' }, 'first_listing');
    expect((await evaluatePublishGate(priv)).allowed).toBe(true);

    const trader = seller('gate-trader');
    await declareSellerType(trader, { sellerType: 'trader', termsVersion: '0.1' }, 'first_listing');
    expect((await evaluatePublishGate(trader)).reason).toBe('trader_verification_required');
    await saveTraderProfile('user', trader, PROFILE, trader);
    await submitTraderProfile('user', trader, trader);
    expect((await evaluatePublishGate(trader)).reason).toBe('trader_verification_required');

    const profile = await findTraderProfile('user', trader);
    if (!profile) throw new Error('profile missing');
    await recordTraderVerification(profile.id, 'op-4', { method: 'eid', result: 'reliable' });
    expect((await evaluatePublishGate(trader)).allowed).toBe(true);

    await suspendTrader(profile.id, { kind: 'operator', oxyUserId: 'op-4' }, 'Counterfeit goods');
    expect((await evaluatePublishGate(trader)).reason).toBe('trader_suspended');
    expect(await findSuspendedSellerKeys([`user:${trader}`, `user:${priv}`])).toEqual([
      `user:${trader}`,
    ]);
  });

  it('asks a flagged private seller to declare again', async () => {
    const who = seller('gate-reprompt');
    await declareSellerType(who, { sellerType: 'private', termsVersion: '0.1' }, 'first_listing');
    await markRepromptRequired(who, NOW);
    expect((await evaluatePublishGate(who)).reason).toBe('seller_type_reprompt_required');
  });

  it('stamps a re-prompt only for a declared private seller past the threshold', async () => {
    expect(suggestsTrading(PRIVATE_SELLER_SALES_REPROMPT_THRESHOLD - 1)).toBe(false);
    expect(suggestsTrading(PRIVATE_SELLER_SALES_REPROMPT_THRESHOLD)).toBe(true);

    const few = seller('rp-few');
    await declareSellerType(few, { sellerType: 'private', termsVersion: '0.1' }, 'first_listing');
    expect(await evaluateReprompt(few)).toEqual({ repromptRequired: false });

    const trader = seller('rp-trader');
    await declareSellerType(trader, { sellerType: 'trader', termsVersion: '0.1' }, 'first_listing');
    expect(await evaluateReprompt(trader)).toEqual({ repromptRequired: false });
  });
});

describe('illegal-product notices (Art. 32)', () => {
  async function mintStoreListing() {
    const [store] = await db
      .insert(stores)
      .values({
        oxyAccountId: 'oxy-account-fixture',
        handle: `compliance-${RUN}-${uuidv7().slice(-5)}`,
        name: 'Compliance store',
        description: '',
        brandColor: '#101010',
      })
      .returning({ id: stores.id });
    const [listing] = await db
      .insert(listings)
      .values({
        ownerType: 'store',
        storeId: store!.id,
        title: 'Recalled kettle',
        description: '',
        condition: 'new',
        conditionAssertion: 'seller_declared',
        status: 'active',
      })
      .returning({ id: listings.id });
    const [variant] = await db
      .insert(productVariants)
      .values({ listingId: listing!.id, title: 'Default', sku: `SKU-${RUN}-${uuidv7().slice(-4)}` })
      .returning({ id: productVariants.id });
    return { storeId: store!.id, listingId: listing!.id, variantId: variant!.id };
  }

  async function sell(
    ctx: { storeId: string; listingId: string; variantId: string },
    status: OrderStatus,
    createdAt: Date,
    buyer: string,
  ) {
    const orderId = uuidv7();
    const money = (column: string) => ({
      [`${column}ShopAmount`]: 1000,
      [`${column}ShopCurrency`]: 'EUR',
      [`${column}PresentmentAmount`]: 1000,
      [`${column}PresentmentCurrency`]: 'EUR',
    });
    const zero = (column: string) => ({
      [`${column}ShopAmount`]: 0,
      [`${column}ShopCurrency`]: 'EUR',
      [`${column}PresentmentAmount`]: 0,
      [`${column}PresentmentCurrency`]: 'EUR',
    });
    await db.insert(orders).values({
      id: orderId,
      orderNumber: `CMP-${orderId.slice(-12)}`,
      buyerOxyUserId: buyer,
      sellerType: 'store',
      storeId: ctx.storeId,
      shippingAddressLine1: '1 Test St',
      shippingAddressCity: 'Barcelona',
      shippingAddressPostalCode: '08001',
      shippingAddressCountry: 'ES',
      shippingAddressRecipientName: 'Test Buyer',
      shippingMethod: 'standard',
      shippingLabel: 'Standard',
      shippingCostShopAmount: 0,
      shippingCostShopCurrency: 'EUR',
      shippingCostPresentmentAmount: 0,
      shippingCostPresentmentCurrency: 'EUR',
      ...money('totalsSubtotal'),
      ...zero('totalsDiscountTotal'),
      ...zero('totalsShipping'),
      ...zero('totalsTax'),
      ...money('totalsGrandTotal'),
      status,
      createdAt,
    } as typeof orders.$inferInsert);
    await db.insert(orderItems).values({
      orderId,
      listingId: ctx.listingId,
      variantId: ctx.variantId,
      title: 'Recalled kettle',
      variantTitle: 'Default',
      quantity: 1,
      unitPriceShopAmount: 1000,
      unitPriceShopCurrency: 'EUR',
      unitPricePresentmentAmount: 1000,
      unitPricePresentmentCurrency: 'EUR',
      lineTotalShopAmount: 1000,
      lineTotalShopCurrency: 'EUR',
      lineTotalPresentmentAmount: 1000,
      lineTotalPresentmentCurrency: 'EUR',
    });
    return orderId;
  }

  it('finds buyers in the last six months and only those who actually bought', async () => {
    const ctx = await mintStoreListing();
    const inside = await sell(ctx, 'paid', daysAgo(150), `b-in-${RUN}`);
    const edge = await sell(ctx, 'delivered', daysAgo(170), `b-edge-${RUN}`);
    const outside = await sell(ctx, 'paid', daysAgo(200), `b-out-${RUN}`);
    const unpaid = await sell(ctx, 'pending_payment', daysAgo(10), `b-unpaid-${RUN}`);
    const cancelled = await sell(ctx, 'cancelled', daysAgo(10), `b-cancel-${RUN}`);

    const { buyers } = await findBuyersForIllegalListing(ctx.listingId, NOW);
    const ids = buyers.map((buyer) => buyer.orderId);
    expect(ids).toContain(inside);
    expect(ids).toContain(edge);
    expect(ids).not.toContain(outside);
    expect(ids).not.toContain(unpaid);
    expect(ids).not.toContain(cancelled);
    expect(buyers.every((buyer) => buyer.contactable)).toBe(true);
  });

  it('publishes a six-month notice, refuses an inflated count, and lets it expire', async () => {
    const ctx = await mintStoreListing();
    await sell(ctx, 'paid', daysAgo(30), `b-one-${RUN}`);
    await sell(ctx, 'paid', daysAgo(40), `b-two-${RUN}`);

    await expect(
      publishIllegalProductNotice('op-5', {
        listingId: ctx.listingId,
        reason: 'Fails electrical safety testing',
        redress: 'Full refund',
        buyersNotified: 3,
      }),
    ).rejects.toThrow(/cannot exceed/);

    const notice = await publishIllegalProductNotice(
      'op-5',
      {
        listingId: ctx.listingId,
        reason: 'Fails electrical safety testing',
        redress: 'Full refund',
        buyersNotified: 1,
      },
      NOW,
    );
    expect(notice.productTitle).toBe('Recalled kettle');
    expect(new Date(notice.expiresAt).getUTCMonth()).toBe((NOW.getUTCMonth() + 6) % 12);

    const active = await listPublicIllegalProductNotices(NOW);
    expect(active.map((row) => row.id)).toContain(notice.id);
    const inSevenMonths = await listPublicIllegalProductNotices(
      new Date(NOW.getTime() + 210 * DAY),
    );
    expect(inSevenMonths.map((row) => row.id)).not.toContain(notice.id);

    const stored = await db
      .select()
      .from(illegalProductNotices)
      .where(eq(illegalProductNotices.id, notice.id));
    expect(stored[0]?.buyersFound).toBe(2);
    expect(stored[0]?.buyersNotified).toBe(1);
    await expectRefusedByDatabase(
      db.delete(illegalProductNotices).where(eq(illegalProductNotices.id, notice.id)),
      /append-only/,
    );
  });

  it('refuses a published window that ends before it starts', async () => {
    await expect(
      insertIllegalProductNotice(db, {
        listingId: `l-${RUN}`,
        productTitle: 'x',
        traderName: 'y',
        reason: 'r',
        redress: 'r',
        buyersFound: 0,
        buyersNotified: 0,
        operatorOxyUserId: 'op-5',
        publishedAt: NOW,
        expiresAt: daysAgo(1),
      }),
    ).rejects.toThrow();
  });
});

describe('what a buyer is shown', () => {
  it('shows a submitted trader and never a draft, and keeps the document reference out', async () => {
    const drafted = seller('pub-draft');
    const submitted = seller('pub-submitted');
    await saveTraderProfile('user', drafted, PROFILE, drafted);
    await saveTraderProfile('user', submitted, PROFILE, submitted);
    await submitTraderProfile('user', submitted, submitted);

    const facts = await loadPublicSellerFacts([drafted, submitted], [], []);
    expect(facts.traderByOwnerKey.has(`user:${drafted}`)).toBe(false);
    const identity = facts.traderByOwnerKey.get(`user:${submitted}`);
    expect(identity?.legalName).toBe('Taller Mercaria S.L.');
    expect(identity?.register).toEqual({
      none: false,
      name: 'Registro Mercantil de Barcelona',
      number: 'B12345678',
    });
    expect(JSON.stringify(identity)).not.toContain('oxy-file-fixture');
  });

  it('keeps the legal type on the seller profile row only through the declaration writer', async () => {
    const who = seller('mirror');
    await declareSellerType(who, { sellerType: 'trader', termsVersion: '0.1' }, 'first_listing');
    const [row] = await db.select().from(sellerProfiles).where(eq(sellerProfiles.oxyUserId, who));
    expect(row?.legalType).toBe('trader');
    expect(row?.legalTypeDeclaredAt).toBeInstanceOf(Date);
  });
});
