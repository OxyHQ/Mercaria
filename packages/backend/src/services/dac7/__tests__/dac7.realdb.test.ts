/**
 * DAC7 against a real server (Directive 2021/514): the quarterly totals are derived
 * from orders and the fee outcome and come out the same twice, cancelled and unpaid
 * orders are not counted, the annual report is unmasked, flags what is missing and
 * audits the read, the 60-day rule is enforced by the database itself, and providing
 * the information lifts a stop at once.
 *
 * Every store, order and identifier is minted by this file. The year is fixed in the
 * past (2024) so no other file's orders fall in it, and every assertion is scoped to
 * this file's own sellers.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { uuidv7 } from '@oxy.so/db';
import type { CurrencyCode, OrderStatus } from '@mercaria/shared-types';
import { closePostgres, connectPostgres, type Database } from '../../../db/postgres.js';
import { listings, productVariants } from '../../../db/schema/catalog.js';
import { orderFeeOutcomes } from '../../../db/schema/feeOutcomes.js';
import { orderItems, orders } from '../../../db/schema/orders.js';
import { payments } from '../../../db/schema/payments.js';
import { stores } from '../../../db/schema/stores.js';
import {
  dac7AccessEvents,
  dac7CollectionRequests,
  dac7SellerQuarters,
} from '../../../db/schema/dac7.js';
import { findRequest } from '../../../db/dac7/dac7Repository.js';
import { rebuildYear } from '../rollup.service.js';
import { saveTaxProfile } from '../profile.service.js';
import {
  applyOverdueActions,
  findDac7StoppedSellerKeys,
  openRequestsForYear,
  sendDueReminders,
} from '../collection.service.js';
import { buildAnnualReport, buildSellerYear, reportToCsv } from '../report.service.js';
import { getDac7Status } from '../status.service.js';
import {
  evaluatePublishGate,
  findSuspendedSellerKeys,
} from '../../seller-compliance/trader-gate.js';

let db: Database;
const RUN = uuidv7().slice(-12);
const YEAR = 2024;
const DAY = 86_400_000;
const at = (month: number, day = 15) => new Date(Date.UTC(YEAR, month - 1, day, 12));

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

async function mintStore(label: string): Promise<string> {
  const [row] = await db
    .insert(stores)
    .values({
      oxyAccountId: `realdb-dac7-owner-${RUN}-${label}`,
      handle: `dac7-${RUN}-${label}`,
      name: `DAC7 ${label}`,
      description: '',
      brandColor: '#101010',
    })
    .returning({ id: stores.id });
  return row!.id;
}

async function mintLine(storeId: string) {
  const [listing] = await db
    .insert(listings)
    .values({
      ownerType: 'store',
      storeId,
      title: 'Sold thing',
      description: '',
      condition: 'new',
      conditionAssertion: 'seller_declared',
      status: 'active',
    })
    .returning({ id: listings.id });
  const [variant] = await db
    .insert(productVariants)
    .values({ listingId: listing!.id, title: 'Default', sku: `SKU-${RUN}-${uuidv7().slice(-5)}` })
    .returning({ id: productVariants.id });
  return { listingId: listing!.id, variantId: variant!.id };
}

const money = (column: string, amount: number, currency: string) => ({
  [`${column}ShopAmount`]: amount,
  [`${column}ShopCurrency`]: currency,
  [`${column}PresentmentAmount`]: amount,
  [`${column}PresentmentCurrency`]: currency,
});

/** One order: `units` units, items `subtotal`, `discount`, `shipping`, in `currency`, with an optional card fee. */
async function sell(
  storeId: string,
  line: { listingId: string; variantId: string },
  input: {
    status: OrderStatus;
    createdAt: Date;
    units?: number;
    subtotal?: number;
    discount?: number;
    shipping?: number;
    currency?: CurrencyCode;
    fee?: number;
    feeCurrency?: CurrencyCode;
  },
): Promise<string> {
  const currency: CurrencyCode = input.currency ?? 'EUR';
  const subtotal = input.subtotal ?? 10_000;
  const discount = input.discount ?? 0;
  const shipping = input.shipping ?? 0;
  const orderId = uuidv7();
  await db.insert(orders).values({
    id: orderId,
    orderNumber: `DAC-${orderId.slice(-12)}`,
    buyerOxyUserId: `realdb-dac7-buyer-${RUN}`,
    sellerType: 'store',
    storeId,
    shippingAddressLine1: '1 Test St',
    shippingAddressCity: 'Barcelona',
    shippingAddressPostalCode: '08001',
    shippingAddressCountry: 'ES',
    shippingAddressRecipientName: 'Test Buyer',
    shippingMethod: 'standard',
    shippingLabel: 'Standard',
    shippingCostShopAmount: shipping,
    shippingCostShopCurrency: currency,
    shippingCostPresentmentAmount: shipping,
    shippingCostPresentmentCurrency: currency,
    ...money('totalsSubtotal', subtotal, currency),
    ...money('totalsDiscountTotal', discount, currency),
    ...money('totalsShipping', shipping, currency),
    ...money('totalsTax', 0, currency),
    ...money('totalsGrandTotal', subtotal - discount + shipping, currency),
    status: input.status,
    createdAt: input.createdAt,
  } as typeof orders.$inferInsert);
  await db.insert(orderItems).values({
    orderId,
    listingId: line.listingId,
    variantId: line.variantId,
    title: 'Sold thing',
    variantTitle: 'Default',
    quantity: input.units ?? 1,
    unitPriceShopAmount: subtotal,
    unitPriceShopCurrency: currency,
    unitPricePresentmentAmount: subtotal,
    unitPricePresentmentCurrency: currency,
    lineTotalShopAmount: subtotal,
    lineTotalShopCurrency: currency,
    lineTotalPresentmentAmount: subtotal,
    lineTotalPresentmentCurrency: currency,
  });
  if (input.fee !== undefined) {
    const paymentId = uuidv7();
    await db.insert(payments).values({
      id: paymentId,
      checkoutGroupId: `grp-dac7-${RUN}-${paymentId.slice(-6)}`,
      provider: 'peable',
      status: 'succeeded',
      presentmentAmount: subtotal,
      presentmentCurrency: currency,
    });
    await db.insert(orderFeeOutcomes).values({
      orderId,
      paymentId,
      method: 'card',
      feeAmount: input.fee,
      feeCurrency: input.feeCurrency ?? currency,
    });
  }
  return orderId;
}

