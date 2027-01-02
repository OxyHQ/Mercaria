/**
 * @mercaria/ui — shared presentational UI for Mercaria.
 *
 * Consumed FROM SOURCE (no dist build): apps import directly from this barrel,
 * and the metro/tsconfig/tailwind wiring resolves `@mercaria/ui` to `src/`.
 * Everything here is presentational (DTOs in, classes out) — no app data
 * fetching and no routing.
 *
 * The one thing that is not presentational is the LOCALE REGISTRY (`./i18n`,
 * #398): which locales exist, how a device tag resolves to one, and the store
 * shape a screen reads. It lives here because three apps consume this package
 * from source and three copies of "which languages exist" is three answers that
 * drift. It carries no app STRINGS — those stay in each app's own
 * `lib/i18n/locales/*.json`.
 */

// ---------------------------------------------------------------------------
// Helpers / hooks
// ---------------------------------------------------------------------------
export { cn } from './lib/cn';
export { Image, type ImageProps } from './components/ui/image';

// ---------------------------------------------------------------------------
// The locale registry (#398). ONE supported-locale tuple, ONE alias policy and
// ONE fallback chain for the storefront, the dashboard and the POS.
// ---------------------------------------------------------------------------
export {
  DEFAULT_LOCALE,
  LOCALE_ALIASES,
  LOCALE_ENDONYMS,
  SUPPORTED_LOCALES,
  type SupportedLocale,
} from './i18n/locales';
export {
  createAppI18n,
  mergeSharedUiCopy,
  resolveDeviceLocale,
  shippedLocales,
  type AppLocaleBundles,
  type Translate,
} from './i18n/create-app-i18n';
export {
  createI18nStore,
  type CreateI18nStoreOptions,
  type I18nStoreState,
} from './i18n/create-i18n-store';
// ---------------------------------------------------------------------------
// This package's OWN reader-facing copy (#437). The bundles are merged into
// each app's i18n instance under the reserved `ui` namespace; the provider
// hands this package's components the app's `t`, so one locale is in force per
// app rather than a second one here that could disagree with the screen. Each
// app's root layout mounts the provider, and `validate:i18n-strings` fails the
// build if one stops.
// ---------------------------------------------------------------------------
export {
  SharedUiTranslationProvider,
  useSharedUiLocale,
  useSharedUiTranslation,
  type SharedUiTranslationProviderProps,
} from './i18n/ui-translation';
// `./i18n/shared-copy`'s `SHARED_UI_COPY` is deliberately NOT exported here.
// It is the DATA `mergeSharedUiCopy` merges, and an app that could reach it
// could read a sentence out of it directly — which is the per-screen use that
// bypasses the app's own locale entirely. The rule it shares with `isolateBidi`
// below is that an export with no consumer is an invitation; `isolateBidi` now
// has one, and this does not.

// ---------------------------------------------------------------------------
// Layout direction (#434). Split in two on purpose: the DECISION (`isRtlLocale`)
// imports nothing, which is what lets `validate:rtl-classes` run the REAL
// function — none of these packages has a test runner, so a guard script is the
// only place a property of theirs can be asserted. The APPLICATION needs
// `I18nManager` and so cannot run outside a bundler.
//
// It reads the locales an app SHIPS, which is the same invariant #437's merge
// keeps from the other side: shared copy is intersected with what the app ships,
// never unioned, so an app can neither gain a locale it cannot mirror nor mirror
// one it does not ship.
// ---------------------------------------------------------------------------
export { isRtlLocale, languageOf, RTL_LANGUAGE_CODES } from './i18n/rtl-locales';
export { syncLayoutDirection, type DirectionSyncResult } from './i18n/layout-direction';
export { useShopControlProps, type ShopControlProps } from './lib/useShopControlProps';
export { useColorScheme } from './lib/useColorScheme';
export { useSidebarCollapse } from './lib/useSidebarCollapse';
export { useRefreshOnReturn } from './lib/use-refresh-on-return';

// Settings is one Bloom `SettingsModal` per app (the Oxy-wide surface). The
// provider and the hook every screen opens it with live here; the dialog and its
// shared pages are the `@mercaria/ui/settings` subpath, loaded on first open.
export {
  SettingsDialogProvider,
  useSettingsDialog,
  type SettingsDialog,
  type SettingsDialogProviderProps,
  type SettingsDialogState,
} from './settings/SettingsDialogProvider';

