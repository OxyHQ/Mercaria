import { Router } from 'express';
import { config } from '../../config/index.js';
import { validateBody, validateId } from '../../middleware/validate.js';
import { loadStore, requireStorePermission } from '../../middleware/store-authz.js';
import {
  createStoreSchema,
  transferStoreOwnerAccountSchema,
  updateStoreSchema,
  updateStoreSettingsSchema,
  updateTaxSettingsSchema,
} from '../../middleware/schemas.js';
import {
  createStoreHandler,
  listMyStores,
  getStoreHandler,
  transferStoreOwnerAccountHandler,
  updateStoreHandler,
  updateStoreSettingsHandler,
} from '../../controllers/admin/store-admin.controller.js';
import { patchStoreTaxSettings } from '../../controllers/admin/tax-rates-admin.controller.js';
import permissionOverridesRouter from './permission-overrides.js';
import productsRouter from './products.js';
import ordersRouter from './orders.js';
import locationsRouter from './locations.js';
import collectionsRouter from './collections.js';
import merchandisingRouter from './merchandising.js';
import discountsRouter from './discounts.js';
import taxRatesRouter from './tax-rates.js';
import customersRouter from './customers.js';
import draftOrdersRouter from './draft-orders.js';
import posRegistersRouter from './pos-registers.js';
import refundsRouter from './refunds.js';
import reportsRouter from './reports.js';
import channelsRouter from './channels.js';
import channelIngestRouter from './channel-ingest.js';
import channelKeysRouter from './channel-keys.js';
import feedsRouter from './feeds.js';
import paymentsRouter from './payments.js';
import feesRouter from './fees.js';
import merchantActivationRouter from './merchant-activation.js';
import referralPartnerRouter from './referral-partner.js';
import planRouter from './plan.js';
import automationsRouter from './automations.js';
import analyticsRouter from './analytics.js';
import priceAnalyticsRouter from './price-benchmark.js';
import dataExportsRouter from './data-exports.js';
import conversionReportRouter from './conversion-report.js';
import replenishmentRouter from './replenishment.js';
import storeComplianceRouter from './store-compliance.js';
import storeDac7Router from './store-dac7.js';

/**
 * Store-admin router, mounted at `/admin/stores`.
 *
 * `POST /` (create under an Oxy account the caller governs) and `GET /` (the
 * stores the caller's Oxy accounts reach) do NOT use `loadStore`. Everything
 * under `/:storeId` runs `loadStore` first (resolve the store, resolve the
 * caller's access through the owning Oxy account, attach
 * `req.store`/`req.storeAccess`), then per-route permission guards. The
 * sub-routers inherit the loaded store via `mergeParams`.
 */
const router = Router();

// Caller-scoped (no loadStore).
router.post('/', validateBody(createStoreSchema), createStoreHandler);
router.get('/', listMyStores);

// Store-scoped: load + authorize the store for every nested route.
router.use('/:storeId', validateId('storeId'), loadStore);

router.get('/:storeId', getStoreHandler);
router.patch(
  '/:storeId',
  requireStorePermission('store:manage'),
  validateBody(updateStoreSchema),
  updateStoreHandler,
);

// Store settings (policies/notifications/tax): gated on `settings:write`. The
// dedicated `/settings/tax` path stays for the focused B4 tax-only update; the
// broader `/settings` path patches policies + notification prefs (+ tax) at once.
router.patch(
  '/:storeId/settings/tax',
  requireStorePermission('settings:write'),
  validateBody(updateTaxSettingsSchema),
  patchStoreTaxSettings,
);
router.patch(
  '/:storeId/settings',
  requireStorePermission('settings:write'),
  validateBody(updateStoreSettingsSchema),
  updateStoreSettingsHandler,
);

// Move the store to another owning Oxy account — "convert to organization".
// `store:manage` on the store here; owner/admin of the target in the service.
router.patch(
  '/:storeId/owner-account',
  requireStorePermission('store:manage'),
  validateBody(transferStoreOwnerAccountSchema),
  transferStoreOwnerAccountHandler,
);

