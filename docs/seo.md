# Public routing and SEO (#75)

What a public Mercaria URL IS, which URL is canonical for a thing, whether that
thing may be indexed, and exactly which facts a crawler is told about it.

Code: `services/seo/` (11 modules), `db/seo/seoRepository.ts`,
`controllers/seo.controller.ts` + `controllers/internal-seo.controller.ts`,
`routes/seo.ts` + `routes/internal-seo.ts`, `middleware/seo-schemas.ts`,
`@mercaria/shared-types` `seo.ts`, and the storefront's
`public/_worker.js`, `public/robots.txt` and `wrangler.jsonc`.

Binding dependencies: #56's canonical identity, #71's composed product page,
#90's condition taxonomy, #62's source rights, #92's seller-visibility rule,
#37/#67's outbound redirect (`/out/`, disallowed below).

**NO new tables and NO migration.** #61 measured the canonical graph at a
million offers and adopted no projection; a sitemap is a keyset scan over rows
that already exist, and every metadata fact is composed at request time from the
same read the page renders.

---

## The five rules the types hold

1. **A slug is presentation; identity is an id.** Every entity route resolves an
   id first and states the canonical spelling afterwards. `SeoRouteIdentity` has
   no `slug` member — a route addressable only by its current spelling is a
   route that breaks when the spelling changes.
2. **A page that is not indexable carries NO structured data.** Structured data
   is an indexing signal; attaching one to a page the policy withdrew asks for
   the outcome the policy exists to prevent. `SeoDocument.structuredData` is
   empty whenever `indexable` is false, over every route.
3. **An external offer has no Mercaria URL to be purchased at.**
   `SeoOfferCheckout` is a two-branch union and only `mercaria` carries a `url`.
   There is nothing an emitter could put in `offers.url` for an offer whose
   checkout happens elsewhere.
4. **Unknown is never zero and never a soft yes.** `SeoOfferPrice` and
   `SeoOfferAvailability` have no value on their unknown branch, so an unpriced
   offer cannot enter an `AggregateOffer` and an offer whose stock nobody
   published cannot be emitted as `InStock`.
5. **A tracking parameter can never reach a canonical URL.**
   `SEO_CANONICAL_QUERY_KINDS` and `SEO_NON_CANONICAL_QUERY_KINDS` are DISJOINT
   tuples and the canonical builder accepts only the first.

## The route registry

`services/seo/routes.ts` is the ONE place a public path is spelled. Seventeen
patterns, each with its identity scheme, its availability, the expo-router
screen that renders it and its sitemap collection.

| Route | Pattern | Identity | Today | Sitemap |
|---|---|---|---|---|
| `home` | `/` | — | live | — |
| `canonical_product` | `/p/:handle` | id or slug | live | `products` |
| `legacy_listing` | `/products/:id` | id | live | — |
| `native_store` | `/stores/:handle` | handle | live | — |
| `native_store_legacy` | `/m/:handle` | handle | redirect only | — |
| `seller` | `/sellers/:oxyUserId` | id | live | — |
| `brand` | `/brands/:handle` | id or slug | live | `brands` |
| `product_family` | `/families/:handle` | id or slug | live | — |
| `merchant` | `/merchants/:handle` | id or slug | live | `merchants` |
| `category_browse` | `/categories/:handle` | id or slug | live | `categories` |
| `category_index` | `/categories` | — | live | — |
| `deals` | `/deals` | — | live | — |
| `price_tracker` | `/price-tracker` | — | live | — |
| `brand_index` | `/brands` | — | live | — |
| `store_index` | `/stores` | — | live | — |
| `second_hand` | `/second-hand` | — | live | — |
| `second_hand_category` | `/second-hand/:handle` | handle | live | — |

**`availability` is the honesty column.** A `planned` pattern is recorded and
reserved and is never indexable, never in a sitemap and never served metadata:
emitting a title and a canonical tag for an address that renders "This screen
does not exist" is worse than emitting nothing.

`seo-routes.test.ts` is the gate and it **fails in three directions**: a `live`
route with no screen file; a screen file that no row mentions and no explicit
not-applicable list excuses; and a `planned` route whose screen HAS shipped.
The third fires on somebody else's pull request, and that is intended — #72 and
#73 flip two fields, and `product-page-isolation.test.ts` already sets the
precedent by asserting those routes do not resolve today.

Product FAMILIES are deliberately not a fifth sitemap collection: the issue
names four, a family page is reached from its brand's, and a collection nobody
asked for is a crawl budget nobody costed.

### The merchant page

`/merchants/:handle` went live when #73 landed, and the registry gate is what
forced the flip rather than leaving the page unindexable in silence.

It resolves through `getMerchantPublic` — the same read the screen's own API
call makes — which already answers both identity questions: it refuses a
suppressed merchant outright, and it reports `redirectedFrom` when the handle
was a merge tombstone, so the 301 is composed from the read rather than from a
second walk of the merge chain.

A merchant page is judged by its CATALOGUE (`assessCatalogueContent` over #57's
offer rollup), not by `assessVisibleContent`: it has no description worth
indexing on its own and no image at all — a `Merchant` row carries no logo, and
#55's verified relationships are what put a mark on a page. It emits an
`Organization` node and no offers: a shopper buys on the PRODUCT page, and
attaching a price here would put it on the wrong subject.

## Redirects, and why the graph cannot loop

Two kinds. A **route** redirect is a pure path rewrite (`/m/:handle` →
`/stores/:handle`) carrying the same segment to the same entity. An **identity**
redirect is a fact about a row: a merged canonical product answers with its
winner (`merged`), and an address that named a product by its id answers with
its slug (`canonical_spelling`).

