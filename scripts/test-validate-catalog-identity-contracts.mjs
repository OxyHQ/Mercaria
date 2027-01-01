#!/usr/bin/env bun

/**
 * Mutation-tests `validate-catalog-identity-contracts.mjs`.
 *
 * A guard that has only ever been seen to pass is indistinguishable from one
 * that cannot fail. This one is a TypeScript AST walk over 121 files whose
 * verdict is a set comparison against a hand-written list of excuses, plus a
 * vocabulary parsed out of a THIRD file — four things that fail quiet. A walk
 * that returned nothing reports a clean surface. A vocabulary that came back
 * empty reports a clean surface. A `scanMember` that stopped descending into
 * nested literals reports a clean surface. An excusing entry that covers a
 * second occurrence reports a clean surface.
 *
 * ## Why the fixture is a COPY of the real tree, not a synthetic one
 *
 * The house pattern (`test-validate-money-formatting.mjs`) builds a tiny tree
 * and relaxes the guard's floors to 1 through an environment variable. That is
 * wrong for this guard: its floors are the only thing standing between "walked
 * 121 modules and found 32 excused occurrences" and "walked 0 modules". A
 * documented way to set them to 1 is a documented way to make the guard measure
 * almost nothing, and it would be reachable in production the moment somebody
 * copied the variable into a workflow.
 *
 * So every case here copies `packages/shared-types/src` and the vocabulary's
 * producer VERBATIM and mutates one line of the copy. The floors stay the
 * production ones on every run — including the case that deliberately truncates
 * the tree to prove the file floor fires.
 *
 * ## Every mutation is proved to have APPLIED before its exit code is believed
 *
 * A mutation that never applied is indistinguishable from one that survived,
 * and the usual proof (`git diff`) is EMPTY for an untracked file — which every
 * file in a copied tree is. So `mutate()` compares the bytes it read against the
 * bytes it wrote and throws if they match, before the guard is ever run.
 *
 * ## The arms with no live match
 *
 * Measured: six of the nine identity-shaped names in the shared vocabulary
 * (`category`, `productType`, `brand`, `brandName`, `controlledValue`,
 * `categoryName` — the discovery feed's `DiscoverySectionBase.categoryName`,
 * resolved through the inherited-member fix, AND `DiscoverySignalPage.categoryName`)
 * match real declarations in the scanned tree. The other three — `optionName`,
 * `attributeName`, `productTypeName` — match nothing, and an arm that is
 * unfired AND unmutated is indistinguishable from one that is misspelled,
 * mis-anchored or pointed at the wrong population: both print a clean zero.
 * The guard itself derives a positive control per vocabulary member on every
 * run; the cases below additionally drive all three through the REAL file
 * walk, so the arms are proven end to end and not only inside the matcher.
 *
 * Usage:  bun scripts/test-validate-catalog-identity-contracts.mjs
 */

import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const validator = resolve(repositoryRoot, 'scripts/validate-catalog-identity-contracts.mjs');

const CONTRACT_RELATIVE = 'packages/shared-types/src';
const PRODUCER_RELATIVE = 'packages/backend/src/db/__tests__/catalog-identity-isolation.test.ts';

const failures = [];
let cases = 0;

/** A scratch root holding a verbatim copy of both populations the guard reads. */
function makeTree() {
  const root = mkdtempSync(join(tmpdir(), 'catalog-contract-validator-'));
  mkdirSync(join(root, CONTRACT_RELATIVE), { recursive: true });
  cpSync(join(repositoryRoot, CONTRACT_RELATIVE), join(root, CONTRACT_RELATIVE), {
    recursive: true,
  });
  mkdirSync(join(root, dirname(PRODUCER_RELATIVE)), { recursive: true });
  cpSync(join(repositoryRoot, PRODUCER_RELATIVE), join(root, PRODUCER_RELATIVE));
  return root;
}

/**
 * Apply one edit and PROVE it landed.
 *
 * `git diff` cannot do this job here — every path in the copied tree is
 * untracked, and `git diff` is empty for an untracked file, which reads exactly
 * like an edit that changed nothing.
 */
function mutate(root, relativePath, transform) {
  const path = join(root, relativePath);
  const before = readFileSync(path, 'utf8');
  const after = transform(before);
  if (after === before) {
    throw new Error(
      `mutation for ${relativePath} produced identical bytes — it never applied, which is ` +
        'indistinguishable from a mutation the guard survived',
    );
  }
  writeFileSync(path, after);
  const readBack = readFileSync(path, 'utf8');
  if (readBack !== after) {
    throw new Error(`mutation for ${relativePath} did not read back as written`);
  }
}

/**
 * `exitCode` is `null`, not a number, when the child died on a SIGNAL rather
 * than exiting — `Bun.spawnSync`'s own contract. `signalCode` is a truthy
 * string (`"SIGSEGV"`, …) in exactly that case and `undefined` — NOT `null`
 * — on a normal exit, measured directly rather than assumed: a caller that
 * reads only `exitCode` cannot tell "the guard ran and exited 1" from "the
 * guard never got the chance to exit at all", and `!== 0` reads `null` as
 * red either way. `check()` below tests `signalCode` for TRUTHINESS, not
 * `!== null` — `undefined !== null` is `true` in JS, so that comparison
 * would have read every ordinary, successful run as a crash.
 */