// `./lib/bidi`'s `isolateBidi` is deliberately NOT exported from this BARREL,
// and #740 gave it a consumer without changing that. The reason is now sharper
// than "an export with no consumer is an invitation": this barrel reaches
// `react-native`, whose Flow `index.js` Rollup cannot parse, so a module that
// imports it cannot be executed by any of the three apps' vitest runners. An
// export here would be reachable only from code no test can run.
//
// It is published as the subpath `@mercaria/ui/lib/bidi` instead, whose one
// consumer is `packages/dashboard/lib/authoring/untranslated.ts` — a Latin
// catalogue key interpolated into a possibly-Arabic sentence, which is the
// "Latin brand name in an Arabic sentence" case this note used to anticipate.
// That module is the wizard's single chokepoint and applies it once, so this
// does not reopen per-screen use.
//
// The nine formatters below apply it internally (#429 item 1), so a caller of
// one never needs it.
//
// Each takes a REQUIRED `locale` (#500). A SCREEN should reach them through
// `useFormatters()`, which binds the locale the app already publishes; the bare
// functions are for callers that are not components and already hold one
// (`packages/frontend/lib/catalog/specifications.ts`, and the guard scripts,
// which import them by path rather than through this barrel).
export {
  formatDistance,
  formatMoney,
  formatPercent,
  formatRating,
  formatReviewCount,
  formatSourceMoney,
  type ProductSummary,
} from './lib/format';
export { useFormatters, type Formatters } from './lib/use-formatters';

// Dates (#488) and country names (#489) are their OWN modules rather than part
// of `./lib/format`, split by subject — see each module's note. They are
// re-exported from the same barrel, so no consumer's import changed when they
// moved out of `format.ts`.
export { formatDate, formatDateTime, formatWeekday } from './lib/date';
export { formatRegionName } from './lib/region';

// ---------------------------------------------------------------------------
// Item condition (#90) — the TRANSLATION KEYS for the shared taxonomy's copy.
// The taxonomy keys live in `@mercaria/shared-types` and are frozen; the
// sentences live in `./i18n/locales/*.json` and are deliberately not, which is
// what "stored keys stay stable when copy changes" means in practice. Resolve
// one with an app's `t`, or `useSharedUiTranslation()` inside this package.
// ---------------------------------------------------------------------------
export {
  CONDITION_A11Y_LABEL_KEY,
  CONDITION_DISCLAIMER_KEY,
  CONDITION_EXPLANATION_KEYS,
  CONDITION_GROUP_LABEL_KEYS,
  CONDITION_LABEL_KEYS,
  CONDITION_NOT_STATED_KEY,
  CONDITION_SELLER_WORDING_KEY,
  conditionExplanationKey,
  conditionGroupLabelKey,
  conditionLabelKey,
} from './lib/condition';

// ---------------------------------------------------------------------------
// Facet rail copy (#367) — the half of `FacetLabel` the SERVER deliberately
// does not hold. `services/facets/labels.ts` reports a commerce dimension and
// the taxonomy refinement as `{ text: <machine key>, source: 'stable_key' }`,
// because Mercaria has no localization row for a concept with no entity behind
// it. A rail rendering `label.text` for one of those shows a shopper
// `offer_price`. `facetStableBucketText` and `facetTitleLabelKey` are that
// missing copy, and `validate:facet-label-copy` fails the build if a client
// renders one of those labels without them.
// ---------------------------------------------------------------------------
export {
  FACET_AVAILABILITY_LABEL_KEYS,
  FACET_CHANNEL_LABEL_KEYS,
  FACET_MARKET_ANY_BUCKET,
  FACET_MARKET_ANY_LABEL_KEY,
  FACET_TITLE_LABEL_KEYS,
  facetBucketText,
  facetGroupText,
  facetStableBucketText,
  facetStrandedValueText,
  facetTitleLabelKey,
  facetTitleText,
  isFacetStableTitle,
  type FacetChannelBucket,
  type FacetStableTitle,
} from './lib/facet-labels';

// ---------------------------------------------------------------------------
// Offer comparison labels (#74) — the reader-facing copy for the labels and
// reason codes the ranking service emits. Same split as the condition taxonomy
// above and for the same reason: the reason CODE is what an impression and an
// operator trace carry, the sentence is what a shopper reads, and only one of
// the two is allowed to change without a contract change.
// ---------------------------------------------------------------------------
export {
  OFFER_LABEL_A11Y_WITH_BASIS_KEY,
  OFFER_LABEL_BADGE_WITH_BASIS_KEY,
  OFFER_LABEL_DAYS_KEY,
  OFFER_LABEL_EXPLANATION_KEYS,
  OFFER_LABEL_TEXT_KEYS,
  offerLabelExplanationKey,
  offerLabelTextKey,
} from './lib/offer-labels';