**The loop proof is structural, not a counter.** Every route rule's TARGET is
asserted at MODULE LOAD to be a route with no rule of its own, so the rule graph
has depth one and no traversal can revisit a node. `assertRedirectTerminates` is
the second half: an identity redirect whose destination would itself redirect is
refused rather than served, so a crawler is never handed a chain to walk.

There is deliberately **no `query_normalized` redirect**. Stripping
`?utm_source=` with a 301 destroys the attribution the landing page is about to
read, which is the other half of #75 legacy rule 6. The canonical TAG
consolidates the address; the parameter reaches the page.

### Legacy listings do NOT redirect — the decision #75 asked for

The issue asks whether a listing with a confident canonical mapping should
redirect to the canonical product or render a compatibility page. **It renders,
and points `rel=canonical` at the product.**

Legacy rule 5 forbids sending a historical order link to a different live
product or seller, and a canonical product page shows every seller of that
model — so redirecting sends somebody looking at what they bought to a page
dominated by other people's offers. The mapping comes from
`findCanonicalProductIdForListing`, which resolves only when EVERY barcoded
variant resolves to the SAME canonical product; it is the same gate
`Listing.canonicalProductId` uses, so the page and its canonical tag answer one
question. An unmatched or unique P2P listing keeps a self-canonical.

## The indexability policy

`decideIndexability` is one deterministic function over TEN stated inputs, none
optional — a caller that has not decided whether the locale is complete cannot
omit the answer and get a soft yes. Every input is a STRING discriminant, because
this backend compiles with `strictNullChecks` off and TypeScript does not narrow
a union on a boolean-literal discriminant.

The order is load-bearing and matches `SEO_NON_INDEXABLE_REASONS`: mechanical
refusals, then identity, then rights, then content. An operator reading
`thin_content` therefore knows the page is live, canonical, clear of moderation
and permitted by its sources.

**The reason is operator-facing and only operator-facing.** A crawler is told
`noindex` and nothing else — a refusal spanning several conditions gets one
answer, or a client can vary one input at a time and read the switchboard out of
the catalogue. It is served from `/internal/seo` (below), which is what stops
the reason being a value nobody reads.

Two inputs have no live producer today and are exercised directly in the tests:
`locale` (Mercaria publishes one locale and has no localized route) and
`filterUniqueness` (no filtered browse page exists). They are asked rather than
assumed, so the day either ships there is one place to answer it.

**What the policy does NOT decide** is whether a page's canonical URL is its
own. A legacy listing that maps to a canonical product is indexable AND points
`rel=canonical` at the product: that is how consolidation works, and `noindex`
beside a cross-page canonical is a contradiction search engines resolve by
ignoring one of them.

## Demo, preview and test inventory (M1)

**One durable flag, `is_demo`, on `stores`, `listings` and `canonical_products`**
(migration `seo_demo_inventory_flag`, `pre`). It is the tenth policy input
(`inventory: 'real' | 'demo'`) and the reason `demo_inventory`, evaluated right
after moderation and before the source rights and content: a demo entity is not a
thin page, it is not a page search engines are owed.

What a flagged entity loses, and where that is decided:

| Surface | How |
|---|---|
| Page robots | `decideIndexability` → `noindex,follow`, and no structured data (rule 2). A demo legacy listing is self-canonical even when it maps to a real product: `noindex` beside a cross-page canonical is a contradiction. |
| Sitemaps | `SeoSitemapCandidateRow.isDemo` feeds the SAME policy call. |
| Hub counts | `countActiveListingsInCategories` ignores demo listings, so a shelf of previews is not a shelf. |
| JSON-LD on a real product | `findDemoOfferIds` drops offers projected from a demo listing or a demo store before the facts are built. |
| Price history | `recordOfferPriceObservation` writes nothing for an offer of a demo listing (counted as `refused`). |
| Feeds | Every feed reads the listing through `listingIsDemoExpression` (`db/catalog/demoInventoryRepository.ts`), the one SQL definition. |

A listing is demo when `listings.is_demo` OR its store's `stores.is_demo`, read at
query time, so flagging a store also withdraws a listing created after the flag.
Flagging does NOT delete or hide the entity from a shopper already on its page;
removal is a separate, owner-confirmed act.

