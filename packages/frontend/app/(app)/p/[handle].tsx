import { ProductMediaGallery } from '@/components/product/ProductMediaGallery';
import { ProductReviewMedia } from '@/components/product/ProductReviewMedia';
import { useImageResolver } from '@oxy.so/bloom/image-resolver';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, View, useWindowDimensions } from 'react-native';
import Head from 'expo-router/head';
import { Link, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import type {
  CanonicalProductPage,
  OfferComparisonIntent,
  ProductPageSeller,
} from '@mercaria/shared-types';
import { OFFER_COMPARISON_INTENTS } from '@mercaria/shared-types';
import {
  BundleContents,
  OfferLabelBadge,
  ReviewSummaryCard,
  Text,
  useSettingsDialog,
} from '@mercaria/ui';
import { useOxy } from '@oxy.so/services/ui/client';
import * as Skeleton from '@oxy.so/bloom/skeleton';
import { Button } from '@oxy.so/bloom/button';
import { ScreenShell } from '@/components/shell/ScreenShell';
import { CatalogHead } from '@/components/seo/CatalogHead';
import { Footer } from '@/components/shell/Footer';
import { NearbyAvailability } from '@/components/nearby/NearbyAvailability';
import { BrandChannels } from '@/components/product/BrandChannels';
import { OfferGroups } from '@/components/product/OfferGroups';
import { PriceHistoryPanel } from '@/components/product/PriceHistoryPanel';
import { ProductIdentity } from '@/components/product/ProductIdentity';
import { ProductReviewsDialog } from '@/components/product/ProductReviewsDialog';
import { VariantSelector } from '@/components/product/VariantSelector';
import { CompatibilityPanel } from '@/components/catalog/CompatibilityPanel';
import { SpecificationGroups } from '@/components/catalog/SpecificationGroups';
import { VariantAxisSelector } from '@/components/catalog/VariantAxisSelector';
import { useProductCompatibility } from '@/lib/catalog/use-compatibility';
import { useCatalogContext } from '@/lib/catalog/context';
import { useAttributeDefinitions, useSpecificationTable } from '@/lib/catalog/use-specifications';
import {
  applyVariantChoice,
  composeVariantMatrix,
  type VariantSelection,
} from '@/lib/catalog/variant-axes';
import { OFFER_INTENT_LABEL_KEYS, useProductPage } from '@/lib/hooks/use-product-page';
import { useProductScopeReviews, REVIEW_SCOPE_HEADING_KEYS } from '@/lib/hooks/use-reviews';
import { useAddCartItem } from '@/lib/hooks/use-cart';
import { useProductSave, useToggleProductSave } from '@/lib/hooks/use-saves';
import { PRODUCT_BUY_COLUMN_WIDTH } from '@/lib/layout';
import { useTranslation } from '@/lib/i18n';

/**
 * The canonical product page (#71).
 *
 * ONE page for one product and every eligible way to acquire it: Mercaria's own
 * sellers, the brand's official store, ordinary retailers, refurbished units and
 * somebody's used copy — each under its own identity and none mistaken for
 * another.
 *
 * ## `/p/:handle`, and why it is a new route rather than a replacement
 *
 * `/products/:id` is the LISTING page and stays exactly as it is: #71
 * acceptance 7 keeps the existing detail routes working until #75 migrates the
 * public routing, and #75 owns the HTTP-level 301s, the `rel=canonical` tag and
 * the sitemap. The handle here is the product's SLUG or its id, both of which
 * the server resolves, and a merged product's old handle resolves to its winner
 * — which the page then states and replaces in the URL rather than silently
 * showing a different product under the address somebody clicked.
 *
 * ## What this page does NOT do
 *
 * It never orders offers (it renders #74's order), never picks a "cheapest"
 * (it renders #74's awards), never sends anybody to an external site (#37 owns
 * the redirect and the freshness re-check that must precede one) and never
 * writes anything except through a mutation another domain owns.
 * `product-page-isolation.test.ts` in the backend scans these files and fails
 * the build if any of that changes — the storefront has no test runner of its
 * own, so the gate lives where one exists (#92's precedent).
 */

export default function CanonicalProductPageScreen() {
  const router = useRouter();
  const settings = useSettingsDialog();
  const { canUsePrivateApi, openAccountDialog } = useOxy();
  const resolveImage = useImageResolver();
  const { t } = useTranslation();
  const { width } = useWindowDimensions();
  const params = useLocalSearchParams<{ handle: string; variant?: string; intent?: string }>();
  const handle = params.handle ?? '';
  const selectedVariantId = params.variant || undefined;
  const intent = readIntent(params.intent);

  const pageQuery = useProductPage(handle, {
    ...(selectedVariantId === undefined ? {} : { canonicalVariantId: selectedVariantId }),
    ...(intent === undefined ? {} : { intent }),
  });
  const page = pageQuery.displayData;
  const media = (
    page?.product.media ??
    page?.product.images.flatMap((image) =>
      image.fileId
        ? [
            {
              kind: 'image' as const,
              fileId: image.fileId,
              position: image.position,
              alt: image.alt,
            },
          ]
        : [],
    ) ??
    []
  ).map((item) =>
    item.kind === 'image' && !item.alt
      ? { ...item, alt: t('product.imageFromCatalogueA11y', { name: page?.product.name }) }
      : item,
  );

  /**
   * A merged product's old handle answers with the winner, and the URL is
   * corrected to match.
   *
   * `replace`, never `push`: the requested handle was a redirect and putting it
   * in the history would let the back button walk into the same redirect again.
   * This is the client half of #71 route rule 2; the HTTP 301 that search
   * engines need is #75's.
   */
  useEffect(() => {
    if (page?.redirect === undefined) return;
    router.replace(buildHref(page.redirect.canonicalHandle, selectedVariantId, intent));
  }, [page?.redirect, router, selectedVariantId, intent]);

  const reviews = useProductScopeReviews(page?.product.id, 1, 12);
  const [reviewsOpen, setReviewsOpen] = useState(false);
  const [initialReviewId, setInitialReviewId] = useState<string>();
  const addToCart = useAddCartItem();
  const toggleProductSave = useToggleProductSave();
  const productSave = useProductSave(page?.product.id);
  const saved = productSave.data?.saved ?? false;
  const savePending =
    toggleProductSave.isPending ||
    (canUsePrivateApi && (productSave.isPending || productSave.isFetching));

  /*
    The schema-driven half of the page (#367 workstream 9).

    Every one of these hooks runs BEFORE the loading and error returns below,
    because hook order is not allowed to depend on a fetch. Each is `enabled`ed
    on the id it needs, so with the page still loading none of them issues a
    request.
  */
  const catalogContext = useCatalogContext();
  const definitions = useAttributeDefinitions(page?.product.categoryId);
  /** Every configuration this product has — the fitment subject rule needs the count. */
  const variantIds = useMemo(
    () => (page?.variants ?? []).map((variant) => variant.id),
    [page?.variants],
  );

  const specifications = useSpecificationTable({
    categoryId: page?.product.categoryId,
    canonicalProductId: page?.product.id,
    canonicalVariantId: selectedVariantId,
  });

  /**
   * The axis selection.
   *
   * The URL carries the RESOLVED configuration (`?variant=`) and nothing else,
   * which is what a shared link should mean: a shopper hands somebody a
   * configuration, never a half-made choice. A partial selection is transient UI
   * state, so it lives here and seeds itself from whatever `?variant=` names —
   * `undefined` state meaning "nobody has touched the selector yet", which is
   * different from an empty selection somebody arrived at by unselecting.
   */
  const [axisSelection, setAxisSelection] = useState<VariantSelection | undefined>(undefined);
  const selectionFromUrl = useMemo<VariantSelection>(() => {
    const variant = page?.variants.find((entry) => entry.id === selectedVariantId);
    if (variant === undefined) return {};
    const assignments: Record<string, string> = {};
    for (const option of variant.options) assignments[option.key] = option.normalizedValue;
    return assignments;
  }, [page?.variants, selectedVariantId]);

  const variantMatrix = useMemo(
    () =>
      composeVariantMatrix({
        product: { variantDefiningAttributeKeys: page?.product.variantDefiningAttributeKeys ?? [] },
        variants: page?.variants ?? [],
        definitions: definitions.data ?? [],
        locale: catalogContext.locale,
        selection: axisSelection ?? selectionFromUrl,
      }),
    [
      page?.product.variantDefiningAttributeKeys,
      page?.variants,
      definitions.data,
      catalogContext.locale,
      axisSelection,
      selectionFromUrl,
    ],
  );

  /**
   * Fitment, from its own domain (#367 workstream 5).
   *
   * The variant ids come from the page's own `variants`, because the subject rule
   * needs the COUNT: a product with exactly one configuration has no choice to
   * make, so a statement about that configuration is a statement about the product.
   * `lib/catalog/compatibility.ts` states the rule; nothing about it is decided
   * here.
   */
  const compatibility = useProductCompatibility({
    canonicalProductId: page?.product.id,
    selectedVariantId: selectedVariantId,
    variantIds: variantIds,
  });

  const head = (
    <>
      <Head>
        <title>
          {page?.product.name
            ? t('product.documentTitle', { name: page.product.name })
            : t('product.appName')}
        </title>
        {page?.product.description ? (
          <meta name="description" content={page.product.description.slice(0, 160)} />
        ) : null}
      </Head>
      <CatalogHead path={handle === '' ? undefined : `/p/${encodeURIComponent(handle)}`} />
    </>
  );

  if (pageQuery.isLoading && page === undefined) {
    return (
      <ScreenShell contentClassName="md:pt-6">
        {head}
        <ProductPageSkeleton />
      </ScreenShell>
    );
  }

  if (page === undefined) {
    return (
      <ScreenShell contentClassName="md:pt-6">
        {head}
        <View className="items-center justify-center gap-space-8 px-8 py-16">
          <Text className="text-center text-shop-body text-text-tertiary">
            {t(pageQuery.isNotFound ? 'product.notFound' : 'product.loadError')}
          </Text>
          {!pageQuery.isNotFound ? (
            <Button appearance="outline" tone="neutral" onPress={() => void pageQuery.refetch()}>
              {t('common.tryAgain')}
            </Button>
          ) : null}
        </View>
      </ScreenShell>
    );
  }

  return (
    <ScreenShell contentClassName="md:pt-6">
      {head}
      <View className="web:mx-auto web:w-full web:max-w-[1600px] gap-space-32 md:px-5">
        <View className="flex-col gap-space-16 md:flex-row md:gap-space-40 md:px-4">
          <View className="min-w-0 md:flex-1 md:self-start web:md:sticky web:md:top-8">
            <ProductMediaGallery
              className="md:w-full md:flex-none web:md:static web:md:top-auto"
              media={media}
              title={page.product.name}
            />
            {width >= 768 ? (
              <BundleContents
                contents={page.bundleContents}
                pending={pageQuery.isSelectionStale}
                resolveImage={(image) => (image.fileId ? resolveImage?.(image.fileId) : undefined)}
                renderLink={(component, child) => (
                  <Link
                    href={buildHref(component.productSlug, component.variantId, undefined)}
                    asChild
                  >
                    {child}
                  </Link>
                )}
              />
            ) : null}
          </View>
          <View
            className={`min-w-0 gap-space-24 px-space-16 md:px-0 md:pt-2 ${PRODUCT_BUY_COLUMN_WIDTH}`}
          >
            <ProductIdentity
              product={page.product}
              {...(reviews.data?.aggregate === undefined
                ? {}
                : {
                    rating: {
                      rating: reviews.data.aggregate.rating,
                      reviewCount: reviews.data.aggregate.reviewCount,
                    },
                  })}
            />

            {/*
          One control per ACTUAL axis where the product has axes (#367
          workstream 9), and the configuration list where its configurations
          differ on nothing recorded.

          The fallback is not a legacy path being tolerated: a product whose
          variants carry no option assignments has no axis to build a control
          from, and `VariantSelector` names each configuration by the only thing
          that identifies it — which is the honest selector for that case.
        */}
            {variantMatrix.axes.length > 0 ? (
              <VariantAxisSelector
                matrix={variantMatrix}
                onChoose={(axisKey, normalizedValue) => {
                  const next = applyVariantChoice(
                    variantMatrix,
                    page.variants,
                    axisKey,
                    normalizedValue,
                  );
                  setAxisSelection(next);
                  const resolved = composeVariantMatrix({
                    product: {
                      variantDefiningAttributeKeys: page.product.variantDefiningAttributeKeys,
                    },
                    variants: page.variants,
                    definitions: definitions.data ?? [],
                    locale: catalogContext.locale,
                    selection: next,
                  }).selectedVariantId;
                  // `setParams` updates the URL WITHOUT pushing a history entry, so
                  // changing configuration does not bury the page somebody arrived
                  // from under a stack of swatch changes (#71 UX rule 6). A
                  // selection that resolves to no single configuration clears it,
                  // because the page is then showing every configuration's offers.
                  router.setParams({ variant: resolved ?? '' });
                }}
              />
            ) : (
              <VariantSelector
                variants={page.variants}
                {...(selectedVariantId === undefined ? {} : { selectedVariantId })}
                onSelect={(variantId) => router.setParams({ variant: variantId ?? '' })}
              />
            )}

            <Highlights page={page} />

            <IntentPicker
              intent={intent}
              onSelect={(next) => router.setParams({ intent: next ?? '' })}
            />

            {pageQuery.isError ? (
              <View testID="product-update-error" className="gap-space-8">
                <Text accessibilityRole="alert" className="text-shop-bodySmall text-text-secondary">
                  {t('product.loadError')}
                </Text>
                <Button
                  appearance="outline"
                  tone="neutral"
                  onPress={() => void pageQuery.refetch()}
                >
                  {t('common.tryAgain')}
                </Button>
              </View>
            ) : null}

            <OfferGroups
              offers={page.offers}
              isUpdating={pageQuery.isSelectionStale && pageQuery.isFetching}
              disabled={pageQuery.isSelectionStale}
              addToCartPending={addToCart.isPending}
              onAddToCart={(input) =>
                addToCart.mutate({
                  listingId: input.listingId,
                  variantId: input.productVariantId,
                  quantity: 1,
                })
              }
            />

            {addToCart.isError ? (
              <Text accessibilityRole="alert" className="text-sm font-medium text-destructive">
                {addToCart.error.message}
              </Text>
            ) : null}

            {width < 768 ? (
              <BundleContents
                contents={page.bundleContents}
                pending={pageQuery.isSelectionStale}
                resolveImage={(image) => (image.fileId ? resolveImage?.(image.fileId) : undefined)}
                renderLink={(component, child) => (
                  <Link
                    href={buildHref(component.productSlug, component.variantId, undefined)}
                    asChild
                  >
                    {child}
                  </Link>
                )}
              />
            ) : null}
            <ReviewSummaryCard
              mediaContent={
                <ProductReviewMedia
                  scope="product"
                  id={page.product.id}
                  scopeLabel={t(REVIEW_SCOPE_HEADING_KEYS.product)}
                />
              }
              embedded
              scopeLabel={t(REVIEW_SCOPE_HEADING_KEYS.product)}
              average={reviews.data?.aggregate.rating ?? 0}
              total={reviews.data?.aggregate.reviewCount ?? 0}
              unverified={reviews.data?.aggregate.unverified}
              distribution={reviews.data?.ratingSummary?.distribution}
              reviews={reviews.data?.data ?? []}
              isLoading={reviews.isLoading}
              isError={reviews.isError}
              isRetrying={reviews.isFetching}
              onRetry={() => {
                void reviews.refetch();
              }}
              onReadMore={() => setReviewsOpen(true)}
              onReviewPress={(id) => {
                setInitialReviewId(id);
                setReviewsOpen(true);
              }}
            />
          </View>
        </View>
        <View className="gap-space-32 px-space-16 lg:px-0">
          {/*
          Collection (#93), seated after "who sells it" and before "what it used
          to cost": the shopper has just decided WHAT to buy and the next real
          question is whether they can have it today.

          Browse mode — no `withCheckoutEligibility` — so a signed-out shopper
          sees which shops have it with no account wall and the server spends no
          per-location eligibility work on a page view (#93 nearby rules 11 and
          12, client rule 9). Choosing a place happens at checkout, which is
          where the verdict is asked for and re-validated.
        */}
          <NearbyAvailability
            canonicalProductId={page.product.id}
            {...(selectedVariantId === undefined ? {} : { canonicalVariantId: selectedVariantId })}
            onSeeCollectionOptions={() =>
              router.push(buildNearbyHref(page.product.id, selectedVariantId))
            }
          />

          {/*
          The specification table (#367 workstream 9), from #94's registry — the
          SAME definitions the authoring wizard composes its form from. Seated
          after the offers because a shopper decides who to buy from before they
          read the spec sheet, and before the price history because the history
          is about a decision they have already made.
        */}
          <SpecificationGroups
            table={specifications.table}
            definitionsUnavailable={specifications.definitionsUnavailable}
          />

          {/*
          Compatibility and fitment (#367 workstream 5), from its own domain —
          never from this product's title, attributes, family or category.

          Renders nothing for the vast majority of products, which have no fitment
          relationship to publish; a phone is not missing this data, it has none.
          What it does render is grouped by APPLICABILITY, because the read
          deliberately includes the vehicles a part is stated NOT to fit and an
          exclusion printed under a "fits" heading is the highest-cost wrong answer
          in this epic.

          A verdict for the shopper's OWN car is still owed: the endpoint exists
          (`/compatibility/fitments/verdict`, plus the four vehicle-picker rungs)
          and this page calls neither, because that is a cascading interaction
          rather than a read. See `components/catalog/CompatibilityPanel.tsx`.
        */}
          <CompatibilityPanel compatibility={compatibility.compatibility} />

          <PriceHistoryPanel
            canonicalProductId={page.product.id}
            segment={historySegment(page)}
            currency={page.offers.available === true ? page.offers.comparisonCurrency : undefined}
            conditionNotStated={historyConditionNotStated(page)}
          />

          <BrandChannels
            officialChannels={page.officialChannels}
            authorizedResellers={page.authorizedResellers}
          />

          <View className="flex-row flex-wrap gap-space-8">
            <View className="gap-space-8">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={
                  productSave.isError
                    ? t('common.tryAgain')
                    : t(saved ? 'product.save.removeProductA11y' : 'product.save.productA11y')
                }
                accessibilityState={{ disabled: savePending, selected: saved }}
                aria-pressed={saved}
                disabled={savePending}
                onPress={() => {
                  if (!canUsePrivateApi) {
                    openAccountDialog();
                  } else if (productSave.isError) {
                    void productSave.refetch();
                  } else if (productSave.data) {
                    toggleProductSave.mutate({
                      canonicalProductId: page.product.id,
                      saved: productSave.data.saved,
                      sourceContext: 'product_page',
                    });
                  }
                }}
                className="rounded-radius-max border border-border-secondary px-space-16 py-space-12"
              >
                <Text className="text-shop-buttonMedium text-text">
                  {productSave.isError
                    ? t('common.tryAgain')
                    : savePending
                      ? t('common.loading')
                      : t(saved ? 'product.save.productSaved' : 'product.save.product')}
                </Text>
              </Pressable>
              {productSave.isError || toggleProductSave.isError ? (
                <Text accessibilityRole="alert" className="text-shop-caption text-destructive">
                  {t(productSave.isError ? 'product.save.statusError' : 'product.save.updateError')}
                </Text>
              ) : null}
            </View>

            {/*
            Reporting the PRODUCT DATA goes to feedback, not to abuse reporting,
            and the vocabulary is why: `ABUSE_REPORTED_TYPES` is
            `listing | review | seller | store` and has no `product` member. A
            canonical product is Mercaria's OWN catalogue record — a wrong
            specification is a data correction (#59's queue), not somebody's
            content to be moderated. Reporting a LISTING is on that listing's own
            page, where the listing is the subject and `POST /reports` has a type
            for it.
          */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('product.reportProblemA11y')}
              onPress={() => settings.open('feedback')}
              className="rounded-radius-max border border-border-secondary px-space-16 py-space-12"
            >
              <Text className="text-shop-buttonMedium text-text">{t('product.reportProblem')}</Text>
            </Pressable>
          </View>

          {/*
          "Sell yours" (#71 actions 4) and the price ALERT (#39/#79) are
          deliberately ABSENT rather than rendered as controls that do nothing.
          #41 owns the P2P sell flow from a canonical product and #79 owns
          alerts; a button that opens nothing is worse than no button, because a
          shopper reads it as a feature that is broken rather than one that does
          not exist yet.
        */}

          <Footer />
        </View>
      </View>
      {reviewsOpen ? (
        <ProductReviewsDialog
          listingId=""
          canonicalProductId={page.product.id}
          scope="product"
          initialReviewId={initialReviewId}
          onClose={() => {
            setReviewsOpen(false);
            setInitialReviewId(undefined);
          }}
        />
      ) : null}
    </ScreenShell>
  );
}

/**
 * The comparison's own highlights, above the groups.
 *
 * Each one POINTS at an offer rather than repeating its row — #71's "must not
 * duplicate the same offer in misleading ways" — and every one comes from a
 * label #74 awarded under the policy version the page names.
 */
function Highlights({ page }: { page: CanonicalProductPage }) {
  const { t } = useTranslation();
  const offers = page.offers;
  if (offers.available === false || offers.highlights.length === 0) return null;

  const rowsById = new Map(offers.rows.map((row) => [row.offer.id, row]));

  return (
    <View className="gap-space-8">
      <Text className="text-shop-sectionTitle text-text" accessibilityRole="header">
        {t('product.highlights')}
      </Text>
      {offers.highlights.map((highlight) => {
        const row = rowsById.get(highlight.offerId);
        if (row === undefined) return null;
        return (
          <View
            key={`${highlight.offerId}:${highlight.award.label}`}
            className="flex-row items-center gap-space-8"
          >
            <OfferLabelBadge award={highlight.award} />
            <Text className="text-shop-caption text-text-secondary">
              {sellerName(row.seller) ?? t('offer.sellerNotIdentified')}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

/**
 * The intent a page shows when the shopper has chosen none.
 *
 * The FIRST member of the tuple, not the literal `'balanced'`, so the default
 * and the vocabulary cannot drift apart — and the read is total, because
 * `OFFER_COMPARISON_INTENTS` is a closed set that is never empty. It also
 * matches what the server does with an absent `intent` parameter.
 */
const DEFAULT_OFFER_INTENT: OfferComparisonIntent = OFFER_COMPARISON_INTENTS[0];

/** The intent control — a documented primary sort key, never a re-weighting (#74). */
function IntentPicker({
  intent,
  onSelect,
}: {
  intent: OfferComparisonIntent | undefined;
  onSelect: (intent: OfferComparisonIntent | undefined) => void;
}) {
  // The tuple, never a re-listing of it. A member added to
  // `OfferComparisonIntent` appears here on the next build; a hand-written array
  // is a SUBSET that goes on compiling while the control silently stops offering
  // the new sort — the drift `scripts/validate-storefront-catalog-driven.mjs`
  // wall 5 exists to refuse.
  const { t } = useTranslation();
  const options = OFFER_COMPARISON_INTENTS;
  const current = intent ?? DEFAULT_OFFER_INTENT;

  return (
    <View
      className="gap-space-8"
      accessibilityRole="radiogroup"
      accessibilityLabel={t('product.sortOffersBy')}
    >
      <Text className="text-shop-captionBold text-text">{t('product.sortOffersBy')}</Text>
      <View className="flex-row flex-wrap gap-space-8">
        {options.map((option) => (
          <Pressable
            key={option}
            accessibilityRole="radio"
            accessibilityState={{ checked: current === option }}
            accessibilityLabel={t(OFFER_INTENT_LABEL_KEYS[option])}
            onPress={() => onSelect(option === DEFAULT_OFFER_INTENT ? undefined : option)}
            className={`rounded-radius-max border px-space-16 py-space-8 ${
              current === option ? 'border-text bg-bg-fill' : 'border-border-secondary'
            }`}
          >
            <Text className="text-shop-buttonMedium text-text">
              {t(OFFER_INTENT_LABEL_KEYS[option])}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/**
 * A shopper-readable seller name for a highlight line.
 *
 * A `switch` over the union rather than a `seller.name ?? seller.displayName`
 * coalesce: the union has no common field on purpose (a person is an Oxy
 * account and a merchant is a canonical entity), and a coalesce is what would
 * eventually put one where the other belongs.
 *
 * An unresolvable seller answers `undefined` rather than a sentence: this
 * function composes DATA, and the caller resolves `offer.sellerNotIdentified`
 * against the locale in force.
 */
function sellerName(seller: ProductPageSeller): string | undefined {
  switch (seller.kind) {
    case 'merchant':
      return seller.name;
    case 'native_store':
      return seller.name;
    case 'native_person':
      return seller.displayName;
    default:
      return undefined;
  }
}

/**
 * Which segment the price chart shows.
 *
 * The segment of the FIRST group with offers in it, so a product sold only
 * second-hand charts its used history rather than an empty `new` series. It is
 * never a blend: #90's segments are different things and #78 refuses to mix
 * them.
 */
function historySegment(page: CanonicalProductPage) {
  if (page.offers.available === false) return undefined;
  for (const row of page.offers.rows) {
    if (row.offer.condition.group !== undefined) return row.offer.condition.group;
  }
  return undefined;
}

/**
 * Whether the page has current offers but not one that states its condition.
 *
 * Such a product has no price-history segment to ask for (an observation of
 * unknown condition belongs to none), and the panel says that instead of
 * rendering nothing.
 */
function historyConditionNotStated(page: CanonicalProductPage): boolean {
  return (
    page.offers.available === true &&
    page.offers.rows.length > 0 &&
    historySegment(page) === undefined
  );
}

/**
 * The route for one product, configuration and intent.
 *
 * An `Href` OBJECT rather than a composed string, because a string built at
 * runtime is `string` and can satisfy no route union — which is how both of
 * this file's navigations came to be cast into acceptance (#330). expo-router
 * substitutes `[handle]` and encodes every value, so the hand-rolled
 * `encodeURIComponent` and `URLSearchParams` this replaces are not lost.
 */
function buildHref(
  handle: string,
  variant: string | undefined,
  intent: OfferComparisonIntent | undefined,
): Href {
  return {
    pathname: '/p/[handle]',
    params: {
      handle,
      ...(variant === undefined || variant === '' ? {} : { variant }),
      ...(intent === undefined ? {} : { intent }),
    },
  };
}

/**
 * The collection screen for this product, and the selected variant when there
 * is one (#93).
 *
 * The CANONICAL ids travel, never the shopper's position: an origin is granted
 * per screen to a question a person asked, and `/nearby` asks for its own.
 */
function buildNearbyHref(canonicalProductId: string, variant: string | undefined): Href {
  return {
    pathname: '/nearby',
    params: {
      product: canonicalProductId,
      ...(variant === undefined || variant === '' ? {} : { variant }),
    },
  };
}

/** A query parameter is a string; only a real intent survives it. */
function readIntent(value: string | undefined): OfferComparisonIntent | undefined {
  return OFFER_COMPARISON_INTENTS.find((intent) => intent === value);
}

/** Loading placeholder mirroring the page's own rhythm. */
function ProductPageSkeleton() {
  const { t } = useTranslation();

  return (
    <View
      className="web:mx-auto web:w-full web:max-w-[1200px] gap-space-16 md:px-5"
      accessibilityLabel={t('product.loadingA11y')}
      aria-busy
    >
      <Skeleton.Box width="100%" height={180} borderRadius={28} />
      <Skeleton.Box width="66%" height={32} borderRadius={4} />
      <Skeleton.Box width="33%" height={24} borderRadius={4} />
      <Skeleton.Box width="100%" height={128} borderRadius={28} />
      <Skeleton.Box width="100%" height={128} borderRadius={28} />
    </View>
  );
}