// ---------------------------------------------------------------------------
// Price signals (#82) — the reader-facing copy for the signals, the quality
// labels, the merchant competitiveness rows and the informational
// recommendations. Same split as the two above, with one addition of its own:
// there is a sentence per STATE, because "we could not tell" and "we looked and
// the condition does not hold" are different things to say and rendering one as
// the other is the dishonesty the whole domain exists to prevent.
// ---------------------------------------------------------------------------
export {
  MERCHANT_COMPETITIVENESS_TITLE_KEYS,
  MERCHANT_ELIGIBILITY_LOSS_KEYS,
  PRICE_POSITION_KEYS,
  PRICE_QUALITY_CONFIDENCE_KEYS,
  PRICE_QUALITY_LABEL_KEYS,
  PRICE_SIGNAL_DROP_BADGE_KEY,
  PRICE_SIGNAL_MEANING_KEYS,
  PRICE_SIGNAL_RECOMMENDATION_KEYS,
  PRICE_SIGNAL_TITLE_KEYS,
  PRICE_SIGNAL_UNMEASURED_KEYS,
  priceSignalAccessibleSummary,
  priceSignalBadgeTextKey,
} from './lib/price-signal-labels';

// ---------------------------------------------------------------------------
// Saved shopping agents (#97) — the reader-facing copy for what an agent
// watches, what one look concluded, why a stored observation is still on screen
// and why somebody was or was not told. Same split as the three above; the one
// thing it adds is a sentence per SUMMARY SOURCE, because a deterministic
// summary is the normal case and a surface that only spoke up when a model had
// been involved would make the ordinary one look degraded.
// ---------------------------------------------------------------------------
export {
  SHOPPING_AGENT_CHANNEL_POLICY_LABEL_KEYS,
  SHOPPING_AGENT_COMPLETENESS_LABEL_KEYS,
  SHOPPING_AGENT_DELIVERY_FAILURE_KEYS,
  SHOPPING_AGENT_FRESHNESS_LABEL_KEYS,
  SHOPPING_AGENT_INCOMPLETE_REASON_KEYS,
  SHOPPING_AGENT_JOB_EXPLANATION_KEYS,
  SHOPPING_AGENT_JOB_LABEL_KEYS,
  SHOPPING_AGENT_LIFECYCLE_EXPLANATION_KEYS,
  SHOPPING_AGENT_LIFECYCLE_LABEL_KEYS,
  SHOPPING_AGENT_NOTIFICATION_CHANNEL_LABEL_KEYS,
  SHOPPING_AGENT_NOTIFICATION_STATE_LABEL_KEYS,
  SHOPPING_AGENT_OBSERVATION_DISCLAIMER_KEY,
  SHOPPING_AGENT_OPTIMALITY_LABEL_KEYS,
  SHOPPING_AGENT_OUTCOME_EXPLANATION_KEYS,
  SHOPPING_AGENT_OUTCOME_LABEL_KEYS,
  SHOPPING_AGENT_PRICE_BASIS_LABEL_KEYS,
  SHOPPING_AGENT_STATE_LABEL_KEYS,
  SHOPPING_AGENT_SUMMARY_SOURCE_KEYS,
  SHOPPING_AGENT_SUPPRESSION_REASON_KEYS,
  SHOPPING_AGENT_TRIGGER_SOURCE_LABEL_KEYS,
  shoppingAgentJobExplanation,
  shoppingAgentJobLabel,
} from './lib/shopping-agent-labels';

// ---------------------------------------------------------------------------
// Commercial disclosures (#129) — the reader-facing copy for who is selling,
// who is paid and what rights come with the purchase. Same split again: the
// disclosure KEY is what a placed order's role snapshot pins and what the
// server's `commercialDisclosureKeys` decides, and the sentence is what a
// shopper reads. A screen renders the list the server composed; it never
// decides a legal role for itself.
// ---------------------------------------------------------------------------
export {
  COMMERCIAL_DISCLOSURE_EXPLANATION_KEYS,
  COMMERCIAL_DISCLOSURE_LABEL_KEYS,
  RETAIL_BLOCK_REASON_EXPLANATION_KEYS,
  RETAIL_ORDER_PROGRESS_EXPLANATION_KEYS,
  RETAIL_ORDER_PROGRESS_LABEL_KEYS,
  RETAIL_UNQUOTED_EXPLANATION_KEYS,
  commercialDisclosureExplanation,
  commercialDisclosureLabel,
  commercialSellerLabel,
  retailOrderProgressExplanation,
  retailOrderProgressLabel,
} from './lib/commercial-copy';

