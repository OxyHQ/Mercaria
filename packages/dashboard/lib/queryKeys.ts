import type { StructuredGeocodeQuery } from '@goway.to/sdk';

/**
 * Centralized TanStack Query key factory for the dashboard.
 *
 * Every key is scoped by `storeId` so switching the active store cleanly
 * isolates cache entries. Mutations invalidate the narrowest relevant key.
 */
export const queryKeys = {
  stores: {
    all: ['stores'] as const,
    detail: (storeId: string) => ['stores', storeId] as const,
  },
  /** Per-person exceptions to the role map (ADR 0012). */
  permissionOverrides: (storeId: string) => ['stores', storeId, 'permission-overrides'] as const,
  /**
   * The Oxy account that owns a store, and its members — read from Oxy with the
   * caller's own session, never from Mercaria. NOT under `stores`: the same
   * account can own several stores, and the answer does not vary by store.
   */
  oxyAccount: (accountId: string) => ['oxy-account', accountId] as const,
  oxyAccountMembers: (accountId: string) => ['oxy-account', accountId, 'members'] as const,
  oxyAccountInvitations: (accountId: string) => ['oxy-account', accountId, 'invitations'] as const,
  products: {
    write: (storeId: string, productId: string) =>
      ['stores', storeId, 'products', productId, 'write'] as const,
    list: (storeId: string, page: number, search: string, status: string = 'all') =>
      ['stores', storeId, 'products', { page, search, status }] as const,
    detail: (storeId: string, productId: string) =>
      ['stores', storeId, 'products', productId] as const,
    images: (storeId: string, productId: string, variantId: string) =>
      ['stores', storeId, 'products', productId, 'variants', variantId, 'images'] as const,
    levels: (storeId: string, productId: string, variantId: string) =>
      ['stores', storeId, 'products', productId, 'variants', variantId, 'levels'] as const,
  },
  orders: {
    list: (storeId: string, page: number, status: string) =>
      ['stores', storeId, 'orders', { page, status }] as const,
    detail: (storeId: string, orderId: string) => ['stores', storeId, 'orders', orderId] as const,
    refunds: (storeId: string, orderId: string) =>
      ['stores', storeId, 'orders', orderId, 'refunds'] as const,
    stats: (storeId: string) => ['stores', storeId, 'orders', 'stats'] as const,
    /**
     * One order's collection and its audited trail (#93).
     *
     * Its own key rather than a slice of `detail`, because the two are
     * separately authorized: reading an order needs `orders:read` and every
     * action on the desk needs `orders:fulfill`, so a member of staff who may
     * see an order and not work the counter gets one of these and not the
     * other.
     */
    pickup: (storeId: string, orderId: string) =>
      ['stores', storeId, 'orders', orderId, 'pickup'] as const,
  },
  reports: {
    summary: (storeId: string) => ['stores', storeId, 'reports', 'summary'] as const,
    sales: (storeId: string, interval: string) =>
      ['stores', storeId, 'reports', 'sales', interval] as const,
    topProducts: (storeId: string) => ['stores', storeId, 'reports', 'top-products'] as const,
  },
  // The paid checkout conversion report (`advanced_demand_analytics`). Under the
  // store, beside `reports`, and NOT under `plan`: a plan change refetches the
  // gate (`storeCapabilities`), which unmounts or mounts these queries anyway.
  conversionReport: {
    listings: (storeId: string, from: string, to: string) =>
      ['stores', storeId, 'conversion-report', 'listings', from, to] as const,
    trend: (storeId: string, from: string, to: string, interval: string) =>
      ['stores', storeId, 'conversion-report', 'trend', from, to, interval] as const,
  },
  // Replenishment planning (a paid tool): the saved settings, and the plan they
  // drive under the same root so saving settings refreshes every plan view.
  replenishment: {
    all: (storeId: string) => ['stores', storeId, 'replenishment'] as const,
    settings: (storeId: string) => ['stores', storeId, 'replenishment', 'settings'] as const,
    plan: (storeId: string, locationId: string | null, status: string | null) =>
      ['stores', storeId, 'replenishment', 'plan', locationId, status] as const,
  },
  collections: {
    featured: (storeId: string) => ['stores', storeId, 'featured-collections'] as const,
    list: (storeId: string) => ['stores', storeId, 'collections'] as const,
    detail: (storeId: string, id: string) => ['stores', storeId, 'collections', id] as const,
  },
  // The paid store-page merchandising rules (`advanced_merchandising_rules`).
  merchandising: {
    all: (storeId: string) => ['stores', storeId, 'merchandising'] as const,
    list: (storeId: string) => ['stores', storeId, 'merchandising', 'rules'] as const,
    detail: (storeId: string, id: string) =>
      ['stores', storeId, 'merchandising', 'rules', id] as const,
    preview: (storeId: string, input: unknown) =>
      ['stores', storeId, 'merchandising', 'preview', input] as const,
  },
  discounts: {
    list: (storeId: string) => ['stores', storeId, 'discounts'] as const,
    detail: (storeId: string, id: string) => ['stores', storeId, 'discounts', id] as const,
  },
  // Automation rules (#89, a paid tool) and their run history.
  automations: {
    all: (storeId: string) => ['stores', storeId, 'automations'] as const,
    list: (storeId: string) => ['stores', storeId, 'automations', 'list'] as const,
    runs: (storeId: string) => ['stores', storeId, 'automations', 'runs'] as const,
  },
  taxRates: (storeId: string) => ['stores', storeId, 'tax-rates'] as const,
  // Named POS registers (the paid `expanded_pos_registers` tool) and their summary.
  posRegisters: {
    all: (storeId: string) => ['stores', storeId, 'pos-registers'] as const,
    list: (storeId: string) => ['stores', storeId, 'pos-registers', 'list'] as const,
    summary: (storeId: string, from: string, to: string) =>
      ['stores', storeId, 'pos-registers', 'summary', { from, to }] as const,
  },
  // Payment onboarding. A sibling of `channels`, never a child of it: a sales
  // channel is where a catalogue is listed and this is where money is settled.
  payments: (storeId: string) => ['stores', storeId, 'payments'] as const,
  // The store's own PLAN: what the store pays Mercaria for tooling, never money
  // the store is paid for orders.
  plan: (storeId: string) => ['stores', storeId, 'plan'] as const,
  planCatalog: (storeId: string) => ['stores', storeId, 'plan', 'catalog'] as const,
  // Which paid tools the store holds — any member's read, under `plan` so a
  // plan change refreshes every tool screen's gate.
  storeCapabilities: (storeId: string) => ['stores', storeId, 'plan', 'capabilities'] as const,
  // The competitive price analytics tool (#89): a computed report, never a
  // record the store wrote — keyed apart from `plan` so a plan change does not
  // refetch a comparison, while the gate above it re-reads `storeCapabilities`.
  priceAnalytics: {
    overview: (storeId: string) => ['stores', storeId, 'price-analytics'] as const,
    trend: (storeId: string, productVariantId: string, windowDays: number, granularity: string) =>
      ['stores', storeId, 'price-analytics', productVariantId, windowDays, granularity] as const,
  },
  // Data exports: the free on-demand CSV and the paid schedule over it. Runs
  // and schedules share the prefix so a schedule change refreshes its history.
  dataExports: {
    all: (storeId: string) => ['stores', storeId, 'data-exports'] as const,
    schedules: (storeId: string) => ['stores', storeId, 'data-exports', 'schedules'] as const,
    runs: (storeId: string, scheduleId: string = 'all') =>
      ['stores', storeId, 'data-exports', 'runs', scheduleId] as const,
  },
  // What the store pays Mercaria PER ORDER — a sibling of `plan`, which is a
  // recurring subscription the store chose; this is the marketplace fee applied
  // to every sale, which the store accepts rather than buys. Keyed on its own so accepting the terms invalidates the
  // schedule view and nothing else.
  feeSchedule: (storeId: string) => ['stores', storeId, 'fee-schedule'] as const,
  /** The store's trader identity and verification standing (DSA Art. 30). */
  storeTrader: (storeId: string) => ['stores', storeId, 'compliance', 'trader'] as const,
  /** The store's DAC7 tax standing (Directive 2021/514): masked profile, open request, years. */
  dac7: (storeId: string) => ['stores', storeId, 'tax', 'dac7'] as const,
  /** One listing's product-safety facts (DSA Art. 31). */
  listingSafety: (storeId: string, listingId: string) =>
    ['stores', storeId, 'compliance', 'listings', listingId, 'safety'] as const,
  locations: (storeId: string) => ['stores', storeId, 'locations'] as const,
  /** One location's commerce publication (#93) — under `locations`, so a location write refreshes it. */
  locationPublication: (storeId: string, locationId: string) =>
    ['stores', storeId, 'locations', locationId, 'publication'] as const,
  /** The trust rule's verdict on one location's GoWay place (ADR 0013). */
  locationPlaceLink: (storeId: string, locationId: string) =>
    ['stores', storeId, 'locations', locationId, 'place-link'] as const,
  /**
   * GoWay, read with the merchant's own session (ADR 0013). NOT under `stores`:
   * a place and an account's claims are the same answer whichever store asks.
   */
  goway: {
    place: (placeId: string, locale: string) => ['goway', 'place', placeId, locale] as const,
    address: (query: StructuredGeocodeQuery | null, locale: string) =>
      ['goway', 'address', query, locale] as const,
    search: (query: string, locale: string) => ['goway', 'search', query, locale] as const,
    /** Every claim query of one account — the prefix a new claim invalidates. */
    accountClaims: (oxyAccountId: string) => ['goway', 'claims', oxyAccountId] as const,
    placeClaims: (oxyAccountId: string, placeId: string) =>
      ['goway', 'claims', oxyAccountId, placeId] as const,
    hoursExceptions: (placeId: string) => ['goway', 'place', placeId, 'hours-exceptions'] as const,
  },
  channels: (storeId: string) => ['stores', storeId, 'channels'] as const,
  channelKeys: (storeId: string) => ['stores', storeId, 'channel-keys'] as const,
  /** The unified sales-channel surface (#87). */
  channelCatalog: (storeId: string) => ['stores', storeId, 'channel-catalog'] as const,
  channelSummary: (storeId: string) => ['stores', storeId, 'channel-summary'] as const,
  channelReadiness: (storeId: string) => ['stores', storeId, 'channel-readiness'] as const,
  channelAudit: (storeId: string) => ['stores', storeId, 'channel-audit'] as const,
  channelRuns: (storeId: string, connectionId: string) =>
    ['stores', storeId, 'channels', connectionId, 'runs'] as const,
  /** WHICH records one run refused, and why (#303) — fetched only on demand. */
  channelRunRecordFailures: (storeId: string, connectionId: string, runId: string) =>
    ['stores', storeId, 'channels', connectionId, 'runs', runId, 'record-failures'] as const,
  channelReconciliation: (storeId: string, connectionId: string) =>
    ['stores', storeId, 'channels', connectionId, 'reconciliation'] as const,
  /** The platform's own collections/categories and the stored mapping's health (#376). */
  channelCollections: (storeId: string, connectionId: string) =>
    ['stores', storeId, 'channels', connectionId, 'collections'] as const,
  channelOnboarding: (storeId: string) => ['stores', storeId, 'channel-onboarding'] as const,
  channelOnboardingSession: (storeId: string, sessionId: string) =>
    ['stores', storeId, 'channel-onboarding', sessionId] as const,
  /** The store's product feeds (#63), which #87 gives screens. */
  feeds: (storeId: string) => ['stores', storeId, 'feeds'] as const,
  feed: (storeId: string, configurationId: string) =>
    ['stores', storeId, 'feeds', configurationId] as const,
  feedStatus: (storeId: string, configurationId: string) =>
    ['stores', storeId, 'feeds', configurationId, 'status'] as const,
  feedReports: (storeId: string, configurationId: string) =>
    ['stores', storeId, 'feeds', configurationId, 'reports'] as const,
  /**
   * The catalog-authoring schema surface (#367 step 10).
   *
   * NOT under `stores`, deliberately: `/catalog-authoring/*` is authenticated
   * and not store-scoped, because a category list, a product-type list and a
   * composed schema are the same answer for every member of every store. Keying
   * them per store would hold one cache entry per store for an answer that does
   * not vary by one.
   */
  authoring: {
    availability: (locale: string) => ['catalog-authoring', 'availability', locale] as const,
    categories: (parentId: string | null, locale: string) =>
      ['catalog-authoring', 'categories', { parentId, locale }] as const,
    productTypes: (categoryId: string, locale: string) =>
      ['catalog-authoring', 'product-types', { categoryId, locale }] as const,
    schema: (
      productTypeKey: string,
      categoryId: string,
      market: string,
      locale: string,
      version: number | null,
    ) =>
      [
        'catalog-authoring',
        'schemas',
        { productTypeKey, categoryId, market, locale, version },
      ] as const,
    canonicalSearch: (query: string, kind: string, canonicalProductId: string | null) =>
      ['catalog-authoring', 'canonical-search', { query, kind, canonicalProductId }] as const,
  },
  /** A store's authoring DRAFTS — store-scoped, unlike the schema surface. */
  productDrafts: {
    list: (storeId: string, status: string) =>
      ['stores', storeId, 'product-drafts', { status }] as const,
    detail: (storeId: string, draftId: string) =>
      ['stores', storeId, 'product-drafts', draftId] as const,
    upgrade: (storeId: string, draftId: string) =>
      ['stores', storeId, 'product-drafts', draftId, 'upgrade'] as const,
  },
  customers: {
    list: (storeId: string, page: number, search: string) =>
      ['stores', storeId, 'customers', { page, search }] as const,
    detail: (storeId: string, id: string) => ['stores', storeId, 'customers', id] as const,
    orders: (storeId: string, id: string) =>
      ['stores', storeId, 'customers', id, 'orders'] as const,
  },
} as const;
