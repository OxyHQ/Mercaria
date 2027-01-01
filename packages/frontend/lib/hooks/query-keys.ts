import type {
  BuyerOrderView,
  DiscoveryScope,
  DiscoverySignal,
  ListingQuery,
  ReviewListFilters,
} from '@mercaria/shared-types';

export const queryKeys = {
  notifications: {
    all: ['notifications'] as const,
  },
  feed: {
    all: ['feed'] as const,
  },
  /**
   * The discovery feed — explore, category and deals, one contract with
   * three scopes
   * (`docs/superpowers/specs/2026-09-07-discovery-feed-design.md`).
   *
   * Keyed on the whole SCOPE object rather than a flat name: the `category`
   * branch carries a handle that is part of the request's identity, so two
   * different handles must land in two different cache entries the same way
   * `root` and `deals` already do not share one.
   */
  discovery: {
    feed: (scope: DiscoveryScope) => ['discovery', 'feed', scope] as const,
    /** The `/categories/:handle/s/:signal` offset-paged listing for one signal. */
    signalPage: (scope: DiscoveryScope, signal: DiscoverySignal) =>
      ['discovery', 'signalPage', scope, signal] as const,
  },
  /**
   * Natural-language search (#95). The RESULTS key carries the filters, so
   * removing a chip is a new key and therefore a new fetch — which is what
   * makes editing an interpretation re-run the search without re-parsing it.
   */
  searchIntent: {
    all: ['search-intent'] as const,
    results: (term: string, filters: unknown) =>
      ['search-intent', 'results', term, filters] as const,
  },
  cart: {
    all: ['cart'] as const,
    /**
     * The guest→Oxy merge (#104). A separate key so React Query's own
     * once-per-`enabled`-transition semantics can stand in for the sign-in
     * effect that would otherwise watch the auth state.
     */
    merge: ['cart', 'merge'] as const,
  },
  addresses: {
    all: ['addresses'] as const,
  },
  /** Notice and action (DSA Art. 16, 17, 20). */
  notices: {
    status: (reference: string) => ['notices', 'status', reference] as const,
    statements: ['seller', 'statements'] as const,
  },
  /** The signed-in seller's trader / private declaration, trader profile and product-safety facts (DSA Art. 30-31). */
  sellerCompliance: {
    all: ['seller', 'compliance'] as const,
    declarations: ['seller', 'compliance', 'declarations'] as const,
    listings: ['seller', 'compliance', 'listings'] as const,
    safety: (listingId: string) => ['seller', 'compliance', 'safety', listingId] as const,
  },
  /** The signed-in seller's DAC7 tax information (masked) and yearly totals (Directive 2021/514). */
  dac7: {
    status: ['seller', 'dac7'] as const,
    year: (year: number) => ['seller', 'dac7', 'year', year] as const,
  },
  /** The signed-in P2P seller's own Peable payment account. */
  sellerPayments: {
    all: ['seller', 'payments'] as const,
    /** The marketplace fee terms the seller's card sales are charged under (ADR 0018 D3). */
    feeSchedule: ['seller', 'fees', 'schedule'] as const,
  },
  /**
   * Price alerts (#79).
   *
   * `suggestion` is keyed on the product AND the currency, because the same
   * product priced in two currencies is two different answers and a shared key
   * would show a buyer a target in a currency they did not ask for.
   */
  priceAlerts: {
    all: ['price-alerts'] as const,
    forProduct: (canonicalProductId: string) =>
      ['price-alerts', 'product', canonicalProductId] as const,
    suggestion: (canonicalProductId: string, currency: string) =>
      ['price-alerts', 'suggestion', canonicalProductId, currency] as const,
  },
  /**
   * Saved shopping agents (#97).
   *
   * `detail` and `findings` sit UNDER the `all` prefix rather than beside it,
   * because every write in the domain changes both — pausing an agent changes
   * its row, and asking for one look appends to its timeline — so one
   * invalidation of the prefix is the whole story. Two sibling namespaces would
   * make a pause leave a stale timeline open on screen.
   */
  shoppingAgents: {
    all: ['shopping-agents'] as const,
    detail: (agentId: string) => ['shopping-agents', 'detail', agentId] as const,
    findings: (agentId: string) => ['shopping-agents', 'findings', agentId] as const,
  },
  /**
   * The guest order PORTAL (#108). Its own namespace rather than a branch of
   * `orders`, because the two are reached with different credentials and a
   * shared key would let a sign-out clear one buyer's cache and not the other's.
   */
  guestPortal: {
    all: ['guest-portal'] as const,
    session: ['guest-portal', 'session'] as const,
    view: (checkoutGroupId: string) => ['guest-portal', 'view', checkoutGroupId] as const,
    status: (checkoutGroupId: string) => ['guest-portal', 'status', checkoutGroupId] as const,
  },
  /**
   * Claiming a guest checkout group into an Oxy account (#109).
   *
   * Its own namespace beside `guestPortal` rather than a key inside it, for the
   * reason the two credential stores are separate: a claim REMOVES the portal
   * session, so a successful claim clears both — and one shared namespace would
   * make "forget the portal" and "forget the claim preview" the same call, when
   * only the first is true on a sign-out.
   */
  guestClaim: {
    all: ['guest-claim'] as const,
    preview: (checkoutGroupId: string) => ['guest-claim', 'preview', checkoutGroupId] as const,
  },
  orders: {
    all: ['orders'] as const,
    list: (page: number, view: BuyerOrderView, userId: string) =>
      ['orders', 'list', userId, view, page] as const,
    detail: (id: string) => ['orders', 'detail', id] as const,
  },
  stores: {
    detail: (handle: string) => ['stores', handle] as const,
    collections: (handle: string) => ['stores', handle, 'collections'] as const,
    /** The store's own merchandising: what its page applies right now. */
    merchandising: (handle: string) => ['stores', handle, 'merchandising'] as const,
    merchandisedPage: (
      handle: string,
      collectionId: string | undefined,
      page: number,
      limit: number,
    ) => ['stores', handle, 'merchandising', 'page', { collectionId, page, limit }] as const,
    listingsByIds: (handle: string, ids: readonly string[]) =>
      ['stores', handle, 'listings-by-ids', ids] as const,
    collection: (handle: string, collectionHandle: string) =>
      ['stores', handle, 'collections', collectionHandle] as const,
    reviews: (handle: string, page: number, limit = 20, query = '') =>
      ['stores', handle, 'reviews', page, { limit, query }] as const,
    // Keyed on the store ID, not the handle like its siblings: the follow
    // target is identified by the immutable id (see `lib/follow-graph.ts`).
    followTarget: (storeId: string) => ['stores', 'follow-target', storeId] as const,
  },
  /**
   * The store page's "Visit us" section: the store's shop fronts (Mercaria's
   * public surface) and each one's GoWay place and photos (GoWay's). A place
   * is keyed on its locale too, because its display name is resolved in it.
   */
  visitUs: {
    locations: (storeId: string) => ['visit-us', 'locations', storeId] as const,
    place: (placeId: string, locale: string) => ['visit-us', 'place', placeId, locale] as const,
    photos: (placeId: string) => ['visit-us', 'photos', placeId] as const,
  },
  /**
   * The PUBLIC P2P seller profile (#92). Keyed on the Oxy account id, which is
   * the seller's whole identity here — there is no Mercaria-local seller key to
   * file this under, and inventing one is exactly what #26 refuses.
   *
   * `followTarget` sits beside its `stores` twin rather than under a shared
   * "follow" key, because the two resolve DIFFERENT kinds against different URI
   * spaces and a shared key would invite one call site to reuse the other's
   * cached id.
   */
  sellers: {
    profile: (oxyUserId: string) => ['sellers', oxyUserId] as const,
    listings: (oxyUserId: string) => ['sellers', oxyUserId, 'listings'] as const,
    followTarget: (oxyUserId: string) => ['sellers', 'follow-target', oxyUserId] as const,
  },
  listings: {
    list: (query: ListingQuery & { page?: number; limit?: number }) => ['listings', query] as const,
    detail: (id: string) => ['listings', id] as const,
    reviews: (id: string, page: number, limit = 12, query = '') =>
      ['listings', id, 'reviews', page, { limit, query }] as const,
    infiniteReviews: (id: string, limit: number, filters: ReviewListFilters) =>
      ['listings', id, 'reviews', 'infinite', { limit, ...filters }] as const,
  },
  /**
   * Saves (#80). Filed under their own key rather than under `listings`,
   * because a canonical PRODUCT save is not a fact about any one listing —
   * exactly the reasoning `reviews` records one block down — and because the
   * merged saved list spans both kinds, so an invalidation of either has to
   * reach it.
   *
   * `savedItems` is a prefix key with no page in it: the list is keyset-
   * paginated through `useInfiniteQuery`, which holds its pages under this one
   * entry, so a save or an un-save invalidates the whole list in one call.
   */
  saves: {
    all: ['saves'] as const,
    productContext: (productId: string) => ['saves', 'product', productId] as const,
    savedItems: ['saved-items'] as const,
    /** The two-button context of one listing page. */
    listingContext: (listingId: string) => ['saves', 'listing', listingId] as const,
  },
  /**
   * Private watchlists (#81), and the BASKET is a key of its own beside the
   * list it belongs to.
   *
   * Two keys rather than one query returning both, because they fail
   * independently: opening a list reads two tables, while pricing it runs an
   * offer comparison per item. A single key would put a failing comparison into
   * the same error state as the list and take the editing with it, which is
   * exactly what #81 acceptance 7 forbids.
   */
  watchlists: {
    all: ['watchlists'] as const,
    detail: (watchlistId: string) => ['watchlists', 'detail', watchlistId] as const,
    basket: (watchlistId: string) => ['watchlists', 'basket', watchlistId] as const,
    snapshots: (watchlistId: string) => ['watchlists', 'snapshots', watchlistId] as const,
  },
  /**
   * The SCOPED review reads (#76). Deliberately keyed under `reviews` rather
   * than under `listings`/`stores`: a product review is not a fact about any
   * one listing, and a merchant review is not a fact about any one store —
   * filing them under an entity key would make an invalidation of that entity
   * silently drop a rating that belongs to a different target.
   *
   * Each scope has an `…All` prefix key so a write can invalidate every PAGE of
   * a target in one call; the per-page keys are separate cache entries, as they
   * are for the legacy reads.
   */
  reviews: {
    media: (scope: 'product' | 'p2p_listing', id: string, limit: number) =>
      scope === 'product'
        ? (['reviews', 'product', id, 'media', { limit }] as const)
        : (['listings', id, 'reviews', 'media', { limit }] as const),
    helpfulnessAll: (userId: string) => ['review-helpfulness', userId] as const,
    helpfulness: (userId: string, ids: string[]) => ['review-helpfulness', userId, ids] as const,
    productAll: (canonicalProductId: string) => ['reviews', 'product', canonicalProductId] as const,
    product: (canonicalProductId: string, page: number, limit = 12, query = '') =>
      ['reviews', 'product', canonicalProductId, page, { limit, query }] as const,
    productInfinite: (canonicalProductId: string, limit: number, filters: ReviewListFilters) =>
      ['reviews', 'product', canonicalProductId, 'infinite', { limit, ...filters }] as const,
    merchantAll: (merchantId: string) => ['reviews', 'merchant', merchantId] as const,
    merchant: (merchantId: string, page: number, limit = 12, query = '') =>
      ['reviews', 'merchant', merchantId, page, { limit, query }] as const,
    eligibilities: (userId: string) => ['reviews', 'eligibilities', userId] as const,
  },
  /**
   * The canonical product page (#71). Its own namespace rather than a branch of
   * `listings`, because the two are different things: a listing is one seller's
   * item and a canonical product is the model every seller's item resolves to,
   * and an invalidation of one must not drop the other.
   *
   * The PARAMS are in the key — the variant especially. A variant-scoped page is
   * a different server read whose comparison cannot contain another
   * configuration's offer, so filtering one cached product-wide answer down
   * would show the wrong price for as long as a refetch took.
   */
  productPage: {
    detail: (handle: string, params: Readonly<Record<string, string | number | undefined>>) =>
      ['product-page', handle, params] as const,
    priceHistory: (canonicalProductId: string, segment: string, currency: string) =>
      ['product-page', canonicalProductId, 'price-history', segment, currency] as const,
  },
  /**
   * The merchant page and its two browses (#73).
   *
   * The browse keys carry the whole parameter object, because a cursor is only
   * meaningful inside the scope and filters it was minted under — keying a
   * channel-scoped page under the merchant's plain key would let a stale cursor
   * from one scope be replayed into another.
   */
  merchants: {
    page: (idOrSlug: string) => ['merchants', 'page', idOrSlug] as const,
    catalog: (idOrSlug: string, params: unknown) =>
      ['merchants', 'catalog', idOrSlug, params] as const,
    offers: (idOrSlug: string, params: unknown) =>
      ['merchants', 'offers', idOrSlug, params] as const,
  },
  /**
   * The caller's own merchant claims (#83), and the one-time challenge
   * instructions per claim. The instructions are the only copy of the token the
   * client ever holds, so they live in this in-memory cache and nowhere else.
   */
  merchantClaims: {
    mine: ['merchant-claims', 'mine'] as const,
    challenge: (claimId: string) => ['merchant-claims', 'challenge', claimId] as const,
  },
  /**
   * Grounded comparison and basket plans (#96).
   *
   * The whole REQUEST is in the key, because every field of it changes the
   * answer: a different currency is a different set of converted prices, a
   * different channel policy is a different candidate set, and a different
   * objective is a different plan. A key that named only the products would
   * serve one shopper's constraints to another's screen.
   *
   * A basket plan is deliberately NOT persisted anywhere — see the api client's
   * header. What survives a navigation is the query cache's short window, and
   * acting on a plan revalidates it first.
   */
  comparison: {
    compare: (params: Readonly<Record<string, string | number | undefined>>) =>
      ['comparison', 'compare', params] as const,
    basket: (params: Readonly<Record<string, string | number | undefined>>) =>
      ['comparison', 'basket', params] as const,
  },
  /**
   * The composed brand and family PAGES (#72).
   *
   * Keyed under `catalogPages` rather than under a brand or product key: a
   * page is a COMPOSITION over four domains, so invalidating "the brand" would
   * not be the same act as invalidating this read, and filing it under one of
   * its inputs would make an unrelated invalidation drop it silently.
   *
   * The browse keys carry a serialized filter set, because two filter sets are
   * two different lists and a shared key would serve one under the other's
   * cursor.
   */
  catalogPages: {
    brand: (handle: string, market: string) => ['catalogPages', 'brand', handle, market] as const,
    brandProducts: (handle: string, filters: string) =>
      ['catalogPages', 'brand', handle, 'products', filters] as const,
    family: (handle: string, params: string) => ['catalogPages', 'family', handle, params] as const,
    familyProducts: (handle: string, filters: string) =>
      ['catalogPages', 'family', handle, 'products', filters] as const,
  },
  /**
   * The "Sell yours" flow (#91).
   *
   * The PREVIEW is keyed with its currency and market because those change what
   * the price guidance says — two sellers looking at one draft in two currencies
   * are asking two different questions and must not share a cache entry. The
   * `…Root` prefix is what a mutation invalidates, so a saved step drops every
   * currency's preview rather than only the one the screen happens to hold.
   */
  sellerDrafts: () => ['seller-drafts'] as const,
  sellerDraftPreviewRoot: (draftId: string) => ['seller-drafts', draftId] as const,
  sellerDraftPreview: (draftId: string, params?: { currency?: string; market?: string }) =>
    ['seller-drafts', draftId, params?.currency ?? '', params?.market ?? ''] as const,
  sellerMatchCandidates: (params: { identifier?: string; q?: string }) =>
    ['seller-drafts', 'candidates', params.identifier ?? '', params.q ?? ''] as const,
  /**
   * Nearby availability and its manual fallback (#93).
   *
   * The AVAILABILITY key carries a COARSE CELL and never a coordinate — the
   * caller passes `cellKey(origin)`, not `origin`. That is a privacy property
   * rather than a cache-tuning one: a React Query key is held in memory, is
   * serialized by every devtools panel and is exactly the kind of place a
   * precise position ends up being read out of. Two shoppers at opposite ends
   * of one district therefore share an entry, which is the same coarsening the
   * server applies to what it returns.
   *
   * `null` is the no-origin state and is a real key, so a screen that has not
   * been granted location does not silently share a cache entry with one that
   * has.
   */
  nearby: {
    all: ['nearby'] as const,
    availability: (subject: string, cell: string | null, locale: string) =>
      ['nearby', 'availability', subject, cell ?? '', locale] as const,
    places: (subject: string, term: string, locale: string) =>
      ['nearby', 'places', subject, term, locale] as const,
  },
  /**
   * An order's collection snapshot and its code (#93).
   *
   * Keyed on the ORDER and, for the guest path, on the checkout group whose
   * portal credential authorized the read — never on the credential itself. A
   * React Query key is held in memory and printed by every devtools panel, so a
   * key carrying a bearer token would put one on a screen somebody screenshots.
   *
   * Separate from `orders.detail` deliberately: the code is fetched by its own
   * call against its own authorized route, so it is never a field of a cached
   * order DTO that support tooling and logs forward on.
   */
  collection: {
    all: ['collection'] as const,
    byOrder: (orderId: string) => ['collection', 'order', orderId] as const,
    byGuestOrder: (checkoutGroupId: string, orderId: string) =>
      ['collection', 'guest', checkoutGroupId, orderId] as const,
  },
  /**
   * The referral partner's own dashboard (#147).
   *
   * NO key here carries a partner id, an owner id or an Oxy account id, and
   * that is not only privacy hygiene: the server resolves the owner from the
   * credential, so a key naming one would be a client-side idea of whose data
   * this is that could disagree with the server's. The performance key carries
   * the DIMENSION and the window because those are what the client actually
   * varies; a cache holding two partners' figures at once cannot arise, because
   * signing out clears the client.
   */
  referralPartner: {
    all: ['referral-partner'] as const,
    dashboard: ['referral-partner', 'dashboard'] as const,
    earnings: ['referral-partner', 'earnings'] as const,
    instruments: ['referral-partner', 'instruments'] as const,
    performance: (dimension: string, from: string, through: string) =>
      ['referral-partner', 'performance', dimension, from, through] as const,
  },
  /**
   * The BUYER's referral carrier (#143). `bind` is keyed by subject so each
   * subject that appears — a guest session, then an account — binds once.
   */
  referrals: {
    state: ['referrals', 'state'] as const,
    bind: (subject: string) => ['referrals', 'bind', subject] as const,
  },
  /**
   * The universal catalog surfaces the storefront reads (#367 workstream 9).
   *
   * Every key carries the DIMENSIONS the answer varies by, and the six of them
   * are separate for the reason `lib/catalog/context.ts` keeps them separate: a
   * navigation tree is published per `(market, locale, surface)`, so a key
   * naming only the locale would serve Germany's menu to a Spanish shopper in
   * Spain the moment they switched reading language.
   *
   * `navigation` carries no `source` discriminant even though the answer does.
   * Which endpoint replied is a property of the DEPLOYMENT, not of the request,
   * and putting it in the key would give the taxonomy-v2 answer and its parity
   * fallback two cache entries that can never both be right.
   */
  catalog: {
    all: ['catalog'] as const,
    navigation: (market: string, locale: string, surface: string) =>
      ['catalog', 'navigation', market, locale, surface] as const,
    facets: (scope: string, selection: string, locale: string, currency: string) =>
      ['catalog', 'facets', scope, selection, locale, currency] as const,
    attributeDefinitions: (categoryId: string) =>
      ['catalog', 'attribute-definitions', categoryId] as const,
    attributeValues: (entityKind: string, entityId: string) =>
      ['catalog', 'attribute-values', entityKind, entityId] as const,
    /**
     * `GET /seo/resolve`. Keyed on the PATH and nothing else: the answer is a
     * property of the address, and the endpoint takes no other input.
     */
    seoPath: (path: string) => ['catalog', 'seo', path] as const,
    priceTracker: ['catalog', 'price-tracker'] as const,
    directory: (kind: string) => ['catalog', 'directory', kind] as const,
    secondHand: (category: string) => ['catalog', 'second-hand', category] as const,
    /**
     * `GET /compatibility/fitments`, keyed on the whole SUBJECT LIST.
     *
     * One entry per set of subjects rather than per subject, because the cached
     * unit is the composed answer — a product's own statements plus the ones about
     * the configuration in view belong in one list. The subjects arrive already
     * namespaced (`product:` / `variant:`), so a product id and a variant id that
     * happened to share a value cannot collide into one key.
     */
    partFitments: (subjects: readonly string[]) =>
      ['catalog', 'part-fitments', ...subjects] as const,
  },
  /**
   * GoWay forward geocoding for a place picker, keyed on the debounced TERM
   * and the reader's locale. The entry is collected as soon as no picker reads
   * it (`gcTime: 0` in `usePlaceSearch`): an address someone typed is
   * transient request data, never a warm cache.
   */
  placeSearch: (term: string, locale: string) => ['place-search', term, locale] as const,
} as const;