// ---------------------------------------------------------------------------
// App shell — the per-page wrapper, and lucide glyphs in Bloom's chrome. The
// layout itself (navigation, drawer, bottom bar, content panel) is Bloom's
// `AppShell` (`@oxy.so/bloom/app-shell`), mounted by each app's `(app)` layout.
// ---------------------------------------------------------------------------
export {
  ScreenShell,
  type ScreenShellProps,
} from './components/shell/ScreenShell';
export {
  ViewportScrollView,
  type ViewportScrollViewProps,
} from './components/shell/ViewportScrollView';
export {
  toBloomIcon,
  toBloomFieldIcon,
  LucideGlyph,
  type LucideGlyphProps,
} from './lib/bloom-icon';

// ---------------------------------------------------------------------------
// Dual-currency display
// ---------------------------------------------------------------------------
export {
  PriceDisplay,
  usePriceText,
  type PriceDisplayProps,
  type PriceText,
} from './components/PriceDisplay';
export {
  FxProvider,
  useFx,
  type FxContextValue,
  type FxProviderProps,
} from './components/FxContext';

// ---------------------------------------------------------------------------
// UI primitives
// ---------------------------------------------------------------------------
export { Text, type TextProps } from './components/ui/text';
export { Avatar, AvatarFallback, AvatarImage } from './components/ui/avatar';
export { Icon } from './components/ui/icon';
export { ColorPicker } from './components/ui/color-picker';
export { SourceBadge, type SourceBadgeProps } from './components/ui/source-badge';
// Connector provenance's other half (#420): which fields a merchant's own edits
// pinned against a later sync, and what that means while the channel's
// "Keep my local edits" switch is where it is. Read-only by design — see the
// component's note on why there is no unpin control here.
export {
  ConnectorPinNotice,
  type ConnectorPinNoticeProps,
} from './components/ui/connector-pin-notice';
export {
  CONNECTOR_PIN_EFFECT_KEYS,
  CONNECTOR_PIN_LABEL_KEYS,
  CONNECTOR_PIN_RELEASE_KEY,
  CONNECTOR_PIN_TITLE_KEY,
  CONNECTOR_PIN_UNNAMED_KEY,
  CONNECTOR_PROVIDER_LABEL_KEYS,
  CONNECTOR_SYNCED_FROM_KEY,
  type ConnectorPinEffect,
} from './lib/connector-labels';

// ---------------------------------------------------------------------------
// Marketplace presentational components
// ---------------------------------------------------------------------------
export { CatalogImage } from './components/marketplace/CatalogImage';
export { NoPhotoPlaceholder } from './components/marketplace/NoPhotoPlaceholder';
export { SoldOutLabel } from './components/marketplace/SoldOutLabel';
export {
  ProductCard,
  type ProductCardProps,
  type ProductLinkRenderer,
} from './components/marketplace/ProductCard';
// Every rating renders `@oxy.so/bloom/rating` through `useRatingDisplay`; over a
// brand colour the caller passes Bloom's `color` / `starColor` / `emptyStarColor`.
export {
  useRatingDisplay,
  type RatingDisplay,
  type RatingDisplayInput,
} from './lib/rating-display';
export {
  ProductCarousel,
  type ProductCarouselProps,
} from './components/marketplace/ProductCarousel';
export { ProductShelf, type ProductShelfProps } from './components/marketplace/ProductShelf';
export { CategoryTileGrid, type CategoryShortcut } from './components/marketplace/CategoryTileGrid';
export { CurationCard, CurationImage } from './components/marketplace/CurationCard';
export { EditorialCuration, type EditorialStory } from './components/marketplace/EditorialCuration';
export {
  ShopNavigationIcon,
  shopNavigationIcon,
  type ShopNavigationIconName,
} from './components/marketplace/ShopNavigationIcon';
export { ShopDetailIcon } from './components/marketplace/ShopDetailIcon';
export { useShelfCarouselProps } from './lib/shelf-carousel';
export { ListingSaveProvider } from './components/marketplace/ListingSaveProvider';
export {
  FeeScheduleTerms,
  type FeeScheduleTermsProps,
} from './components/marketplace/FeeScheduleTerms';
export {
  FaircoinSellerPayments,
  type FaircoinSellerAudience,
  type FaircoinSellerPaymentsProps,
} from './components/marketplace/FaircoinSellerPayments';
export { CategoryPills, type CategoryPillsProps } from './components/marketplace/CategoryPills';
export {
  SellerTermsAcceptance,
  type SellerTermsAcceptanceProps,
} from './components/marketplace/SellerTermsAcceptance';
export {
  MerchantCard,
  type MerchantCardProps,
  type MerchantLinkRenderer,
} from './components/marketplace/MerchantCard';
export {
  MerchantCarousel,
  type MerchantCarouselProps,
} from './components/marketplace/MerchantCarousel';
export {
  SectionHeader,
  type SectionHeaderProps,
} from './components/marketplace/SectionHeader';
export {
  CartLineItem,
  type CartLineItemProps,
} from './components/marketplace/CartLineItem';
export {
  MerchantCartCard,
  type MerchantCartCardProps,
} from './components/marketplace/MerchantCartCard';
export { CartShelf, type CartShelfProps } from './components/marketplace/CartShelf';
export { ThreadShelf, type ThreadShelfItem } from './components/marketplace/ThreadShelf';
export {
  CategoryMosaicShelf,
  type CategoryMosaicGroup,
} from './components/marketplace/CategoryMosaicShelf';