const PROFILE = {
  sellerKind: 'entity' as const,
  tin: 'TIN-7788-9900',
  tinCountry: 'ES',
  vatNumber: 'ESB12345678',
  businessRegistrationNumber: 'RM-Barcelona-12345',
  address: { line1: 'Carrer de Prova 1', city: 'Barcelona', postalCode: '08001', country: 'ES' },
  financialAccountIdentifier: 'ES9121000418450200051332',
};

const quartersOf = async (storeId: string) =>
  db.select().from(dac7SellerQuarters).where(eq(dac7SellerQuarters.ownerId, storeId));

describe('the quarterly totals', () => {
  it('count paid and later orders by quarter and currency, excluding tax, and leave out the rest', async () => {
    const store = await mintStore('totals');
    const line = await mintLine(store);
    await sell(store, line, {
      status: 'paid',
      createdAt: at(2),
      units: 2,
      subtotal: 10_000,
      discount: 1_000,
      shipping: 500,
      fee: 550,
    });
    await sell(store, line, {
      status: 'delivered',
      createdAt: at(3),
      units: 1,
      subtotal: 2_000,
      fee: 0,
    });
    await sell(store, line, {
      status: 'shipped',
      createdAt: at(5),
      units: 3,
      subtotal: 6_000,
      fee: 330,
    });
    await sell(store, line, { status: 'cancelled', createdAt: at(5), units: 9, subtotal: 999_999 });
    await sell(store, line, {
      status: 'pending_payment',
      createdAt: at(5),
      units: 9,
      subtotal: 999_999,
    });
    await sell(store, line, { status: 'refunded', createdAt: at(6), units: 9, subtotal: 999_999 });
    await sell(store, line, {
      status: 'paid',
      createdAt: new Date(Date.UTC(YEAR - 1, 11, 31, 23)),
      units: 9,
      subtotal: 999_999,
    });
    await sell(store, line, {
      status: 'paid',
      createdAt: at(8),
      units: 1,
      subtotal: 5_000,
      currency: 'USD',
    });

    await rebuildYear(YEAR);
    const rows = (await quartersOf(store)).sort(
      (a, b) => a.quarter - b.quarter || a.currency.localeCompare(b.currency),
    );
    expect(
      rows.map((r) => [r.quarter, r.currency, r.salesCount, r.considerationAmount, r.feesAmount]),
    ).toEqual([
      [1, 'EUR', 3, 9_500 + 2_000, 550],
      [2, 'EUR', 3, 6_000, 330],
      [3, 'USD', 1, 5_000, 0],
    ]);
  });

  it('comes out the same when rebuilt, and never edits what is not this year', async () => {
    const store = await mintStore('idem');
    const line = await mintLine(store);
    await sell(store, line, { status: 'paid', createdAt: at(1), subtotal: 1_234 });
    await rebuildYear(YEAR);
    const first = await quartersOf(store);
    await rebuildYear(YEAR);
    const second = await quartersOf(store);
    expect(
      second.map((r) => [r.quarter, r.currency, r.salesCount, r.considerationAmount, r.feesAmount]),
    ).toEqual(
      first.map((r) => [r.quarter, r.currency, r.salesCount, r.considerationAmount, r.feesAmount]),
    );
    expect(second).toHaveLength(1);
  });

  it('keeps a fee in a currency the seller sold nothing in on its own row', async () => {
    const store = await mintStore('feecur');
    const line = await mintLine(store);
    await sell(store, line, {
      status: 'paid',
      createdAt: at(1),
      subtotal: 1_000,
      fee: 80,
      feeCurrency: 'USD',
    });
    await rebuildYear(YEAR);
    const rows = (await quartersOf(store)).sort((a, b) => a.currency.localeCompare(b.currency));
    expect(rows.map((r) => [r.currency, r.considerationAmount, r.feesAmount])).toEqual([
      ['EUR', 1_000, 0],
      ['USD', 0, 80],
    ]);
  });

  it('refuses a negative amount or a quarter out of range, at the database', async () => {
    const store = await mintStore('checks');
    await expectRefusedByDatabase(
      db.insert(dac7SellerQuarters).values({
        ownerType: 'store',
        ownerId: store,
        year: YEAR,
        quarter: 5,
        currency: 'EUR',
        salesCount: 1,
        considerationAmount: 1,
        feesAmount: 0,
        computedAt: new Date(),
      }),
      /quarter_check|violates check/,
    );
    await expectRefusedByDatabase(
      db.insert(dac7SellerQuarters).values({
        ownerType: 'store',
        ownerId: store,
        year: YEAR,
        quarter: 1,
        currency: 'EUR',
        salesCount: 1,
        considerationAmount: -1,
        feesAmount: 0,
        computedAt: new Date(),
      }),
      /amounts_check|violates check/,
    );
    await expectRefusedByDatabase(
      db.insert(dac7SellerQuarters).values({
        ownerType: 'store',
        ownerId: store,
        year: YEAR,
        quarter: 1,
        currency: 'ZZZ',
        salesCount: 1,
        considerationAmount: 1,
        feesAmount: 0,
        computedAt: new Date(),
      }),
      /currency|violates check/,
    );
  });
});