// Per-person exceptions to the role map. WHO belongs to the store is the owning
// Oxy account's membership, which the dashboard reads from Oxy (ADR 0012).
router.use('/:storeId/permission-overrides', permissionOverridesRouter);
router.use('/:storeId/products', productsRouter);
router.use('/:storeId/orders', ordersRouter);
router.use('/:storeId/locations', locationsRouter);
router.use('/:storeId/collections', collectionsRouter);
// The paid store-page merchandising rules (#89): beside `/collections`, whose
// permissions they share, and not inside it — a rule arranges the store page and
// never changes a collection.
router.use('/:storeId/merchandising', merchandisingRouter);
router.use('/:storeId/discounts', discountsRouter);
router.use('/:storeId/tax-rates', taxRatesRouter);
router.use('/:storeId/customers', customersRouter);
router.use('/:storeId/draft-orders', draftOrdersRouter);
// Named POS registers (the paid `expanded_pos_registers` tool); the default
// register every location has is not a row and needs no route.
router.use('/:storeId/pos-registers', posRegistersRouter);
router.use('/:storeId/refunds', refundsRouter);
router.use('/:storeId/reports', reportsRouter);
router.use('/:storeId/channels', channelsRouter);
// Push-in ingestion routes (connect-push, ingest/*); sibling of the pull router.
router.use('/:storeId/channels', channelIngestRouter);
// Channel API keys (mint / list / revoke) for the token-free ingest path.
router.use('/:storeId/channel-keys', channelKeysRouter);
// Payment onboarding on the Peable rail (ADR 0001 D9, ADR 0009). Deliberately
// NOT under `/channels`: a sales channel is where a catalogue is listed and this
// is where money is settled (#46, UX 5).
router.use('/:storeId/payments', paymentsRouter);
// The marketplace fee schedule the store sells under (#88): read, terms
// acceptance and fee/net preview. Beside `/payments` and not inside it — the
// fee is a COMMERCIAL agreement with Mercaria, not a property of any rail.
router.use('/:storeId/fees', feesRouter);
// Merchant activation readiness (#85), behind `store:manage` — the same
// permission fees and payment onboarding use, because accepting the
// responsibilities that come with taking orders is the same kind of binding
// commercial act. Deliberately NOT under `/channels`: a channel is where a
// catalogue comes from, and activation is whether this business may sell.
router.use('/:storeId/activation', merchantActivationRouter);
// This store's REFERRAL PARTNER record (#146 increment 2), behind
// `store:manage` — the same permission activation, fees and payment onboarding
// use, and for the same reason: enrolling a business in an arrangement that
// will pay it money is a binding commercial act, and the partner's display name
// is public. SINGULAR (`referral-partner`) because it is this store's own one
// record; `/referrals` is the buyer edge and has nothing to do with it.
//
// Mounting it HERE is how the referral domain consumes the "may this account
// act for this store" answer instead of deriving a second one — see the
// router's own docblock.
if (config.referrals.partnerEnrollmentEnabled) {
  router.use('/:storeId/referral-partner', referralPartnerRouter);
}
// The store's own plan, entitlements and optional subscription billing (#89).
// Beside `/fees` and not inside it: a marketplace fee is what Mercaria takes
// from a SALE, and a plan is what a merchant pays Mercaria for TOOLING. They are
// two versioned policies with different lifecycles, and no plan selects a fee
// schedule — which is easier to keep true when the two surfaces are separate.
router.use('/:storeId/plan', planRouter);
// Automation rules (#89, `automation_rules`): the paid tool's own surface.
// Mounted unconditionally — reading and deleting one's own rules is never gated.
router.use('/:storeId/automations', automationsRouter);
// The product-feed importer (#63), behind `channels:write` — a feed is a sales
// channel's inventory arriving by file, which is the same permission connecting
// a Shopify shop needs. Deliberately NOT under `/channels`: a connector pushes
// Mercaria's state to a platform a store operates, and a feed reads somebody
// else's catalogue in. Collapsing them would put an inbound file behind a
// surface whose whole vocabulary is outbound.
router.use('/:storeId/feeds', feedsRouter);
// Discovery analytics for this store's own offers (#77). Beside `/reports` and
// deliberately NOT inside it: reports are the ORDER-sourced surface with exact
// figures, and this is discovery telemetry with privacy thresholds. Merging
// them would put a suppressed number next to an exact one under one heading.
// The paid checkout conversion report (#89 `advanced_demand_analytics`). Under
// the analytics PREFIX because that is where a merchant looks for it, but its
// own router: it reads orders and is plan-gated, and #77's router does neither.
// Mounted BEFORE `/analytics` so the more specific prefix is matched first.
router.use('/:storeId/analytics/advanced', conversionReportRouter);
router.use('/:storeId/analytics', analyticsRouter);
// Competitive price analytics (#89's paid `competitive_price_analytics` tool): the
// store's own native listings against the other offers in their public
// comparisons. NOT #82's free `/merchant-competitiveness/:merchantId`, which is
// about a claimed canonical merchant and stays free; this one is about a native
// store's listings and is gated by plan inside its router.
router.use('/:storeId/price-analytics', priceAnalyticsRouter);
// Data exports (`docs/data-exports.md`): the free on-demand CSV of the store's
// own orders, products and customers, and the paid schedule over it. Permission
// is per dataset, inside; only creating or keeping a schedule enabled reads the plan.
router.use('/:storeId/exports', dataExportsRouter);
// Replenishment planning (#89 `replenishment_planning`): the store's own demand
// forecast and purchase suggestions. A paid tool; the capability is checked in
// its service, and reading the settings a store saved never is.
router.use('/:storeId/replenishment', replenishmentRouter);
// A store's trader identity and its listings' product-safety facts (DSA Art. 30-31).
router.use('/:storeId/compliance', storeComplianceRouter);
// A store's DAC7 tax information and yearly summary (Directive 2021/514).
router.use('/:storeId/tax/dac7', storeDac7Router);

export default router;