// ---------------------------------------------------------------------------
// Product detail page (PDP) presentational components
// ---------------------------------------------------------------------------
export { IncentiveHalo, type IncentiveHaloProps } from './components/marketplace/IncentiveHalo';
export {
  MerchantHeader,
  type MerchantHeaderProps,
} from './components/marketplace/MerchantHeader';
export { DemandPill, type DemandPillProps } from './components/marketplace/DemandPill';
export { OfferCard, type OfferCardProps } from './components/marketplace/OfferCard';
// One row of the saved list (#80) — a canonical PRODUCT save or an exact
// LISTING save, rendered as visibly different things because they are.
export {
  SavedItemCard,
  type SavedItemCardProps,
} from './components/marketplace/SavedItemCard';
export {
  PriceAlertCard,
  type PriceAlertCardProps,
} from './components/marketplace/PriceAlertCard';
// One saved shopping agent (#97) and one of its appended observations. Two
// components rather than one, because a superseded finding is still rendered
// under an agent that has since moved on — the card says what is being watched,
// the finding card says what was seen and when it stopped being true.
export {
  ShoppingAgentCard,
  type ShoppingAgentCardProps,
} from './components/marketplace/ShoppingAgentCard';
export {
  ShoppingAgentFindingCard,
  type ShoppingAgentFindingCardProps,
} from './components/marketplace/ShoppingAgentFindingCard';
export {
  ProductGallery,
  type ProductGalleryImage,
  type ProductGalleryProps,
  type ProductGalleryHandle,
} from './components/marketplace/ProductGallery';
export { BundleContents, type BundleContentsProps } from './components/marketplace/BundleContents';
export {
  BundleRecommendations,
  type BundleRecommendationsProps,
} from './components/marketplace/BundleRecommendations';
export {
  VariantSwatches,
  type VariantSwatchesProps,
} from './components/marketplace/VariantSwatches';
export {
  PurchaseOptions,
  type PurchaseOptionsProps,
} from './components/marketplace/PurchaseOptions';
export {
  PurchasePlanPicker,
  type PurchasePlan,
  type PurchasePlanPickerProps,
  type PurchasePlanSelection,
} from './components/marketplace/PurchasePlanPicker';
export { ReviewCard, type ReviewCardProps } from './components/marketplace/ReviewCard';
export {
  ProductSpecificationGrid,
  type ProductSpecification,
} from './components/marketplace/ProductSpecificationGrid';
export {
  CartFlightProvider,
  CartFlightTarget,
  useCartFlight,
  type CartFlightRect,
} from './components/marketplace/CartFlight';
export {
  ReviewSummaryCard,
  type RatingDistribution,
  type ReviewSummaryCardProps,
} from './components/marketplace/ReviewSummaryCard';
export { ReviewAccordionAccessory } from './components/marketplace/ReviewAccordionAccessory';
export {
  ConditionBadge,
  type ConditionBadgeProps,
} from './components/marketplace/ConditionBadge';
// An OFFER's condition, which may be `unknown` — a different type and a
// different sentence from a listing's, because most external feeds publish no
// condition at all and "New" is what a shared fallback would render for them.
export {
  OfferConditionBadge,
  type OfferConditionBadgeProps,
} from './components/marketplace/OfferConditionBadge';
// One #74 comparison label, rendered from the award that earned it. Here rather
// than in an app because the COPY it reads already lives here (`offer-labels`),
// and a badge whose words and whose component sit in different packages is a
// copy change that ships without the thing it describes.
export {
  OfferLabelBadge,
  type OfferLabelBadgeProps,
} from './components/marketplace/OfferLabelBadge';

// ---------------------------------------------------------------------------
// Natural-language search interpretation (#95). Presentational only: the three
// ORIGIN voices are rendered distinctly, because "never pretend a model
// inference was explicitly stated by the user" is a rendering decision as much
// as a data one — and removing a chip is a CALLBACK, so whether it re-parses,
// re-searches or both stays the app's decision.
// ---------------------------------------------------------------------------
export {
  SearchClarification,
  SearchInterpretation,
  type InterpretationChip,
  type InterpretationGap,
  type InterpretationOrigin,
  type SearchClarificationProps,
  type SearchInterpretationProps,
} from './components/marketplace/SearchInterpretation';