describe('the tax profile', () => {
  it('returns it masked, never echoes the TIN or the account, and demands the right identifier', async () => {
    const store = await mintStore('profile');
    const view = await saveTaxProfile('store', store, PROFILE);
    const text = JSON.stringify(view);
    expect(text).not.toContain('7788-9900');
    expect(text).not.toContain('ES9121000418450200051332');
    expect(view.tinMasked.endsWith('9900')).toBe(true);
    expect(view.financialAccountMasked.endsWith('1332')).toBe(true);
    expect(view.dateOfBirthProvided).toBe(false);

    await expect(
      saveTaxProfile('store', store, { ...PROFILE, businessRegistrationNumber: undefined }),
    ).rejects.toThrow(/registration number/);
    await expect(
      saveTaxProfile('store', store, { ...PROFILE, sellerKind: 'individual' }),
    ).rejects.toThrow(/date of birth/);
    await expect(
      saveTaxProfile('store', store, {
        ...PROFILE,
        sellerKind: 'individual',
        dateOfBirth: new Date(Date.now() + 400 * DAY).toISOString().slice(0, 10),
      }),
    ).rejects.toThrow(/valid past date/);
    await expect(saveTaxProfile('store', store, { ...PROFILE, tinCountry: 'ESP' })).rejects.toThrow(
      /alpha-2/,
    );
  });
});