The migration backfills from KNOWN data only: listings tagged `oxy-preview` (The
Oxy Store's illustrative catalogue) and the storefront named "Acme Supply Co."
(integration-test data). Nothing infers the flag from description text at read
time.

**Offers carry their own currency.** A `SeoVisibleOffer` price is the amount and
currency the SELLER published (`offer.price`), not the converted comparison price,
so the visible price, the JSON-LD `Offer` and a feed line name the same amount.
`AggregateOffer` bounds exist only when every priced offer shares one currency;
a mixed-currency product emits its offers one by one.

## Rendered metadata, and why the backend renders the markup

The Cloudflare Worker assembles the HTML, but it is plain JavaScript with no
type-checker and no test runner in this repository. So every decision that can
be got wrong — which tags, which order, what is escaped, whether a `noindex`
page carries structured data — is made in `services/seo/head.ts`, and the worker
performs ONE string splice it is scanned for.

That is also what makes the no-JavaScript render check real:
`seo-no-js-render.test.ts` imports the worker's own `injectSeoHead`, drives it
over the API's own `<head>` fragment, against a shell built from the
storefront's own `app/+html.tsx`, and reads the metadata out of the result as
TEXT with nothing executed.

`GET /seo/resolve?path=…` always answers **200**, whatever the outcome, because
the outcome is data the edge acts on:

| Outcome | The worker does |
|---|---|
| `document` | Splices the head into the shell, 200 |
| `redirect` | 301 (or 308) to the location, without fetching the page |
| `not_found` | Serves the shell with status **404** |
| `no_document` | Serves the shell UNCHANGED |

`no_document` rather than `not_found` for an unregistered path is what keeps the
rollout safe: `/cart`, `/checkout` and `/settings/general` are real screens this
domain publishes no metadata for, and answering `not_found` for them would serve
every one with a 404.

A **seller profile** answers `no_document` permanently. #92 derives its
visibility per request from Oxy's own privacy and trust state; a title composed
here would either duplicate that decision or outlive it, and a search result for
an account that later goes private is not something a later read can withdraw.

**Locale alternates are always empty.** Mercaria publishes one locale and has no
localized route, so there is no second URL an `hreflang` could point at.
Rendered-metadata rule 3 asks for alternates "when real localized content
exists", and a self-referential alternate for a locale nobody translated is the
failure that rule is written against.

## The server-rendered body (M2)

Enabling the metadata alone left `#root` empty on every catalogue URL: a correct
title above a blank page. `GET /seo/resolve` now also carries the page's VISIBLE
CONTENT (`SeoDocument.bodyHtml`, built by `services/seo/body.ts`) from the same
`SeoVisibleFacts` as the head and the JSON-LD:

- one `<h1>`, breadcrumbs as real `<a href>` links, the description, images with
  alt text, brand and identifiers, the offer table, and any
  `SeoBodySection` (hub link lists, price history, related products);
- the price in the offer table is the exact string the JSON-LD emits
  (`formatSchemaPrice` + the offer's own currency), so "every JSON-LD price equals
  a visible price" is one formatter;
- every string is escaped and links are accepted only as absolute paths on this
  origin (`seo-body.test.ts` carries a hostile fixture);
- `seo-body.test.ts` is TOTAL over `PublicRouteId`: a route added without a body
  fails the build, and `seo-resolve.realdb.test.ts` drives the real resolver
  against Postgres (indexable real listing with body, demo noindex, shop judged by
  stock, 404 for an address naming nothing).

The Worker splices it inside `#root` (`injectSeoBody`), the home page's pattern.
It is hidden by one CSS rule only while JavaScript runs and is never removed for a
crawler, so both readers are shown the same facts; the app draws them too.

**Client navigation.** The Worker's head is for the FIRST load. Every tag the API
renders carries `data-rh="true"`, the attribute `expo-router/head` manages, and
the product, listing, store and merchant screens render `CatalogHead`, which asks
`/seo/resolve` for the page the shopper is now on. So the canonical link, robots
directive, sharing card and JSON-LD are replaced on navigation and removed by a
page with no head, instead of the first page's staying for the session.

**When the API fails.** The Worker tells three answers apart: a parsed outcome; a
404 (`SEO_ROUTES_ENABLED` off, the rollback lever, so the storefront is served as
before); and a failure (5xx, timeout, bad JSON). For a catalogue path
(`/p`, `/products`, `/stores`, `/merchants`, `/brands`, `/categories`,
`/families`) a failure serves the last good rendering of the SAME page
(`caches.default`, 7 days, `X-Seo-Cache: stale`) or a **503 with `Retry-After`** —
never a 200 empty shell. A failed sitemap or `robots.txt` fetch serves the last
known good copy too; a failed sitemap INDEX with no copy is a 503 (not the one-URL
static file, which is only the floor for `SEO_ROUTES_ENABLED` off).

**Defaults.** `SEO_ROUTES_ENABLED` now defaults `true` and `SEO_INDEXING_MODE`
`on`. The home page is always indexable (it is not catalogue inventory and the
static page is already `index`), so no lever position can noindex the front page.
A page whose entity has no prose gets a specific description built from its name
and real count (`descriptions.ts`). A native shop is judged by its real, non-demo
active listings rather than by its description and logo.

## Product pages, recorded history and the price tracker (M3)

`/p/:handle` is composed from real catalogue data and nothing else:

- **Title and snippet.** `{Brand} {Product}: prices and price history | Mercaria`
  while there is a CURRENT priced offer, `{Product}: details and sellers |
  Mercaria` when there is none (`product-copy.ts`). The title never carries a
  price; the snippet states one only from a current, priced, non-stale offer, so
  it is regenerated whenever a price moves. Across two currencies it states no
  range.
- **Offers** are grouped by condition and listed with seller (linked to its
  hub), condition, item price, the seller's currency, shipping (`Unknown` when
  nobody published it — never "free"), availability and the date last checked. A
  STALE offer (past its freshness warning) is shown as "Last seen {date} (not
  current)" and is in no JSON-LD node and no bound.
- **JSON-LD** prices are the seller's own amount and currency; `AggregateOffer`
  bounds exist only for one currency. Specifications become `additionalProperty`.
  `shippingDetails` and `hasMerchantReturnPolicy` are not emitted (no offer
  carries the destination or a policy Mercaria can state in that vocabulary).
- **Price history** (`#price-history`) reads the immutable observations LIVE with
  the same `derivePointsForScope` the rebuild and `GET /price-history` use, for
  the last 90 days, at most 30 daily points per condition group, measure
  `lowest_item_price`. It never writes (`readPriceHistory` creates a series on a
  miss). Only recorded points are shown: no interpolation, no invented start, no
  `compareAtPrice`; lowest/highest/change come from the points shown, over a named
  period, and only for one currency. One point is one dated point; none says so.
  A failed read omits the section instead of claiming there is no history.