// #96's grounded comparison and basket surfaces. Here rather than in an app
// because the COPY they read (`comparison-labels`) lives here, and because all
// three apps eventually render a comparison — a component whose words and whose
// markup sit in different packages is a copy change that ships without the
// thing it describes.
export {
  ComparisonTableView,
  type ComparisonTableViewProps,
} from './components/marketplace/ComparisonTableView';
export {
  ComparisonExplanationBlock,
  type ComparisonExplanationBlockProps,
} from './components/marketplace/ComparisonExplanationBlock';
export {
  BasketPlanCard,
  type BasketPlanCardProps,
} from './components/marketplace/BasketPlanCard';
export {
  BASKET_OPTIMALITY_APPROXIMATE_KEY,
  BASKET_OPTIMALITY_PROVEN_KEY,
  COMPARISON_CELL_A11Y_KEY,
  COMPARISON_CELL_INFERRED_A11Y_KEY,
  COMPARISON_CELL_INFERRED_NOTE_KEY,
  COMPARISON_EXPLANATION_FALLBACK_NOTICE_KEY,
  COMPARISON_LIST_SEPARATOR_KEY,
  basketApproximationTextKey,
  basketReasonTextKey,
  basketResultDefinitionKey,
  basketResultTextKey,
  comparisonNotApplicableTextKey,
  comparisonUnavailableTextKey,
  comparisonUnknownTextKey,
  explanationRejectionTextKey,
} from './lib/comparison-labels';
// ---------------------------------------------------------------------------
// Brand and product-family pages (#72) — a CANONICAL product card and the
// verified-relationship badge. Separate from `ProductCard`, which renders one
// seller's LISTING: this one renders a product the marketplace as a whole
// sells, so it carries a representative price and an offer count rather than a
// price and a save affordance.
// ---------------------------------------------------------------------------
export {
  CanonicalOfferSummary,
  CanonicalProductCard,
  type CanonicalProductCardProps,
} from './components/marketplace/CanonicalProductCard';
export {
  OfficialChannelBadge,
  type OfficialChannelBadgeProps,
} from './components/marketplace/OfficialChannelBadge';

// ---------------------------------------------------------------------------
// Commercial disclosures (#129) — the disclosure list a screen renders
// exactly as the server composed it. Here rather than in an app because the
// COPY it reads (`commercial-copy`) lives here, and because all three apps
// eventually render a disclosure — a component whose words and whose markup
// sit in different packages is a copy change that ships without the thing it
// describes.
// ---------------------------------------------------------------------------
export {
  SellerTypeBadge,
  type SellerTypeBadgeProps,
} from './components/marketplace/SellerTypeBadge';
export {
  PrivateSellerNotice,
  type PrivateSellerNoticeProps,
} from './components/marketplace/PrivateSellerNotice';
export {
  TraderIdentityBlock,
  type TraderIdentityBlockProps,
} from './components/marketplace/TraderIdentityBlock';
export {
  CommercialDisclosure,
  type CommercialDisclosureProps,
} from './components/marketplace/CommercialDisclosure';

// ---------------------------------------------------------------------------
// Location publication, nearby discovery and collection (#93) — the copy and
// the two renderers all three apps could need.
//
// Same split as every taxonomy above: the KEYS are `@mercaria/shared-types`
// unions that columns, CHECKs and wire contracts carry, and the sentences are
// here so a wording change touches no stored value. Every map is exhaustive
// over its union, so a member added to `pickup.ts` fails THIS package's
// typecheck rather than rendering a blank chip at a collection counter.
//
// `PICKUP_BLOCK_REASON_KEYS` is the one export here a storefront must not
// render: it is merchant-facing, and `describeBuyerPickupBlock` beside it is
// what a buyer-facing surface calls instead (`docs/pickup.md` §2).
// ---------------------------------------------------------------------------
export {
  GOWAY_PLACE_LINK_A11Y_KEY,
  GOWAY_PLACE_LINK_KEY,
  LOCATION_AVAILABILITY_EXPLANATION_KEYS,
  LOCATION_AVAILABILITY_KEYS,
  ORDER_PICKUP_STATE_EXPLANATION_KEYS,
  ORDER_PICKUP_STATE_KEYS,
  PICKUP_BLOCK_REASON_KEYS,
  PICKUP_DISTANCE_BAND_KEYS,
  PICKUP_IDENTITY_REQUIREMENT_KEYS,
  PICKUP_PAYMENT_REQUIREMENT_KEYS,
  describeBuyerPickupBlock,
  describeOpenState,
  describeStockConfirmed,
  formatPublicAddress,
  type BuyerPickupBlockCopy,
} from './lib/pickup-labels';
// The referral partner dashboard's reader-facing copy (#147). Labels and
// sentences only — no colour map, because #147 accessibility rule 2 asks that
// a financial state not depend on one, and a surface wanting colour writes it
// beside the label so a reviewer can see the label carries the meaning alone.
export {
  REFERRAL_OUTSTANDING_KEYS,
  REFERRAL_PAYOUT_STATUS_KEYS,
  REFERRAL_REWARD_STATE_EXPLANATION_KEYS,
  REFERRAL_REWARD_STATE_LABEL_KEYS,
  describeMetric,
  describeRewardBasis,
  describeWithheldRows,
} from './lib/referral-labels';
export {
  NearbyLocationCard,
  type NearbyLocationCardProps,
} from './components/marketplace/NearbyLocationCard';
export {
  PickupCollectionPanel,
  type PickupCollectionPanelProps,
} from './components/marketplace/PickupCollectionPanel';