describe('the 60-day collection workflow', () => {
  async function reportableSeller(label: string, when = at(2)) {
    const store = await mintStore(label);
    const line = await mintLine(store);
    await sell(store, line, {
      status: 'paid',
      createdAt: when,
      units: 31,
      subtotal: 50_000,
      fee: 100,
    });
    await rebuildYear(YEAR);
    return store;
  }

  it('asks only a reportable seller with no profile, once', async () => {
    const asked = await reportableSeller('ask');
    const exempt = await mintStore('exempt');
    const exemptLine = await mintLine(exempt);
    await sell(exempt, exemptLine, { status: 'paid', createdAt: at(2), units: 2, subtotal: 1_000 });
    const onFile = await reportableSeller('onfile');
    await saveTaxProfile('store', onFile, PROFILE);
    await rebuildYear(YEAR);

    await openRequestsForYear(YEAR, at(7));
    expect(await findRequest('store', asked, YEAR)).not.toBeNull();
    expect(await findRequest('store', exempt, YEAR)).toBeNull();
    expect(await findRequest('store', onFile, YEAR)).toBeNull();

    const again = await openRequestsForYear(YEAR, at(8));
    expect(again.opened).toBe(0);
    expect((await findRequest('store', asked, YEAR))?.initialRequestAt.toISOString()).toBe(
      at(7).toISOString(),
    );
  });

  it('reminds on schedule and stops sales only after two reminders and 60 days', async () => {
    const store = await reportableSeller('sched');
    const start = at(7, 1);
    await openRequestsForYear(YEAR, start);

    expect(await sendDueReminders(new Date(start.getTime() + 20 * DAY))).toEqual({
      first: 0,
      second: 0,
    });
    // Not allowed before the reminders, even with 90 days gone: the second reminder has not happened.
    const early = await applyOverdueActions(
      'op-dac7',
      'restrict_sales',
      new Date(start.getTime() + 90 * DAY),
    );
    expect(early.actioned).toBe(0);

    const first = await sendDueReminders(new Date(start.getTime() + 21 * DAY));
    expect(first.first).toBeGreaterThanOrEqual(1);
    await sendDueReminders(new Date(start.getTime() + 35 * DAY));
    expect((await findRequest('store', store, YEAR))?.secondReminderAt).not.toBeNull();

    expect(
      (await applyOverdueActions('op-dac7', 'restrict_sales', new Date(start.getTime() + 59 * DAY)))
        .actioned,
    ).toBe(0);
    expect(await findDac7StoppedSellerKeys([`store:${store}`])).toEqual([]);

    expect(
      (await applyOverdueActions('op-dac7', 'restrict_sales', new Date(start.getTime() + 60 * DAY)))
        .actioned,
    ).toBeGreaterThanOrEqual(1);
    expect(await findDac7StoppedSellerKeys([`store:${store}`])).toEqual([`store:${store}`]);
    // The checkout lever sees the same stop.
    expect(await findSuspendedSellerKeys([`store:${store}`])).toContain(`store:${store}`);
    expect((await getDac7Status('store', store)).request?.action).toBe('restrict_sales');

    // Providing the information lifts it at once, and the history stays.
    await saveTaxProfile('store', store, PROFILE);
    expect(await findDac7StoppedSellerKeys([`store:${store}`])).toEqual([]);
    const row = await findRequest('store', store, YEAR);
    expect(row?.status).toBe('provided');
    expect(row?.action).toBe('restrict_sales');
  });

  it('is refused by the database when an action comes too early or without reminders', async () => {
    const store = await reportableSeller('dbrule');
    const start = at(7, 1);
    await openRequestsForYear(YEAR, start);
    const row = await findRequest('store', store, YEAR);
    // No reminders at all.
    await expectRefusedByDatabase(
      db
        .update(dac7CollectionRequests)
        .set({
          status: 'actioned',
          action: 'restrict_sales',
          actionedAt: new Date(start.getTime() + 90 * DAY),
        })
        .where(eq(dac7CollectionRequests.id, row!.id)),
      /action_after_60_days_check|violates check/,
    );
    // Reminders sent, but only 59 days.
    await db
      .update(dac7CollectionRequests)
      .set({
        firstReminderAt: new Date(start.getTime() + 21 * DAY),
        secondReminderAt: new Date(start.getTime() + 35 * DAY),
      })
      .where(eq(dac7CollectionRequests.id, row!.id));
    await expectRefusedByDatabase(
      db
        .update(dac7CollectionRequests)
        .set({
          status: 'actioned',
          action: 'close',
          actionedAt: new Date(start.getTime() + 59 * DAY),
        })
        .where(eq(dac7CollectionRequests.id, row!.id)),
      /action_after_60_days_check|violates check/,
    );
    // A second reminder needs a first.
    await expectRefusedByDatabase(
      db
        .update(dac7CollectionRequests)
        .set({ firstReminderAt: null })
        .where(eq(dac7CollectionRequests.id, row!.id)),
      /reminders_check|violates check/,
    );
  });

  it('stops a private seller from publishing, through the publish gate', async () => {
    const who = `realdb-dac7-seller-${RUN}`;
    const when = at(2);
    const lineStore = await mintStore('privline');
    const privateLine = await mintLine(lineStore);
    const privateOrderId = uuidv7();
    const asSeller = await db
      .insert(orders)
      .values({
        id: privateOrderId,
        orderNumber: `DAC-U-${uuidv7().slice(-10)}`,
        buyerOxyUserId: `realdb-dac7-buyer-${RUN}`,
        sellerType: 'user',
        sellerOxyUserId: who,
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
        ...money('totalsSubtotal', 300_000, 'EUR'),
        ...money('totalsDiscountTotal', 0, 'EUR'),
        ...money('totalsShipping', 0, 'EUR'),
        ...money('totalsTax', 0, 'EUR'),
        ...money('totalsGrandTotal', 300_000, 'EUR'),
        status: 'paid',
        createdAt: when,
      } as typeof orders.$inferInsert)
      .returning({ id: orders.id });
    expect(asSeller).toHaveLength(1);
    await db.insert(orderItems).values({
      orderId: privateOrderId,
      listingId: privateLine.listingId,
      variantId: privateLine.variantId,
      title: 'Sold thing',
      variantTitle: 'Default',
      quantity: 31,
      unitPriceShopAmount: 9_677,
      unitPriceShopCurrency: 'EUR',
      unitPricePresentmentAmount: 9_677,
      unitPricePresentmentCurrency: 'EUR',
      lineTotalShopAmount: 300_000,
      lineTotalShopCurrency: 'EUR',
      lineTotalPresentmentAmount: 300_000,
      lineTotalPresentmentCurrency: 'EUR',
    });
    await rebuildYear(YEAR);
    const start = at(7, 1);
    await openRequestsForYear(YEAR, start);
    await sendDueReminders(new Date(start.getTime() + 21 * DAY));
    await sendDueReminders(new Date(start.getTime() + 35 * DAY));
    await applyOverdueActions('op-dac7', 'restrict_sales', new Date(start.getTime() + 61 * DAY));
    expect(await evaluatePublishGate(who)).toEqual({
      allowed: false,
      reason: 'dac7_information_required',
    });
    await saveTaxProfile('user', who, {
      ...PROFILE,
      sellerKind: 'individual',
      dateOfBirth: '1990-05-17',
      businessRegistrationNumber: undefined,
    });
    expect((await evaluatePublishGate(who)).reason).not.toBe('dac7_information_required');
  });
});