- **Variants.** `?variant=` canonicalizes to the PARENT product: a configuration
  has no distinct demand or content yet, so a self-canonical variant URL would
  be a thin duplicate. Approving a variant means adding `variant` back to the
  route's canonical parameters and to the sitemap together.
- **Lifecycle.** A merged product is a 301 to the survivor. A temporarily
  unavailable product keeps its 200 and its history. A DISCONTINUED product
  stays (indexable) while it has an offer or history in the window; past that it
  is **410** (`gone`), never a redirect to the home page.
- **Condition.** An open-data adapter that lists only new goods records its
  offers as `declared` `new` (no label) instead of `unknown` beside a label no
  ruleset reads; a retailer's free text still goes through #90's rulesets.

`/price-tracker` (`price_tracker`) explains tracking and lists the products with
recorded history and the REAL recent drops: one offer against itself in one
currency, neither observation anomalous, the later lower and the offer in stock,
over active non-demo products (`priceTrackerRepository.ts`). The screen reads
`GET /seo/price-tracker`, the same `readPriceTracker` the SEO document uses. It
is indexable only while at least two products are tracked. Personal alerts stay
at the private `/price-alerts`.

## Hubs and internal links (M4)

A hub IS its assortment, rendered as plain `<a href>` to canonical URLs
(`hubRepository.ts`, `hubs.ts`). Three rules hold every list: **real inventory
only** (demo products and every listing of a demo store are never listed),
**something to buy** (a product needs an ACTIVE offer, a listing must be
`active`), and **canonical URLs** (a listing attached to a canonical product is
not listed separately: its address is the product's).

| Page | Lists | Indexable from |
|---|---|---|
| `/categories/:handle` | subcategories, its products (descendants count), unattached listings | 3 entries |
| `/brands/:handle` | its products with an offer | 3 products |
| `/stores/:handle` | its main categories and real active listings | 2 listings |
| `/merchants/:handle` | the products it has an active offer for | 3 products |
| `/explore` | every published category, one level under its parent | 1 |
| `/brands`, `/stores` | only brands / shops that clear their own threshold | 1 entry |
| `/` | every top-level category, the hubs, a selection of real products | always |

The counts a page is judged by are the counts its sitemap row carries (a
grouped SQL count in `seoRepository.ts`), so a brand is never in a sitemap
while its page says `noindex`. **Hysteresis is not implemented**: the spec's
"index at 3, withdraw below 2" needs the previous verdict persisted, and this
domain owns no table; the threshold is a single number until that is decided
(see `HANDOFF.md`).

Hubs emit `CollectionPage` → `ItemList` (URLs and names only — the pages that
own the offers own the prices) and `BreadcrumbList`. Shops emit `OnlineStore`
with a stable `@id`.

**One URL per business.** A merchant that is a native Mercaria shop (a verified
`native_store_links` row) lives at `/stores/:handle`: `/merchants/:handle` answers
a 301 to it, its sitemap row is withdrawn, and a product's seller links go to
`/stores/:handle`. An external merchant with no native shop keeps
`/merchants/:handle`. A **closed** shop is **410**; a **suspended** one is
excluded at once and answers as though it did not exist. Private seller pages
(`/sellers/:oxyUserId`) carry `X-Robots-Tag: noindex` (crawlable, so the directive
is read) and publish no location or contact.

The home page keeps the Worker's own head and copy (`public/_seo.js`); the API
contributes a `sectionsOnly` body of crawlable links beside it, so the front page
links to every top-level category, `/explore`, `/brands`, `/stores`,
`/price-tracker`, `/deals` and a selection of real products. Its `<title>` now
includes price comparison ("Mercaria — compare prices, buy new and secondhand";
`WebSite.name` stays "Mercaria").

## Sitemaps, clean URLs and statuses (M5)

`/sitemap.xml` is the dynamic index over six collections, split by content type:

| Collection | Holds | `lastmod` |
|---|---|---|
| `/sitemaps/static/1.xml` | home, `/explore`, `/brands`, `/stores`, `/second-hand`, `/price-tracker` — each only while its own page is indexable | omitted |
| `/sitemaps/categories/N.xml` | published categories with ≥3 real entries beneath them (products with an active offer, and unattached listings, descendants included) | category `updated_at` |
| `/sitemaps/brands/N.xml` | active brands with ≥3 real products | reviewed/updated |
| `/sitemaps/products/N.xml` | the INDEXABLE canonical products, packed into consecutive chunks | see below |
| `/sitemaps/shops/N.xml` | ONE URL per business: a native shop at `/stores/:handle` (≥2 real listings), an external merchant at `/merchants/:slug` only when it is not a native shop | newest live listing / reviewed |
| `/sitemaps/listings/N.xml` | live, self-canonical listings (second-hand, or attached to no product) with a photo, ≥60 chars and a price; 5,000 per page, cached 300 s | `updated_at` |

Membership is the SAME `decideIndexability` call the page's `robots` uses, over
the SAME counts (grouped SQL in `seoRepository.ts`), so a sitemap never names a
page whose own head says `noindex`. `/deals` is not listed (whether it has a real
deal is a discovery-feed read this collection does not make); it is linked from
the home page.

**Category hubs are judged on what is really under them, and only that.** A hub is
indexable from three real entries; links to subcategories do NOT count (a parent of
four empty shelves is four links to empty pages), and only the subcategories that
hold a real product are linked and named in the description. Products reach a
category because `reference_products` shelves them when it mints and the
`product_categories` backfill stage shelves the ones minted before
(`docs/backfill.md` rule 12; the mint sites used to write `categoryId: null`, so no
hub had a product). The app's category shelf reads the same `canonical_products.
category_id`, so the page a crawler gets and the one a shopper sees list the same
products. Sources whose products have no shelf in the taxonomy (trading cards,
games, fuel) stay unfiled; a new shelf for them is a taxonomy decision, not a
mapping one.

**Chunks are packed from the FILTERED set.** Chunk N of a collection is the Nth
slice of what the policy keeps, never a slice of the candidates with the policy
applied afterwards — that was the bug that published `/sitemaps/products/2.xml` and
`6.xml` as empty `<urlset>`s and listed only a fraction of the indexable products.
For products the filter is SQL (`indexableProductWhere`: the rollout scope, active,
not demo, no withholding source, sufficient content), so the count and the
`OFFSET`/`LIMIT` are exact without reading every row; `classifySitemapRows` still
runs over each page as the authority and logs any row the SQL admitted and the
policy refused (`seo-sitemap-packing.realdb.test.ts` pins that the two agree). The
smaller collections (categories, brands, shops, listings) are walked in full, once
per cache lifetime, and sliced. The **index names a child only after generating it
and finding a URL in it**, so it lists exactly the files that exist and are worth
fetching; a child that fails to generate fails the index. Any generation failure is
a **503 with `Retry-After`** from the API (never a 404, whatever the error says),
which the Worker turns into the last good copy or its own 503; a 404 is sent only
for a page past the end.

**Product `lastmod`** is the latest of: created, operator-reviewed, a field that
actually changed, an active image change, an offer first seen or retired, and a
price-history observation whose change reasons include `initial`, `price`,
`availability` or `condition`. An unchanged re-observation and the daily anchor
move nothing.

**Generation is set-based and bounded.** A page is `ORDER BY id OFFSET/LIMIT`, so
the rows it holds are exactly the ids between its first and its last row. Every
per-row aggregate (image count, identifier count, withheld source, offer
first-seen/retired, price-history observations, shop listing counts) is therefore
ONE grouped statement over that id range, folded into the rows in TypeScript
(`aggregatesForProductRange`). Do NOT put a per-row correlated subquery back into
a page query: the M5 `lastmod` subqueries did, every index on
`offers.canonical_variant_id` is partial (`WHERE status = 'active'`) and cannot
serve a component that also wants retired offers, and the planner scanned `offers`
once per product. A 25,000-row page took minutes and the runaway statements held
pooled connections, so even cheap sitemaps timed out behind them (`/sitemaps/
products/N.xml` answered 404 through the edge Worker). Measured on 190,000
products: a full page is under a second.

**Measure on production-shaped data.** The first set-based version still failed in
production: its "withheld source" aggregate joined every product source link to
its record — `canonical_product_source_links` (~23M rows, ~130 per product) and
`source_records` (~25M rows) — to learn that no source withholds indexing, and was
cancelled at 45 s, while the five other aggregates took 4 ms to 1.4 s each. The
sources that withhold come from the registry (tens of rows) and are resolved FIRST
(`withheldProductIds`); links are read only when there is one, and only through
records of those sources. Anything that touches links or records per page must be
checked against those row counts, not against a fixture.

Three guards keep a slow read from becoming an outage again: each read runs inside
`withStatementTimeout` (`SET LOCAL statement_timeout`, 20 s) so it fails and frees
its connection; a per-process single-flight stale-while-revalidate cache
(`lib/swr-cache.ts`) shares one computation between concurrent crawlers and serves
the last good page while it refreshes; and the static sitemap decides its six hubs
with cheap count probes that use the hubs' own thresholds instead of rendering
each page. The edge Worker waits up to 25 s for a sitemap (page metadata keeps its
1.5 s) and answers **503 with `Retry-After`, never 404, when the API merely did not
answer**; it answers 404 only when the API said the page does not exist, and
serves the last known good copy first when it has one.

**Clean URLs.** The Worker 301s a trailing slash to the bare path in one hop,
carrying the query string (`utm_*` survives the redirect and never reaches a
canonical). HTTP and `www` already 301 to the apex. An unknown entity under a known
dynamic route is a 404 (`not_found`), a permanently removed one is a 410 (`gone`),
a merged one a 301, and `/m/:handle` is a 301 to `/stores/:handle`.

**Dashboard and POS.** Their Workers send `X-Robots-Tag: noindex` on every
document and their `robots.txt` keeps the crawl ALLOWED so Google can read it; the
dashboard's branded results overlapped the main storefront's.

**Caches.** This deployment holds no Cloudflare purge credential, so "purge on
sale" is a short lifetime rather than a call: documents are cached 300 s and the
listing sitemap 300 s. A sold listing leaves the sitemap at the next read and its
URL answers 301/410 at the next document fetch.

## Second-hand listings (M6)

`resolveLegacyListing` answers by lifecycle (`db/catalog/listingVisibility.ts`):

| Lifecycle | Answer |
|---|---|
| live | 200, its own page. Second-hand (used/refurbished) is **self-canonical** with its own title (`{title} — used | Mercaria`), a `UsedCondition` offer, a `Person` seller named by public display name only, its condition details, and a link both ways to the product; a NEW listing attached to a product still canonicalizes to it |
| sold / archived / derived-expired | 301 to the canonical product when that product is itself a page worth landing on; else 301 to the SAME seller's exact replacement (same title, same condition); else **410 Gone**. Never the home page or a generic category |
| draft / restricted | 404: never public, never indexed, never confirmed to exist |
| demo | `noindex`, self-canonical |

There is no stored expiry: a private seller's `active` listing untouched for 180
days is derived-`expired` (`LISTING_EXPIRY_DAYS`); a store's listing never expires
that way. An edit moves `updated_at` and restores it, and relisting the same record
restores the URL. Order pages render their own order data and do not link to this
URL, which is what keeps a buyer's and a seller's history private and reachable.
City and pickup/shipping options are not in the public listing read, so they are
omitted rather than guessed; "reserved" is not a listing state today.

`/second-hand` and `/second-hand/:handle` are approved single-facet landings:
unique title and H1, self-canonical, indexable from five eligible listings, in no
sitemap collection of their own but reached from the static sitemap and the home
page. Every finer combination (condition, price, location, sort) stays
`noindex,follow` and out of sitemaps.

## Structured data

Built from `SeoVisibleFacts` and from nothing else. `document.ts` and
`structured-data.ts` cannot reach a repository — a scanned wall — so "emit only
facts visible on the page" is a property of the call graph rather than a review
comment. `structured-data.test.ts` walks every emitted LEAF back to the visible
fact it came from and carries a mutation self-test.

- A NATIVE offer carries `url`, the Mercaria address with its configuration
  selected. An EXTERNAL offer carries `availableAtOrFrom` naming its host and
  **no `url`** — which is #75 acceptance 4 as a shape.
- `AggregateOffer` bounds come from the offers with a KNOWN price, and
  `offerCount` counts those same offers. No priced offer means no bounds at all.
- An offer Mercaria cannot place a checkout location on — a native offer whose
  verdict currently refuses, an external offer with no destination — is OMITTED
  from the facts. The facts may hold LESS than the page shows, never more.
- `aggregateRating` needs a non-zero count. #90's nine condition keys map onto
  schema.org's four through a total `Record`, so a tenth key is a compile error.

## Sitemaps

Four collections (`products`, `brands`, `merchants`, `categories`), an index
over them, and **membership decided by the same `decideIndexability` call the
`<head>` decides `robots` with**. Two implementations would eventually disagree,
and a sitemap advertising `noindex` pages is invisible without a crawler.

**Resumable means stateless, not checkpointed.** (Membership is packed from the
filtered set; see "Chunks are packed" above.) There is no generation job:
`/sitemaps/products/7.xml` is an ordinary read ordered by primary key with an
offset, and a crawler that failed to fetch it fetches it again. A page holds the
same rows across a regeneration unless the catalogue changed. The cost is the
offset — the last page of a million-row collection skips 975,000 index entries,
which is an index-only scan of a btree Mercaria already maintains, once per
collection per crawl, cacheable for an hour. A keyset cursor would be cheaper
and could not be addressed by page number, which is what an index has to name.

### Membership needs a RESOLVER, not just a live route

A sitemap entry is an invitation to crawl a URL, so it depends on whether this
domain publishes a document for that route — not merely on whether a screen
renders it. Those are two facts, set in two files by two different changes.

#256 is what happens when they drift. #72 shipped the brand screens; the route
registry's gate correctly forced `brand` to `live`; that woke the dormant
`brands` collection while `seo.service.ts` still answered `no_document`, because
no resolver had been written. Every active brand with two or more products was
advertised, and `_worker.js` turns only `not_found` into a 404 — so each URL
served the bare SPA shell at 200, with the generic title, the generic canonical
and no `noindex`. A thin duplicate, advertised by the policy built to refuse one.

Nothing in between could have noticed: `classifySitemapRows` builds
`SeoIndexabilityFacts` from row statistics and calls `decideIndexability`
directly, and that type has no field which could carry resolvability.

The fix is structural rather than a reason code. `seo.service.ts` dispatches
through a TABLE (`ROUTE_RESOLVERS`) instead of a `switch`, so "which routes do I
serve at all" becomes a question that can be asked without a database;
`routeServesDocument` answers it; `readerFor` returns `null` for a collection
whose route does not resolve; and `assertSitemapCollectionsResolve` runs at
MODULE LOAD, so the process refuses to boot rather than advertising a shell.

`categories` stopped needing a special case — its route is `planned`, so it has
no resolver, so it has no reader. What was a hardcoded exception now falls out
of the rule.

**No `SeoNonIndexableReason` member was added, deliberately.** "Live but
unresolved" is a fact about Mercaria's own completeness rather than about the
page, so it does not belong in a vocabulary whose every other member describes
the entity or the request; and once the pairing is enforced the condition is
unrepresentable, which would leave the member unreachable — the dead value this
codebase's own rule about one-member vocabularies forbids. The condition is
prevented, not reported.

### `lastmod` is a meaningful public change

`canonical_products.updated_at` is the obvious column and it is a trap:
`applyProductSourceObservation` always writes `last_seen_at`, so a sitemap built
on it tells a crawler that every product changed whenever the feed ran.

`lastmod` is `greatest` of four timestamps that move only when a VISITOR would
notice: the product's `created_at`, its `last_reviewed_at` (an operator
correction), the newest `canonical_field_provenance.selected_at` (a source field
that actually CHANGED — provenance is written once per APPLIED field) and the
newest ACTIVE `canonical_images.updated_at` (`insertCanonicalImage` is
`onConflictDoNothing`, so a repeat observation moves nothing).

`canonical_variants` is deliberately absent: its `updated_at` does move on an
observation. A new configuration therefore does not itself move `lastmod` — the
provenance and image rows arriving with it usually do — and a `lastmod` that is
occasionally early is a smaller error than one that is always wrong.
`seo.realdb.test.ts` drives both halves, and the NEGATIVE one is load-bearing.

## Source display rights

A product is indexable only when every catalogue source behind it grants the
`index` right (#62's ninth right), read from the ACTIVE policy version.

**A source with no ingestion CONFIG is not governed by a rights policy.** The
join onto `catalog_source_configs` is INNER for that reason: the operator
surface and #60's backfill mint registry rows that are Mercaria's own, and
applying "no active policy means no rights" to those would answer `noindex` for
the entire backfilled catalogue. A CONFIGURED source gets #62's rule verbatim.
The conjunction is conservative the other way: ONE feed that forbids indexing
withdraws the page.

## The operator surface

`/internal/seo/*`, on the SAME `catalog.operate` key
#54/#56/#57/#58/#60/#62/#68/#78 use — not a seventh: who may decide what the
catalogue says and who may read what a crawler is told about it are the same
power over the same graph. Anyone without it gets 404, never a 401 that would
advertise it, and it stays mounted while `SEO_ROUTES_ENABLED` is
off, because "why is this page not indexed" is exactly the question somebody
asks after pulling the lever.

| Route | Answers |
|---|---|
| `GET /diagnose?path=…` | the resolution PLUS the indexability reason |
| `GET /routes` | the registry as the process holds it, and the levers |
| `GET /sitemaps/:collection/:page` | how much of that page the policy kept, and what refused the rest |

**THREE reads and no write.** There is no "index this anyway", no "set this
page's robots directive", no "add this URL to a sitemap", no cache purge and no
way to edit the registry. Each would be a second authority over what
`decideIndexability` already decides, and the first would publish a page some
source's agreement forbids. What an operator changes is an INPUT — a
description, a rights policy, a category, a lever — and this surface says WHICH
input. `internal-seo-routes.test.ts` enumerates the registered routes EXACTLY,
so a fourth route or a non-GET method fails the build.

Both reads go through the SAME functions the public paths project the verdict
away from — `diagnoseSeoUrl` and `classifySitemapRows` — so an operator's answer
and a crawler's `noindex` come from one computation rather than two that agree
today. Coverage is bounded to ONE PAGE on purpose: "how many pages of the
catalogue are indexable" is a full scan of every collection, which is the one
thing the paginated design exists to avoid. The collection's total row count is
exact; the verdict tally is the page's.

Auditing is structured log lines, not a table: the operator gate logs
every refusal and each handler logs the granted attempt with the caller and what
was asked. This domain owns no table and adds none.

## robots.txt — two artefacts, one list

The API renders it from `SEO_ROBOTS_DISALLOWED_PATHS`; the storefront ships a
static copy for the flag-off state, because that is what a crawler gets when the
worker's proxy cannot answer. `seo-robots.test.ts` parses the static asset and
fails the build when its rules differ from the rendered ones.

Both carry the whole crawler policy, including the `Content-Signal` notice and
the training-crawler blocks that Cloudflare's managed `robots.txt` used to
prepend: the managed block cannot be edited per bot, so the `mercaria.co` zone's
is turned off and the repository owns the text. `Google-Extended` is allowed, and
Baiduspider and PetalBot are not named. A new training crawler is added by hand.

`api.mercaria.co/robots.txt` is the same policy alone (`renderApiRobotsTxt`),
mounted unconditionally at the top of `app.ts`: the storefront's paths, scraper
list and sitemap describe pages the API does not serve.

`/out/` is disallowed: a crawler following #37's affiliate redirect spends
Mercaria's crawl budget on somebody else's site and books a click nobody made.
The `rel="sponsored nofollow"` half of #75 sitemap rule 5 is #37's to add when
the route exists — no page links outward today.

Two combinatorial screens are disallowed for the same reason policy rule 8
exists. `/search` is infinite, thin and a duplicate of the browse pages by
construction. `/compare` (#96) is one page per shopper-assembled TUPLE of
products, and its `?watchlist=` parameter names a PRIVATE list (#81) — a
crawlable one would spend budget on arbitrary tuples and fetch somebody's list
id along the way.

## sitemap.xml — the other floor, and why it is hand-written

The storefront ships a static `sitemap.xml` beside `robots.txt` for the same
flag-off state. It advertises the home page and NOTHING else: the API's index
over the four paginated collections is the only thing that can apply the
indexability policy, and a build-time catalogue listing would be a second
sitemap authority, stale from the moment it was written.

Its `lastmod` is a fixed date edited by hand, and that is the fix for #371. A
`prebuild` hook used to regenerate the file with `new Date()` on every
`bun run build:frontend`, so a clean checkout could not stay clean through a
build — a one-line diff on a tracked file, which an agent or a script that
builds and then `git add -A` sweeps into an unrelated commit while every gate
stays green. Deriving the date from the last commit touching the home screen
was considered and is no better: the most recent such commit removed type casts
and changed nothing a reader sees, so it would restate today's date through a
longer route, and `actions/checkout` clones at depth 1, where the history that
question needs is not present.

`seo-sitemap-static.test.ts` gates it in three directions — the URL set against
the route registry and `SEO_ROBOTS_DISALLOWED_PATHS`, the date's readability and
plausibility, and the absence of any build step that would write the file again.
The third is the one that could have caught #371; the artefact itself was always
well-formed. It deliberately does not assert that the date is not today, which
would fail on the day somebody legitimately edits it.

## The rollout levers

| Variable | Default | What it gates |
|---|---|---|
| `SEO_ROUTES_ENABLED` | `true` | Whether `/seo/*` is MOUNTED at all |
| `SEO_INDEXING_MODE` | `on` | `off \| canary \| on` — whether the catalogue may be indexed (the home page always may) |
| `SEO_CANARY_CATEGORY_IDS` | empty | Which categories `canary` indexes |
| `SEO_SITEMAP_PAGE_SIZE` | 25,000 | URLs per sitemap page |
| `SEO_DOCUMENT_CACHE_SECONDS` | 300 | `Cache-Control` on a document |
| `SEO_SITEMAP_CACHE_SECONDS` | 3,600 | `Cache-Control` on a sitemap or robots.txt |

Two levers because they bound different blast radii. With the routes off the
worker's lookup 404s and it serves the storefront exactly as it did before #75.
With indexing off the metadata still renders — a correct title and a correct
sharing card are worth having before anybody is invited to index the catalogue —
and every page says `noindex` and every sitemap is empty.

**`canary` with an empty list indexes NOTHING.** Half-configured is off, and
this is deliberately the OPPOSITE of `CHECKOUT_DESTINATION_COUNTRIES` and
`CANONICAL_READ_COHORTS`, where empty means everything: there the empty default
preserves today's behaviour and here it would publish a catalogue. A brand, a
merchant or a category page has no category of its own, so under `canary` none
of them is indexable — a canary indexes a slice of the catalogue.

The canary is a CATEGORY rather than a hash bucket because a bucket would have
to be computed identically in TypeScript (for a document) and in SQL (for a
sitemap), and two implementations of one bucket function is a drift waiting to
happen.

## The edge

`packages/frontend/public/_worker.js` proxies `/robots.txt`, `/sitemap.xml` and
`/sitemaps/*` to the API, asks `/seo/resolve` about every document request, and
splices the rendered head into the shell.

**A document is a document whatever the client sends.** The lookup runs for
every `GET`/`HEAD` to a path that is not a static file — NOT only when `Accept`
names `text/html`. `curl`, most HTTP libraries and Googlebot's default fetch send
the any-type wildcard (or no `Accept` at all) and used to be handed the empty shell
at 200, while a browser got the rendered page; the same bytes now go to everyone,
and an unknown product or merchant is a real 404 for every `Accept`. What is NOT a
document is a request a browser marks as a sub-resource (`Sec-Fetch-Dest` other than
`document`/`iframe`…, i.e. the app's own `fetch()`) and one whose `Accept` asks only
for a non-HTML type (`application/json`, `image/*`). Static assets, the referral
redirect and the sitemaps are handled before and independently of that test.
`seo-worker-body.test.ts` drives every variant.

**Every lookup fails open.** No `SEO_API_ORIGIN`, a slow API, a non-200,
unparseable JSON, a shell with no `</head>` — every one serves the storefront as
it would without the lookup. A lookup produces a redirect or a 404 only from an
explicit, successfully-parsed answer; the one thing that must never happen is
either of them invented because a lookup failed.

### Status, `noindex` and the home page, with no API

`public/_seo.js` holds what the worker decides on its own, flag or no flag:

- A path that no screen under `app/` claims answers **404** with the shell and
  `X-Robots-Tag: noindex`. `lib/__tests__/web-routes.test.ts` fails when its
  route table and `app/` differ, so **a new screen needs a row there**.
- Screens that belong to one person or one purchase are sent `noindex`.
- `/` carries a title, description, canonical, sharing tags, JSON-LD and
  readable content inside `#root`, which the app replaces when it mounts. With
  the API's `document` outcome, its head replaces this one and the content
  stays. When that content changes, update `llms.txt` and the home `lastmod`.

The web export is `output: "single"`, so the served shell is `public/index.html`;
`app/+html.tsx` is not rendered into it.

`SEO_API_ORIGIN` is a plain `var` in `wrangler.jsonc` and not a secret: it is a
public API origin the browser already talks to, and nothing behind it needs a
credential.

## Deliberately not built yet (M1–M6 follow-ups)

- **Hysteresis** ("index at 3, withdraw below 2"): needs the previous verdict
  persisted and this domain owns no table. Until then each threshold is one
  number (`MIN_CATALOGUE_ENTRIES` 3, `MIN_SHOP_ENTRIES` 2, `MIN_SECOND_HAND_ENTRIES` 5).
- **Cache purge on sale/moderation**: no Cloudflare purge credential is held
  here, so freshness is a short lifetime (documents 300 s, listing sitemap 300 s).
- **IndexNow / Search Console resubmission**: post-deploy SEO actions, not code.
- **City and pickup/shipping options on a second-hand listing**, and a
  **"reserved"** listing state: the public listing read does not carry them.
- **`shippingDetails` / `hasMerchantReturnPolicy` JSON-LD**, **`ProductGroup`**,
  pagination rules (`?page=1` → 301, `?page=N` self-canonical, 404 past the end),
  the Merchant Center feed (M8) and localization (M9).
- **`/deals` in the static sitemap**: whether it has a real deal is a
  discovery-feed read the sitemap does not make.

## Deliberately not built

- **`rel="sponsored nofollow"` on affiliate links** — #37 owns the outbound
  redirect and no page links outward today. `robots.txt` already refuses `/out/`.
- **Crawl-error monitoring** (#75 sitemap rule 6). Crawl errors and Google's own
  index coverage are Search Console's and live outside this repository. The half
  Mercaria can answer — how many of its own pages the policy is keeping, and
  what refused the rest — is `/internal/seo/sitemaps/:collection/:page`;
  structured-data validity is asserted by `structured-data.test.ts` and by the
  no-JavaScript render.
- **A production canary run.** The mechanism ships (`SEO_INDEXING_MODE=canary`
  plus a category list); pointing it at real categories and watching crawl
  behaviour is an operational act, not a code change.