// ---------------------------------------------------------------------------
// The discovery feed (explore, category and deals) renders through the
// marketplace components exported above — `ProductShelf`, `CategoryPills`,
// `MerchantCarousel`, `MerchantHeader`, `ProductCarousel` — because the
// storefront was built from the same reference and those already resolve it
// into this app's widths, card sizes and heading scale. Nine bespoke feed
// cards were added here and removed again: they re-derived their measurements
// from the raw capture and produced pages that matched no other screen.
//
// `FeedGrid` is the one that stayed. It is not a feed card; it is the wrapping
// grid the "see all" page (`/categories/:handle/s/:signal`) lays its product
// cards out in, and that screen is its only caller.
// ---------------------------------------------------------------------------
export { FeedGrid, type FeedGridProps } from './components/marketplace/FeedGrid';

// ---------------------------------------------------------------------------
// Digital commerce (#1015, ADR 0010) — the 3D preview, the technical panel, the
// licence summary and one line of a buyer's library.
//
// Here rather than in an app for the reason every taxonomy above is: the COPY
// these render (`./lib/digital-asset-labels`) lives here, keyed off
// `@mercaria/shared-types` unions, and every map is an exhaustive `Record` — so
// a ninth `DigitalLicenceRight` or a sixth `AssetRightStatus` fails THIS
// package's typecheck rather than rendering a blank row to a buyer.
//
// `AssetPreviewSource` is the one export here that is not a component or a copy
// map, and it is the load-bearing one: the public viewer's `source` prop takes
// NOTHING ELSE, and `admitAssetPreview` is the only constructor (the brand is a
// module-private symbol). That is how "#1015 W4: the public viewer must never
// require the paid source file to render" is held — by the type, at the call
// site — rather than by a `.filter()` inside a component that would have to be
// handed the paid files in order to drop them. `isPubliclyViewableAssetRole`
// and `isAssetPreviewFile` read the shared tuples and restate neither.
// ---------------------------------------------------------------------------
export {
  admitAssetPreview,
  assetPreviewKind,
  isAssetPreviewFile,
  isPubliclyViewableAssetRole,
  type AssetPreviewAdmission,
  type AssetPreviewCandidate,
  type AssetPreviewRefusalReason,
  type AssetPreviewSource,
} from './lib/asset-preview';
export {
  AssetPreviewViewer,
  type AssetModelRenderer,
  type AssetPreviewViewerProps,
  type AssetViewerViewState,
} from './components/marketplace/AssetPreviewViewer';
export {
  AssetTechnicalPanel,
  type AssetMeasuredFactRow,
  type AssetMeasuredFacts,
  type AssetSellerClaimRow,
  type AssetTechnicalPanelProps,
} from './components/marketplace/AssetTechnicalPanel';
export {
  AssetLicenceSummary,
  type AssetLicenceSummaryProps,
} from './components/marketplace/AssetLicenceSummary';
export {
  BuyerAssetRightCard,
  type BuyerAssetRightCardProps,
} from './components/marketplace/BuyerAssetRightCard';
// A file size and a bare count, each spelled for the reader's locale and each
// bidi-isolated (#429/#500). Their own modules rather than `./lib/format`,
// because `validate:bidi-isolation` censuses that file function-by-function and
// fails on one it has no case for — which this change cannot add. Both are
// therefore OUTSIDE that census: a stated residual, not a gap nobody noticed.
export { formatByteSize } from './lib/byte-size';
export { formatWholeNumber } from './lib/plain-number';
// The digital copy maps, exported for the same reason the condition and pickup
// maps are: an app resolves one with its own `t`, and `validate:facet-label-copy`'s
// sibling rule — a client never renders a machine key — needs somewhere to
// resolve it from.
export {
  ASSET_FACTS_CLAIMED_BADGE_KEY,
  ASSET_FACTS_CLAIMED_NOTE_KEY,
  ASSET_FACTS_CLAIMED_TITLE_KEY,
  ASSET_FACTS_MEASURED_BADGE_KEY,
  ASSET_FACTS_MEASURED_BY_KEY,
  ASSET_FACTS_MEASURED_NOTE_KEY,
  ASSET_FACTS_MEASURED_TITLE_KEY,
  ASSET_FACTS_NOT_MEASURED_KEY,
  ASSET_INSPECTION_VERDICT_KEYS,
  ASSET_LIBRARY_AVAILABLE_VERSION_KEY,
  ASSET_LIBRARY_DOWNLOADS_PAUSED_KEY,
  ASSET_LIBRARY_DOWNLOAD_A11Y_KEY,
  ASSET_LIBRARY_DOWNLOAD_ACTION_KEY,
  ASSET_LIBRARY_FILES_TITLE_KEY,
  ASSET_LIBRARY_GRANTED_ON_KEY,
  ASSET_LIBRARY_LICENCE_KEY,
  ASSET_LIBRARY_NOT_DOWNLOADABLE_KEY,
  ASSET_LIBRARY_PURCHASED_VERSION_KEY,
  ASSET_LIBRARY_UPDATE_AVAILABLE_KEY,
  ASSET_LICENCE_ADDITIONAL_TERMS_TITLE_KEY,
  ASSET_LICENCE_ATTRIBUTION_TITLE_KEY,
  ASSET_LICENCE_GRANTED_TITLE_KEY,
  ASSET_LICENCE_LIMITS_TITLE_KEY,
  ASSET_LICENCE_NOT_GRANTED_TITLE_KEY,
  ASSET_LICENCE_PROJECTS_KEY,
  ASSET_LICENCE_PROJECTS_UNLIMITED_KEY,
  ASSET_LICENCE_REVENUE_KEY,
  ASSET_LICENCE_REVENUE_UNLIMITED_KEY,
  ASSET_LICENCE_SEATS_KEY,
  ASSET_LICENCE_SEATS_UNLIMITED_KEY,
  ASSET_LICENCE_TITLE_KEY,
  ASSET_LICENCE_UPDATES_TITLE_KEY,
  ASSET_PREVIEW_REFUSAL_KEYS,
  ASSET_RIGHT_STATUS_KEYS,
  ASSET_VIEWER_ANIMATION_KEY,
  ASSET_VIEWER_ANIMATION_OFF_KEY,
  ASSET_VIEWER_CONTROLS_KEY,
  ASSET_VIEWER_FULLSCREEN_CLOSE_KEY,
  ASSET_VIEWER_FULLSCREEN_OPEN_KEY,
  ASSET_VIEWER_GESTURES_KEY,
  ASSET_VIEWER_NEVER_SOURCE_KEY,
  ASSET_VIEWER_NO_PREVIEW_KEY,
  ASSET_VIEWER_PREVIEW_A11Y_KEY,
  ASSET_VIEWER_RESET_KEY,
  ASSET_VIEWER_STATIC_ONLY_KEY,
  ASSET_VIEWER_STATIC_SMALL_SCREEN_KEY,
  ASSET_VIEWER_STATISTICS_KEY,
  ASSET_VIEWER_STREAMED_ONLY_KEY,
  ASSET_VIEWER_WIREFRAME_KEY,
  DIGITAL_LICENCE_ATTRIBUTION_KEYS,
  DIGITAL_LICENCE_AUTHORSHIP_KEYS,
  DIGITAL_LICENCE_RIGHT_KEYS,
  DIGITAL_LICENCE_UPDATE_POLICY_KEYS,
} from './lib/digital-asset-labels';

export { merchantImageSource } from './lib/shop-merchant-images';
export { resolveCatalogImage, resolveStoredImageUrl } from './lib/stored-image-url';

export {
  StoreOfferHeader,
  type StoreOfferHeaderProps,
} from './components/marketplace/StoreOfferHeader';

export {
  MarketplaceSheet,
  type MarketplaceSheetProps,
} from './components/marketplace/MarketplaceSheet';
export {
  ProductRichText,
  type ProductRichTextProps,
} from './components/marketplace/ProductRichText';
export { prepareProductDescription } from './lib/product-description';

export {
  ReviewMediaStrip,
  ReviewMediaViewer,
  ReviewMediaImage,
  type ReviewMediaViewerProps,
} from './components/marketplace/ReviewMedia';

export { placeAddressLine } from './lib/place-address';