describe('the annual report and the seller copy', () => {
  it('includes a reportable seller unmasked, flags one with no profile, audits the read, and leaves out the exempt', async () => {
    const complete = await mintStore('rep-complete');
    const missing = await mintStore('rep-missing');
    const exempt = await mintStore('rep-exempt');
    for (const [store, units] of [
      [complete, 40],
      [missing, 40],
      [exempt, 3],
    ] as const) {
      const line = await mintLine(store);
      await sell(store, line, {
        status: 'paid',
        createdAt: at(4),
        units,
        subtotal: 9_999,
        fee: 10,
      });
    }
    await saveTaxProfile('store', complete, PROFILE);
    await rebuildYear(YEAR);

    const before = await db
      .select()
      .from(dac7AccessEvents)
      .where(eq(dac7AccessEvents.operatorOxyUserId, `op-report-${RUN}`));
    const rows = await buildAnnualReport(YEAR, `op-report-${RUN}`);
    const byOwner = new Map(rows.map((row) => [row.ownerId, row]));

    expect(byOwner.get(complete)?.tin).toBe('TIN-7788-9900');
    expect(byOwner.get(complete)?.financialAccountIdentifier).toBe('ES9121000418450200051332');
    expect(byOwner.get(complete)?.missing).toEqual([]);
    expect(byOwner.get(missing)?.missing).toEqual(['profile']);
    expect(byOwner.get(missing)?.tin).toBeNull();
    expect(byOwner.has(exempt)).toBe(false);

    const after = await db
      .select()
      .from(dac7AccessEvents)
      .where(eq(dac7AccessEvents.operatorOxyUserId, `op-report-${RUN}`));
    expect(after.length).toBe(before.length + 1);
    expect(after.at(-1)?.purpose).toBe('annual_report');
    expect(after.at(-1)?.sellersRead).toBeGreaterThanOrEqual(1);
    await expectRefusedByDatabase(
      db.delete(dac7AccessEvents).where(eq(dac7AccessEvents.operatorOxyUserId, `op-report-${RUN}`)),
      /append-only/,
    );

    const csv = reportToCsv([byOwner.get(complete)!]);
    expect(csv.split('\n')[0]).toContain('tin');
    expect(csv).toContain('TIN-7788-9900');
    expect(csv).toContain(',EUR,40,9999,10,');
  });

  it('gives a seller their own year, with the exemption and whether a profile is on file', async () => {
    const store = await mintStore('copy');
    const line = await mintLine(store);
    await sell(store, line, { status: 'paid', createdAt: at(2), units: 3, subtotal: 150_000 });
    await rebuildYear(YEAR);
    const summary = await buildSellerYear('store', store, YEAR);
    expect(summary.totalSales).toBe(3);
    expect(summary.goodsExempt).toBe(true);
    expect(summary.reportable).toBe(false);
    expect(summary.profileOnFile).toBe(false);
    expect(summary.considerationByCurrency).toEqual({ EUR: 150_000 });
  });

  it('protects a spreadsheet from a formula in a seller-supplied field', () => {
    const csv = reportToCsv([
      {
        ownerType: 'store',
        ownerId: 's',
        sellerKind: 'entity',
        tin: '=HYPERLINK("x")',
        tinCountry: 'ES',
        vatNumber: null,
        dateOfBirth: null,
        businessRegistrationNumber: 'BRN',
        address: null,
        financialAccountIdentifier: null,
        year: YEAR,
        quarters: [
          { quarter: 1, currency: 'EUR', salesCount: 1, considerationAmount: 1, feesAmount: 0 },
        ],
        missing: [],
      },
    ]);
    expect(csv).toContain('"\'=HYPERLINK(""x"")"');
  });
});