function runAgainst(root) {
  const proc = Bun.spawnSync({
    cmd: ['bun', validator],
    cwd: repositoryRoot,
    env: { ...process.env, CATALOG_CONTRACT_VALIDATOR_ROOT: root },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  return {
    exitCode: proc.exitCode,
    signalCode: proc.signalCode,
    output: `${proc.stdout.toString()}${proc.stderr.toString()}`,
  };
}

/**
 * @param {string} name
 * @param {(root: string) => void} arrange  the mutation, or a no-op
 * @param {{ expect: 'red' | 'green', mentions?: string[] }} expectation
 */
function check(name, arrange, expectation) {
  cases += 1;
  const root = makeTree();
  try {
    arrange(root);
    const { exitCode, signalCode, output } = runAgainst(root);
    // A crash is its OWN outcome, checked before red/green at all — this
    // machine's documented bun/tsc SIGSEGV flakiness used to fall through
    // into `red = exitCode !== 0` (a `null` exit code reads as `!== 0`, i.e.
    // "red", same as a real failure) and then into the "did not name X"
    // branch below, which asserts the guard RAN and got its message wrong.
    // It did not run at all. Reporting the crash plainly, as its own
    // failure, is what turns a wild goose chase through the guard's
    // formatting into "child crashed, signal N, no output to check" — the
    // true cause, on the machine where it actually happened.
    if (signalCode) {
      failures.push(
        `${name}: the guard's child process CRASHED (${signalCode}) rather than exiting — there is ` +
          'no output to check and no verdict to compare against `expect`. This is not a wrong ' +
          'message; the guard never produced one. Retry the run rather than reading this as a ' +
          `guard defect.\n${output
            .split('\n')
            .map((line) => `      ${line}`)
            .join('\n')}`,
      );
      return;
    }
    const red = exitCode !== 0;
    if (red !== (expectation.expect === 'red')) {
      failures.push(
        `${name}: expected ${expectation.expect.toUpperCase()} but the guard exited ${exitCode}.\n` +
          output
            .split('\n')
            .map((line) => `      ${line}`)
            .join('\n'),
      );
      return;
    }
    for (const phrase of expectation.mentions ?? []) {
      if (output.includes(phrase)) continue;
      failures.push(
        `${name}: the guard produced the right verdict but did not name ${JSON.stringify(phrase)}. ` +
          'A failure that does not identify the offending symbol and file sends the next reader ' +
          `to the wrong place.\n${output
            .split('\n')
            .map((line) => `      ${line}`)
            .join('\n')}`,
      );
    }
  } catch (error) {
    failures.push(`${name}: ${String(error)}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** Append a declaration to a real contract module. */
const append = (source, declaration) => `${source}\n${declaration}\n`;

/* -------------------------------------------------------------------------- */
/*  The control                                                                 */
/* -------------------------------------------------------------------------- */

// Without this every RED below could be red because the copy is broken, the
// floors are unmet or the producer did not come across — none of which has
// anything to do with the mutation under test.
check('CONTROL — an unmutated copy of the real tree is GREEN', () => {}, {
  expect: 'green',
  mentions: [
    // Counted from the guard's own output, never by arithmetic on the previous
    // figure: #367 W1's `taxonomy-classification.ts` added one module, and
    // deriving 122 by adding one would also have had to guess the type and
    // property deltas, which is how a pin stops describing the tree it pins.
    // #367 W0's `catalog-rollout.ts` added the next one, and these three figures
    // were likewise READ OFF the guard rather than incremented.
    // #367 line 150 added `CollectionProductWrite` and
    // `CollectionForbiddenProductWrite` to the EXISTING `collection.ts`, so the
    // module count holds and the property count holds — a union alias declares
    // no property signature — while the type count moves by two. Read off the
    // guard, and the two figures that did NOT move are the check that the delta
    // is the one intended rather than a module having quietly appeared.
    // #367 line 144 (ADR 0007 D15) added `commerce-type.ts`, so all three move
    // together: one module, seven exported types, eight property signatures.
    // Read off the guard, and the module count moving by exactly one is the
    // check that a single contract module arrived rather than a directory.
    // #367 line 187 added `localized-text-format.ts`: one module, five exported
    // types, nine property signatures. READ OFF the guard's own output, not
    // derived by adding to the line above — a pin computed from the previous
    // pin stops describing the tree it pins on the first delta somebody guesses.
    // (Read twice: the first reading said eight, and stating the descriptor's
    // `property` field rather than folding it from the SQL name added the ninth.)
    // #367 line 379 added `catalog-proposal-queue.ts`: one module, seven
    // exported types, thirty-five property signatures. READ OFF the guard's own
    // output. The property delta is the large one and that is the tell it is the
    // intended change — a queue reading is fourteen fields, a state depth four,
    // an age band three twice over and the two percentile branches nine between
    // them — while the module count moving by exactly one says a single contract
    // module arrived rather than a directory.
    // #367 line 277 added `AttributeDefinition.searchable` to the EXISTING
    // `attribute-registry.ts`, so ONLY the property count moves, by one. READ
    // OFF the guard against this branch AND against `origin/main` in a separate
    // worktree, so the delta is a measured difference between two trees rather
    // than an increment of the line above. The two figures that did NOT move
    // are what makes this a check: the same change also added a member to
    // `FacetSuppressionReason` and a tuple entry beside it, and a union alias
    // declares no property signature and no exported type — had either of those
    // figures moved, something other than one property had arrived.
    //
    // Measured three times across three rebases, which is the whole argument for
    // the method. Behind #892 NEITHER side of the conflict carried the right
    // figures and the arithmetic answer — main's module count plus this branch's
    // property delta — was wrong on TWO of the three, because #892 moved the
    // exported-type and property counts as well. Behind #894 and #897 the
    // baseline did not move at all, and carrying the previous figure forward
    // would have been RIGHT — by luck, and indistinguishable at the time from
    // the #892 case. A pin that is only re-derived when somebody expects it to
    // have moved is a pin nobody re-derives.
    //
    // A fourth instance, #367 line 405: `AuthoringMatrixRules` plus `matrix` on
    // `AuthoringSchema` moved the exported types by ONE and the property
    // signatures by FOUR (one interface, its three members, and the field that
    // carries it), and left the module count alone — the shape of an addition to
    // an existing contract module, which is what it was. Re-derived from the
    // tool's own output line rather than added up.
    // A fifth instance, #367 line 598: `FacetRangeDisplay` plus `display` on
    // `FacetRange` moved the exported types by ONE and the property signatures
    // by FIVE (one interface, its four members, and the field carrying it), and
    // left the module count alone. Re-derived from the tool's own output line.
    // A sixth instance, `FeeDecisionAuthority`: exported types moved by ONE and
    // the property signatures NOT AT ALL, because it is a union of string
    // literals rather than an interface — a type with no members contributes no
    // property signature. That asymmetry is worth recording, because the four
    // instances above all moved both figures and a reader deriving the delta
    // from them would expect this one to move the second number too.
    // Re-derived from the tool's own output line.
    // A seventh instance, against this same branch's own earlier `discovery.ts`
    // work (already at 127/2284/7690 — an existing module, so the module count
    // never moves across any of it). `product.ts` gained `CategoryTile.sampleImageUrls`
    // on an already-exported type (one property, no new type — 127/2284/7691),
    // and `discovery.ts` gained a SECOND `categoryName` field, on the new
    // `DiscoverySignalPage` (one new exported type plus its own seven members:
    // `signal`, `scope`, `categoryHandle`, `categoryName`, `pageDepth`,
    // `products`, `hasMore`).
    //
    // The bigger move is the inherited-member fix itself (this file's own
    // docblock, "the arms with no live match"): `findAmbiguousContracts` now
    // resolves a non-exported same-file base's members once, under the base's
    // own name, so `DiscoverySectionBase.categoryName` (extended by eight
    // section kinds, never exported on its own) is finally counted — six
    // members, no new exported type, since resolving a base is not exporting
    // it. The SAME fix also newly counts the other two non-exported bases the
    // whole package has (`constraint.ts`'s `ConstraintBase`, three members;
    // `search.ts`'s `SearchResultBase`, two members), neither carrying an
    // identity-shaped name. Read off the guard against this branch after every
    // one of these landed, not derived by arithmetic.
    //
    // An eighth instance, #1015 (ADR 0010): FOUR new contract modules —
    // `digital-asset.ts`, `digital-licence.ts`, `digital-right.ts`,
    // `digital-supply.ts` — which is the first time the MODULE count has moved
    // across any of the eight. 131/2315/7760, and none of the 31 new exported
    // types carries an identity-shaped name: a digital asset names a
    // `canonicalProductId` and never a `category`, which is the whole of why this
    // domain sits on top of the catalogue rather than beside it. Read off the
    // guard's own output line against this branch, not derived by arithmetic.
    // A ninth instance, #1015 Workstream 3: ONE new contract module,
    // `digital-3d-profile.ts`. 132/2321/7766 — +1 module, +6 exported types, +6
    // property signatures, READ OFF the guard's own output line against this
    // branch rather than added up. The two deltas being EQUAL is the tell that
    // the change is the one intended: all six new exported types are string-union
    // or tuple-derived ALIASES, which contribute no property signature at all
    // (the `FeeDecisionAuthority` asymmetry, two instances above), and all six new
    // property signatures come from the three members of ONE discriminated union,
    // `ThreeDMeasuredFactOrigin`, at two properties each. Had the type count moved
    // further, an interface had arrived — and an interface in this module would
    // most likely be the authoring FORM that `THREE_D_FORBIDDEN_PROFILE_SHAPES`
    // exists to keep out of the published package (#1015 acceptance criterion 18).
    // None of the six names a category, a brand or a product type: a 3D profile is
    // a set of attribute KEYS, which is why this domain sits on top of #367's
    // registry rather than restating it.
    // A tenth instance, #1016 (ADR 0011): ONE new contract module,
    // `digital-retail.ts`. 133/2350/7807 — +1 module, +29 exported types, +41
    // property signatures, READ OFF the guard's own output line against this
    // branch rather than added up. The type count moves far because the module is
    // mostly closed VOCABULARIES — a union and its tuple per value set — and the
    // property count moves further because of the four shapes that carry data: the
    // eligibility verdict, the remedy verdict, the two public projections and the
    // pricing result. None of the 29 carries an identity-shaped name: a digital
    // retail offer names a `canonicalVariantId` and a `productClass`, and never a
    // `category`, a `brand` or a `productType` — the supplier half of the domain
    // has no public type at all, which is the point of ADR 0011 D13.
    // An eleventh instance, #1017: ONE new contract module, `public-api.ts`, the
    // integration contract `@mercaria.co/sdk` publishes. 134/2370/7877, READ OFF
    // the guard's own output line against this branch. None of its types carries
    // an identity-shaped name: a public product names its `ref` and a condition
    // KEY, and the storefront's `category`/`productType`/`vendor` strings are
    // exactly what the field-by-field projection declines to publish.
    // ADR 0012 (store ownership is an Oxy account) moved NO module: `store.ts`
    // lost four types (`StoreRole`, `StoreMember`, the two member inputs) and
    // gained six (the role and access shapes, the override and its input, the
    // owner-account move), and `store-linkage.ts` lost one impact field — +2
    // types, +4 property signatures. None of the new names is identity-shaped:
    // an override names an `oxyUserId` and permission keys.
    // A twelfth, in REVERSE: `public-api.ts` LEFT this package for
    // `@mercaria/contracts`, where the public shapes are zod schemas and their
    // types are `z.infer` — no interface for this walk to read. The same
    // vocabulary is walked over the zod shapes by `packages/contracts`' own
    // suite ("no public shape carries an ambiguous identity string").
    // Both together: 133/2352/7811, READ OFF the guard's own output line.
    // ADR 0013 (place facts live in GoWay) moved NO module and no net type:
    // `pickup.ts` lost six (the two geocode-provenance sets, the merchant-
    // composed address, hours, closure and closure input) and gained six (the
    // GoWay-projected address, interval and exception, the place-link gap and
    // verdict, the merchant's publication read), and `location.ts` gained a
    // `goWayPlaceId` — +21 property signatures. None is identity-shaped: a
    // place is named by an opaque `goWayPlaceId`. 133/2352/7832.
    // Three modules JOINED: `open-data.ts` (keyless open-data providers: the
    // licence vocabulary and the provider summary), `media.ts` (Oxy file-id
    // media references) and `shopping-thread.ts`; `product-page.ts` gained the
    // row's open-data `source`, `ingestion.ts` the typed source `facts`, and
    // `backfill.ts`, `listing.ts`, `order.ts`, `product.ts`, `review.ts` and
    // `seo.ts` gained fields. The guard's verdict on all of it is GREEN — none of
    // the new names is identity-shaped (a provider is a `slug`, media an Oxy
    // file id). 136/2369/7899, READ OFF the guard's own output line.
    // Review attachments added three exported types and eight properties;
    // ProductSummary/ProductThumbnail/StoreSummary gained four Oxy IDs, and
    // Listing's exact per-variant catalog identity adds four properties. No
    // module added and no ambiguous identity name: +3 types, +16 properties.
    // ADR 0016 adds the source-scoped productGroupKey: one property.
    // CategoryNode/Tile/Pill retain Oxy IDs, plus child sample IDs: four properties.
    // Organization adds oxyAccountId, the opaque canonical Oxy identity: one property.
    // Materials adds one contract module without catalog identity fields.
    // Kids adds the reviewed shopping module and its bounded presentation DTOs;
    // option labels carry their persisted source-row ids: +1 module, +6 types,
    // +44 properties. Measured by the real guard.
    // Oxy ADR 0043 adds `oxy-file-references.ts`: the closed value sets of file
    // usage (entity types, owner kinds, event types, event actions) as four type
    // aliases and no property: +1 module, +4 types. Measured by the real guard.
    // `shopping-thread.ts` LEFT: the shopping thread is a conversation with Alia
    // through her SDK, so Mercaria publishes no message, request or reply shape
    // for it — -1 module, -3 types, -6 properties. Measured by the real guard.
    // ProductSummary gains `catalogSlug`, a catalogue card's product page: one
    // property. Measured by the real guard.
    // Direct feed uploads add the session status and failure vocabularies, the
    // validation job status, and move `FeedRefusalReason` into shared-types: four
    // type aliases and no property: +4 types. Measured by the real guard.
    // Pure money-format and bidi modules add no contract types or properties.
    // The direct Stripe rail's seller-onboarding DTOs LEFT (Mercaria ADR 0009
    // D13): `SellerPaymentSettings`, `ProviderOnboardingLink`,
    // `ProviderAccountStatus`, `ProviderAccountRequirements` and
    // `ProviderPayoutSchedule` went, and `CheckoutPaymentHandoff` lost
    // `publishableKey` and `returnUrl`: -5 types, -30 properties. Measured by the
    // real guard.
    // `CheckoutPaymentHandoff` gains `providerPaymentId`, the gateway
    // PaymentIntent the payer SDK mounts on: +1 property. Measured by the real
    // guard.
    // Peable seller onboarding brings four of them back on the new rail
    // (`SellerPaymentSettings` without its country allow-list,
    // `ProviderOnboardingLink`, `ProviderAccountStatus` without `revokedAt` or a
    // payout schedule, `ProviderAccountRequirements`): +4 types, +23
    // properties. Measured by the real guard.
    // The paid-tool foundation adds `StoreCapabilityView` and
    // `StoreCapabilitiesView` (#89): +2 types, +10 properties. Measured by the
    // real guard.
    // Competitive price analytics adds `store-price-analytics.ts` (#89): +1
    // module, +13 types, +64 properties. Measured by the real guard.
    // Named POS registers add `pos-register.ts` and
    // `CompleteDraftOrderInput.registerId` (#89): +1 module, +7 types, +23
    // properties. Measured by the real guard.
    // Scheduled exports add `data-export.ts` (schedule and run views, their
    // inputs, the download view): +1 module, +11 types, +42 properties.
    // Measured by the real guard.
    // The checkout conversion report (`advanced_demand_analytics`) adds one
    // module, `conversion-report.ts`: +1 module, +9 types, +34 properties.
    // Measured by the real guard.
    // Automation rules (#89, `automation_rules`) add `automation-rule.ts`: +1
    // module, +9 types, +38 properties. Measured by the real guard.
    // Advanced merchandising rules (#89, `merchandising-rule.ts`) add one module
    // with their vocabulary and DTOs, and `MAX_LISTINGS_BY_ID` beside
    // `ListingQuery`: +1 module, +13 types, +69 properties. Measured by the real guard.
    // Replenishment planning (#89 `replenishment_planning`) adds
    // `replenishment.ts` (settings, overrides, plan rows and the plan): +1
    // module, +11 types, +60 properties. Measured by the real guard.
    // Price-signal time coverage (#82/#89) names the four sample floors as
    // `PriceSampleShortfallReason` in `price-signals.ts` and states
    // `StorePriceAnalyticsSemantics.minCoverageDays`: +1 type, +1 property.
    // Measured by the real guard.
    // Checkout refusal details (`common.ts`: `ApiResponse.details`,
    // `RefusedCheckoutSeller`, `SellersNotPaymentReadyErrorDetails`,
    // `ApiErrorDetails`): +3 types, +5 properties. Measured by the real guard.
    // The marketplace commission (ADR 0018) types `MerchantOrder.marketplaceFee`,
    // the fee snapshot the single-order read already sent: +1 property.
    // Measured by the real guard.
    // A private seller's fee acceptance (ADR 0018 D3) names its refusal:
    // `SellersNotActivatedErrorDetails` joins `ApiErrorDetails` (`reason`,
    // `sellers`); `StoreFeeScheduleView` is renamed `SellerFeeScheduleView`,
    // moving no count: +1 type, +2 properties. Measured by the real guard.
    // How a cart line is delivered (`CartLineDelivery`, `CartItemDTO.delivery`)
    // and the plan checkout paid in Peable's sheet (`MerchantPlanCheckoutView`,
    // five fields): +2 types, +6 properties. Measured by the real guard.
    // FairCoin is always offered (ADR 0019): `CheckoutPaymentRail`,
    // `FaircoinUnavailableReason`, `FaircoinNetwork`, `CheckoutFaircoinInstruction`,
    // `FaircoinSellerState`, `SellerFaircoinStatus` and
    // `FaircoinCheckoutUnavailableErrorDetails`, with the handoff's `rail` and
    // `faircoin` and `SellerPaymentSettings.faircoin`: +7 types, +16 properties.
    // Measured by the real guard.
    // One Peable checkout session per cart (ADR 0021): the handoff carries the
    // session, not a single payment's FairCoin instruction: -2 properties net.
    // Measured by the real guard.
    // A FairCoin-started plan renews by invoice (Peable ADR 0021 D3):
    // `SubscriptionCollectionMethod` and `MerchantSubscriptionView`'s
    // `collectionMethod` and `nextInvoiceDueAt`: +1 type, +2 properties.
    // Measured by the real guard.
    // SEO M1: an offer carries its own currency, so `SeoVisibleFacts.offerCurrency`
    // is gone: -1 property. Measured by the real guard.
    // SEO M6: `SecondHandRead`, `SeoVisibleOffer.sellerKind`, the `second_hand`
    // routes and the `listing_removed` redirect reason: +1 type, +12 properties.
    // Measured by the real guard.
    // SEO M4: `SeoDirectoryEntry` and `SeoDirectoryRead`, and `SeoVisibleFacts`
    // `itemList` and `sectionsOnly`: +2 types, +6 properties. Measured by the
    // real guard.
    // SEO M3: `SeoBodyChart`, `PriceTrackerDrop`, `PriceTrackerProduct` and
    // `PriceTrackerRead`, the `SeoVisibleOffer` freshness/shipping/seller fields,
    // `SeoVisibleFacts` documentTitle/metaDescription/brandPath/specifications,
    // the `gone` resolution: +4 types, +38 properties. Measured by the real guard.
    // SEO M2: the server-rendered body — `SeoBodyLink`, `SeoBodyTable` and
    // `SeoBodySection`, `SeoVisibleFacts.sections` and `SeoDocument.bodyHtml`:
    // +3 types, +13 properties. Measured by the real guard.

    // ADR 0022 (one direct-charge payment per seller): `CheckoutPaymentSummary`
    // (+1 type, +5 properties), `CheckoutResult.payments` and
    // `CheckoutPaymentStatus.payments` (+2 properties). Measured by the real guard.
    // The seller's payment terms (ADR 0022 D6): `SellerTermsStatus` (+1 type, +3
    // properties) and `SellerPaymentSettings.terms` (+1 property), and the
    // `urls` object's three. Measured by the real guard.

    'walked 152 contract module(s), 2545 exported type(s), 8636 property signature(s)',
    'check A arms exercised by real declarations: 6/9',
  ],
});

/* -------------------------------------------------------------------------- */
/*  check A — every vocabulary arm, driven through the REAL file walk           */
/* -------------------------------------------------------------------------- */

const LIVE_ARMS = [
  'category',
  'productType',
  'brand',
  'brandName',
  'controlledValue',
  'categoryName',
];
const CONTROL_ONLY_ARMS = ['optionName', 'attributeName', 'productTypeName'];

for (const field of [...LIVE_ARMS, ...CONTROL_ONLY_ARMS]) {
  const live = LIVE_ARMS.includes(field);
  check(
    `check A — a NEW \`${field}: string\` in a real contract module turns it RED ` +
      `(${live ? 'an arm with live matches' : 'an arm with NO live match'})`,
    (root) => {
      mutate(root, `${CONTRACT_RELATIVE}/product.ts`, (source) =>
        append(source, `export interface MutantSurface {\n  ${field}: string;\n}`),
      );
    },
    {
      expect: 'red',
      mentions: ['NEW ambiguous public catalog contract', `product.ts:MutantSurface.${field}`],
    },
  );
}

check(
  'check A — the typed replacement beside it does NOT turn it red',
  (root) => {
    mutate(root, `${CONTRACT_RELATIVE}/product.ts`, (source) =>
      append(
        source,
        'export interface MutantTyped {\n  categoryId: string;\n  productTypeKey: string;\n' +
          '  attributeDefinitionId: string;\n  categorySlug: string;\n}',
      ),
    );
  },
  { expect: 'green' },
);

check(
  'check A — a closed union is not a bare string',
  (root) => {
    mutate(root, `${CONTRACT_RELATIVE}/product.ts`, (source) =>
      append(source, "export interface MutantUnion {\n  category: 'a' | 'b';\n}"),
    );
  },
  { expect: 'green' },
);

check(
  'check A — an UNEXPORTED type is not a public contract',
  (root) => {
    mutate(root, `${CONTRACT_RELATIVE}/product.ts`, (source) =>
      append(source, 'interface MutantPrivate {\n  category: string;\n}'),
    );
  },
  { expect: 'green' },
);

// The other half of the case directly above: an unexported type is invisible
// ALONE, but not once an exported type `extends` it — `DiscoverySectionBase`'s
// real shape (never exported on its own, extended by eight published section
// kinds). Named under the BASE, `MutantBase.category`, never the extending
// `MutantSurface` — resolving inheritance is not re-homing the field.
check(
  'check A — a NEW ambiguous field on a NON-EXPORTED base an exported type extends turns it RED',
  (root) => {
    mutate(root, `${CONTRACT_RELATIVE}/product.ts`, (source) =>
      append(
        source,
        'interface MutantBase {\n  category: string;\n}\n' +
          'export interface MutantSurface extends MutantBase {\n  id: string;\n}',
      ),
    );
  },
  {
    expect: 'red',
    mentions: ['NEW ambiguous public catalog contract', 'product.ts:MutantBase.category'],
  },
);

// An EXPORTED base is scanned once, at its OWN top-level visit — the
// inheritance resolution explicitly skips an already-exported base (see
// `resolveInheritedBases`), so this must not report the field twice or under
// the wrong owner.
check(
  "check A — an EXPORTED base an exported type extends is scanned under its own name, not the subtype's",
  (root) => {
    mutate(root, `${CONTRACT_RELATIVE}/product.ts`, (source) =>
      append(
        source,
        'export interface MutantExportedBase {\n  category: string;\n}\n' +
          'export interface MutantSurface extends MutantExportedBase {\n  id: string;\n}',
      ),
    );
  },
  {
    expect: 'red',
    mentions: ['product.ts:MutantExportedBase.category'],
  },
);

check(
  'check A — a nested object literal is reached (the descent is what finds `optionValues`)',
  (root) => {
    mutate(root, `${CONTRACT_RELATIVE}/product.ts`, (source) =>
      append(source, 'export interface MutantNested {\n  rows: { category: string }[];\n}'),
    );
  },
  { expect: 'red', mentions: ['product.ts:MutantNested.rows.category'] },
);

// The shape that was invisible until the descent entered generic type
// arguments. `SellerPrefillField<{ key: string; value: string }>` is live on
// `SellerDraftPrefill.variantAttributes` — an attribute key/value pair — so the
// hole was one identifier away from hiding exactly what this gate is for. It
// was found by comparing this walker against a plain `forEachChild` collector,
// not by anything failing: the two disagreed by five members.
check(
  "check A — a type literal inside a GENERIC's type arguments is reached",
  (root) => {
    mutate(root, `${CONTRACT_RELATIVE}/product.ts`, (source) =>
      append(
        source,
        'export interface MutantGeneric {\n  prefill: SellerPrefillField<{ category: string }>;\n' +
          '  groups: Readonly<Record<string, { productType: string }>>;\n}',
      ),
    );
  },
  {
    expect: 'red',
    mentions: [
      'product.ts:MutantGeneric.prefill.category',
      'product.ts:MutantGeneric.groups.productType',
    ],
  },
);

check(
  "check B — an option pair inside a GENERIC's type arguments is reached",
  (root) => {
    mutate(root, `${CONTRACT_RELATIVE}/variant.ts`, (source) =>
      append(
        source,
        'export interface MutantGenericOption {\n' +
          '  optionValues: SellerPrefillField<{ name: string; value: string }>;\n}',
      ),
    );
  },
  { expect: 'red', mentions: ['variant.ts:MutantGenericOption.optionValues.name'] },
);

/* -------------------------------------------------------------------------- */
/*  check B — the `optionName` shape, which has no `optionName` spelling         */
/* -------------------------------------------------------------------------- */

check(
  'check B — a NEW option-shaped owner with a bare `name` turns it RED',
  (root) => {
    mutate(root, `${CONTRACT_RELATIVE}/variant.ts`, (source) =>
      append(source, 'export interface MutantOption {\n  name: string;\n  value: string;\n}'),
    );
  },
  {
    expect: 'red',
    mentions: ['variant.ts:MutantOption.name', 'variant.ts:MutantOption.value'],
  },
);

check(
  'check B — a NEW inline `optionValues: { name; value }[]` turns it RED',
  (root) => {
    mutate(root, `${CONTRACT_RELATIVE}/variant.ts`, (source) =>
      append(
        source,
        'export interface MutantLine {\n  optionValues: { name: string; value: string }[];\n}',
      ),
    );
  },
  { expect: 'red', mentions: ['variant.ts:MutantLine.optionValues.name'] },
);

check(
  'check B — the plural `axes` is matched, not only `axis`',
  (root) => {
    mutate(root, `${CONTRACT_RELATIVE}/variant.ts`, (source) =>
      append(source, 'export interface MutantAxes {\n  axes: { value: string }[];\n}'),
    );
  },
  { expect: 'red', mentions: ['variant.ts:MutantAxes.axes.value'] },
);

check(
  'check B — a substring is not a word: `taxes`, `taxonomy` and `adoptions` stay green',
  (root) => {
    mutate(root, `${CONTRACT_RELATIVE}/variant.ts`, (source) =>
      append(
        source,
        'export interface MutantTaxes {\n  taxes: { value: string }[];\n' +
          '  taxonomyRefinement: { name: string }[];\n  adoptions: { name: string }[];\n}',
      ),
    );
  },
  { expect: 'green' },
);

check(
  'check B — the typed axis assignment is not an ambiguous option',
  (root) => {
    mutate(root, `${CONTRACT_RELATIVE}/variant.ts`, (source) =>
      append(
        source,
        'export interface MutantTypedAxis {\n' +
          '  optionValues: { attributeDefinitionId: string; normalizedValue: string }[];\n}',
      ),
    );
  },
  { expect: 'green' },
);

/* -------------------------------------------------------------------------- */
/*  the excused set, in the OTHER direction                                     */
/* -------------------------------------------------------------------------- */

check(
  'an excused contract that DISAPPEARS turns it RED — the retirement is when somebody reads the entry',
  (root) => {
    mutate(root, `${CONTRACT_RELATIVE}/listing.ts`, (source) => {
      // Byte-exact and COUPLED to the live declaration on purpose: the guard
      // below refuses rather than skipping when it stops matching, so editing
      // that docblock turns this case red with "the fixture premise moved"
      // instead of silently removing nothing and reporting a pass. It has
      // already fired once, on the commit that declared
      // `LEGACY_LISTING_CATEGORY_CONTRACT` beside the field.
      const target =
        '  /**\n' +
        '   * Category slug the listing belongs to (e.g. `electronics`) — the v1 spelling,\n' +
        '   * DERIVED on every read from the leaf of `listings.category_slugs` and stored\n' +
        '   * nowhere. See `LEGACY_LISTING_CATEGORY_CONTRACT` for what retires it.\n' +
        '   */\n' +
        '  category: string;\n';
      if (!source.includes(target)) {
        throw new Error('could not find `Listing.category` to remove — the fixture premise moved');
      }
      return source.replace(target, '');
    });
  },
  {
    expect: 'red',
    mentions: ['excuses `listing.ts:Listing.category` 1 time(s) but the walk found 0'],
  },
);

check(
  'a SECOND occurrence of an already-excused field turns it RED — one excuse cannot cover two',
  (root) => {
    mutate(root, `${CONTRACT_RELATIVE}/listing.ts`, (source) =>
      append(source, 'export interface Listing {\n  category: string;\n}'),
    );
  },
  { expect: 'red', mentions: ['occurs 2 time(s)', 'excuses 1'] },
);

/* -------------------------------------------------------------------------- */
/*  the vocabulary's producer                                                   */
/* -------------------------------------------------------------------------- */

check(
  'a NARROWED vocabulary turns it RED rather than silently scanning for less',
  (root) => {
    mutate(root, PRODUCER_RELATIVE, (source) =>
      source.replace(
        /const IDENTITY_SHAPED_FIELDS = \[[\s\S]*?\];/u,
        "const IDENTITY_SHAPED_FIELDS = ['categ' + 'ory'];",
      ),
    );
  },
  {
    expect: 'red',
    mentions: ['recovered 1 identity-shaped field name(s)', 'does not contain "optionName"'],
  },
);

check(
  'a RENAMED producer declaration turns it RED — an unmatched pattern is a failure, not a pass',
  (root) => {
    mutate(root, PRODUCER_RELATIVE, (source) =>
      source.replace(/IDENTITY_SHAPED_FIELDS/gu, 'RENAMED_IDENTITY_FIELDS'),
    );
  },
  { expect: 'red', mentions: ['no longer declares `IDENTITY_SHAPED_FIELDS`'] },
);

check(
  'an element the reader cannot FOLD turns it RED rather than being skipped',
  (root) => {
    mutate(root, PRODUCER_RELATIVE, (source) =>
      source.replace(
        'const IDENTITY_SHAPED_FIELDS = [',
        'const IDENTITY_SHAPED_FIELDS = [\n  SOME_IMPORTED_CONSTANT,',
      ),
    );
  },
  { expect: 'red', mentions: ['cannot fold'] },
);

check(
  'a MISSING producer turns it RED — the vocabulary is never copied into the guard',
  (root) => {
    rmSync(join(root, PRODUCER_RELATIVE));
  },
  { expect: 'red', mentions: ["could not read the vocabulary's producer"] },
);

/* -------------------------------------------------------------------------- */
/*  the floors                                                                  */
/* -------------------------------------------------------------------------- */

check(
  'a TRUNCATED contract surface turns it RED — a short walk reports a clean tree',
  (root) => {
    const dir = join(root, CONTRACT_RELATIVE);
    const files = readdirSync(dir).filter((name) => name.endsWith('.ts'));
    if (files.length < 100) throw new Error('the copied tree is already short — the premise moved');
    for (const name of files) {
      if (['listing.ts', 'variant.ts', 'index.ts'].includes(name)) continue;
      rmSync(join(dir, name));
    }
  },
  { expect: 'red', mentions: ['expected at least 110'] },
);

check(
  'an EMPTIED contract module turns it RED — an empty file scans as a clean one',
  (root) => {
    writeFileSync(join(root, `${CONTRACT_RELATIVE}/product.ts`), '');
  },
  { expect: 'red', mentions: ['product.ts is empty'] },
);

check(
  'a SUBDIRECTORY under the flat population turns it RED — a one-level read would skip it',
  (root) => {
    mkdirSync(join(root, `${CONTRACT_RELATIVE}/catalog`), { recursive: true });
    writeFileSync(
      join(root, `${CONTRACT_RELATIVE}/catalog/nested.ts`),
      'export interface Nested {\n  category: string;\n}\n',
    );
  },
  { expect: 'red', mentions: ['one level deep', 'catalog'] },
);

/* -------------------------------------------------------------------------- */
/*  verdict                                                                     */
/* -------------------------------------------------------------------------- */

const MINIMUM_CASES = 26;
if (cases < MINIMUM_CASES) {
  failures.push(
    `ran ${cases} case(s) but expected at least ${MINIMUM_CASES}. A self-test that stopped running ` +
      'its cases prints the same success line as one that ran them all.',
  );
}

if (failures.length > 0) {
  console.error(`\ntest-validate-catalog-identity-contracts: ${failures.length} failure(s)\n`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log(
  `\ntest-validate-catalog-identity-contracts: OK — ${cases} cases; every vocabulary arm, both ` +
    'checks, both directions of the excused set, the producer and every floor fire on a real ' +
    'copy of the tree.',
);
