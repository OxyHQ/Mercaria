import { renderListingLink } from '@/lib/catalog/product-links';
import { useImageResolver } from '@oxy.so/bloom/image-resolver';
import { Icon, merchantImageSource, resolveCatalogImage } from '@mercaria/ui';
import { useMemo, useState } from 'react';
import { EmptyState } from '@oxy.so/bloom/empty-state';
import { Rating } from '@oxy.so/bloom/rating';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { BloomColorScope } from '@oxy.so/bloom/theme';
import { Image } from '@mercaria/ui';
import { LinearGradient } from 'expo-linear-gradient';
import Head from 'expo-router/head';
import { useLocalSearchParams } from 'expo-router';
import { CatalogHead } from '@/components/seo/CatalogHead';
import { Check, ChevronDown, Search, SlidersHorizontal } from 'lucide-react-native';
import {
  ProductCard,
  SectionHeader,
  Text,
  toBloomFieldIcon,
  useFormatters,
  useRatingDisplay,
  type ProductSummary,
} from '@mercaria/ui';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@oxy.so/bloom/dropdown-menu';
import { Switch } from '@oxy.so/bloom/switch';
import { TextField, TextFieldIcon, TextFieldInput } from '@oxy.so/bloom/text-field';
import {
  isOxyFileId,
  type Listing,
  type StoreSummary,
  type StorefrontSpotlight,
} from '@mercaria/shared-types';
import { ScreenShell } from '@/components/shell/ScreenShell';
import { StoreFollowButton } from '@/components/store/StoreFollowButton';
import { StoreMenuSheet } from '@/components/store/StoreMenuSheet';
import { StoreVisitUs } from '@/components/store/StoreVisitUs';
import { storeThemeTokens } from '@/lib/store-theme';
import {
  useStore,
  useStoreCollections,
  useStoreListingsByIds,
  useStoreMerchandisedListings,
  useStoreMerchandising,
} from '@/lib/hooks/use-store';
import { REVIEW_SCOPE_HEADING_KEYS } from '@/lib/hooks/use-reviews';
import { useListings } from '@/lib/hooks/use-listings';
import { useDebouncedCallback } from '@/lib/hooks/use-debounced-callback';
import { useStorefrontScrollY } from '@/lib/hooks/use-storefront-scroll';
import { useTranslation } from '@/lib/i18n';
import { ProductGridSkeleton } from '@/components/catalog/ProductGridSkeleton';

/** Hero height (px) — full-bleed brand cover with the centered wordmark. */
const HERO_HEIGHT = 360;
/** Fraction of scroll the cover drifts at, vs the page — lower = more lag. */
const PARALLAX_FACTOR = 0.3;
/** Extra cover bleed (px) above the hero so the parallax drift never gaps. */
const PARALLAX_EXTRA = 140;
/** Capped wordmark height (px) inside the hero. */
const WORDMARK_HEIGHT = 92;
/** Light text tone over a brand-tinted surface (data-driven, mirrors MerchantCard). */
const TONE_LIGHT = '#FFFFFF';
/** Dark text tone over a brand-tinted surface (data-driven, mirrors MerchantCard). */
const TONE_DARK = '#111111';
/** Hex alpha suffix (~85%) for the glassy brand-tinted pill fills. */
const GLASS_ALPHA = 'D9';
/** Fixed dark cover overlay (~25%) so the wordmark reads over any cover. */
const COVER_DARK_OVERLAY = 'rgba(0,0,0,0.25)';
/**
 * Hex alpha suffix (~35%) for the unfilled part of each star: the text tone,
 * faded, so the empty stars read over any brand colour (the theme border the
 * hand-drawn stars used to take disappears on a dark brand).
 */
const EMPTY_STAR_ALPHA = '59';
/** Hero gradient stops: transparent at top → opaque brand at the bottom. */
const HERO_GRADIENT_LOCATIONS = [0.35, 1] as const;
/** Page size for the products grid (drives "Load more"). */
const PAGE_LIMIT = 24;
/** Debounce (ms) before a search keystroke commits to the listings query. */
const SEARCH_DEBOUNCE_MS = 300;

type SortValue = 'best' | 'newest' | 'price_asc' | 'price_desc';

/**
 * KEYS rather than labels: this is evaluated at import, before the locale store
 * has rehydrated, so a sentence here would freeze whichever language loaded
 * first. Each is resolved with `t()` at its render site.
 */
const SORT_OPTIONS: { value: SortValue; labelKey: string }[] = [
  { value: 'best', labelKey: 'store.sort.best' },
  { value: 'newest', labelKey: 'store.sort.newest' },
  { value: 'price_asc', labelKey: 'store.sort.priceAsc' },
  { value: 'price_desc', labelKey: 'store.sort.priceDesc' },
];

/** Map the page's sort selection to the listings query's `sort` param. */
function toQuerySort(sort: SortValue): 'newest' | 'price_asc' | 'price_desc' | undefined {
  if (sort === 'best') return undefined;
  return sort;
}

/** Project a catalog `Listing` into the `ProductSummary` shape `ProductCard` consumes. */
function toProductSummary(listing: Listing, brand: string): ProductSummary {
  const firstImage = listing.images.find((image) => isOxyFileId(image.fileId));
  return {
    id: listing.id,
    title: listing.title,
    brand,
    imageFileId: firstImage?.fileId,
    rating: 0,
    reviewCount: 0,
    price: listing.price,
    compareAtPrice: listing.compareAtPrice,
    saved: listing.saved,
  };
}

/** A glassy, brand-tinted translucent pill — the store page's signature affordance. */
/**
 * What a store's headline rating is about (#76 UI rule 6).
 *
 * "Seller service" rather than "Reviews", because that is what a seller-level
 * rating measures — fulfilment, packaging, communication, reliability. Product
 * quality lives on the product page under its own heading, which is the
 * separation #76 exists to make visible.
 *
 * One constant and not a function of `ratingSource`: whether the figure came
 * from the canonical merchant's aggregate or from the store's own legacy one,
 * it answers the same question about the same seller. The SOURCE decides which
 * number is read (and `resolveStoreRatingSource` is what keeps one review out of
 * two aggregates); it does not change what the number means.
 */
/** KEY, not the sentence: resolved with `t()` at each render site. */
const STORE_RATING_LABEL_KEY = REVIEW_SCOPE_HEADING_KEYS.merchant;

function glassStyle(store: StoreSummary) {
  return { backgroundColor: `${store.brandColor}${GLASS_ALPHA}` } as const;
}

/** A single collection pill: round image + title in a brand-tinted glassy chip. */
function CollectionPill({
  title,
  imageUrl,
  imageFileId,
  active,
  toneColor,
  store,
  onPress,
}: {
  title: string;
  imageUrl?: string;
  imageFileId?: string;
  active: boolean;
  toneColor: string;
  store: StoreSummary;
  onPress: () => void;
}) {
  const resolvedImage = resolveCatalogImage(imageFileId, imageUrl, useImageResolver());
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      className={`h-11 flex-row items-center gap-2 rounded-full border ps-1.5 pe-4 web:shadow-sm ${
        active ? 'border-foreground' : 'border-border'
      }`}
      style={glassStyle(store)}
    >
      {resolvedImage ? (
        <View className="h-8 w-8 overflow-hidden rounded-full bg-muted">
          <Image
            source={{ uri: resolvedImage }}
            contentFit="cover"
            className="h-8 w-8 rounded-full"
          />
        </View>
      ) : null}
      <Text numberOfLines={1} className="text-sm font-semibold" style={{ color: toneColor }}>
        {title}
      </Text>
    </Pressable>
  );
}

/**
 * The hero cover image with a web scroll-linked parallax drift. It's a tiny
 * isolated subtree subscribing to {@link useStorefrontScrollY} so only the cover
 * re-renders per scroll frame (not the whole store body). The image is oversized
 * upward by {@link PARALLAX_EXTRA} and translates DOWN a fraction of the scroll,
 * so relative to the page it lags (parallax) while never revealing an edge
 * (top stays ≤ 0, bottom stays ≥ hero height). On native the offset is 0 — a
 * static, fully-covering hero.
 */
function ParallaxCover({ uri, fileId }: { uri?: string; fileId?: string }) {
  const resolveImage = useImageResolver();
  const source = merchantImageSource(uri, resolveImage, fileId);
  const scrollY = useStorefrontScrollY();
  const translateY = Math.min(scrollY * PARALLAX_FACTOR, PARALLAX_EXTRA);
  return (
    <Image
      source={source}
      contentFit="cover"
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        top: -PARALLAX_EXTRA,
        height: HERO_HEIGHT + PARALLAX_EXTRA,
        transform: [{ translateY }],
      }}
    />
  );
}

/**
 * A spotlight shelf the merchant scheduled for their own store page: the
 * shelf's title is the merchant's, its products are one of their collections in
 * the order the server answered. Renders nothing until (and unless) it has
 * products, so a failed read costs the shelf and never the page.
 */
function SpotlightShelf({
  handle,
  store,
  spotlight,
}: {
  handle: string;
  store: StoreSummary;
  spotlight: StorefrontSpotlight;
}) {
  const { data } = useStoreListingsByIds(handle, spotlight.listingIds);
  const products = useMemo(
    () => (data ?? []).map((listing) => toProductSummary(listing, store.name)),
    [data, store.name],
  );
  if (products.length === 0) return null;
  return (
    <View className="mb-6">
      <SectionHeader title={spotlight.title} />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 8 }}
      >
        {products.map((product) => (
          <View key={product.id} className="w-44 p-2 md:w-56">
            <ProductCard product={product} renderLink={renderListingLink} />
          </View>
        ))}
      </ScrollView>
    </View>
  );
}

/** Body of the store page — only rendered once `store` is present. */
function StoreBody({
  handle,
  store,
  linkedCollectionId,
  linkedLocationId,
}: {
  handle: string;
  store: StoreSummary;
  /** The `?collection=` deep link, when the page was opened on one collection. */
  linkedCollectionId: string | undefined;
  /** The `?location=` deep link, when the page was opened on one of its shop fronts. */
  linkedLocationId: string | undefined;
}) {
  const { t } = useTranslation();
  const { formatReviewCount } = useFormatters();
  const ratingDisplay = useRatingDisplay();
  const toneColor = store.textTone === 'light' ? TONE_LIGHT : TONE_DARK;
  // Scoped shadcn theme tokens derived from the store's palette. Applied to the
  // page wrapper so every shared component below (cards, inputs, pills, buttons)
  // renders in the merchant's brand palette without per-component edits.
  const themeTokens = useMemo(
    () => storeThemeTokens(store.brandColor, store.textTone),
    [store.brandColor, store.textTone],
  );
  const { data: collections } = useStoreCollections(handle);

  const [menuOpen, setMenuOpen] = useState(false);
  const [activeCollectionId, setActiveCollectionId] = useState<string | undefined>(
    linkedCollectionId,
  );
  const [searchInput, setSearchInput] = useState('');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortValue>('best');
  const [inStockOnly, setInStockOnly] = useState(false);
  const [page, setPage] = useState(1);

  // `/stores/<handle>?collection=<id>` opens on that collection — the URL the
  // public integration API serves for a collection (#1017). A later link to the
  // same store naming a different collection moves the selection too, adjusted
  // during render rather than in an effect so no frame shows the stale grid.
  const [appliedLink, setAppliedLink] = useState(linkedCollectionId);
  if (appliedLink !== linkedCollectionId) {
    setAppliedLink(linkedCollectionId);
    setActiveCollectionId(linkedCollectionId);
    setPage(1);
  }

  const commitSearch = useDebouncedCallback((value: string) => {
    setQ(value);
    setPage(1);
  }, SEARCH_DEBOUNCE_MS);

  const onChangeSearch = (value: string) => {
    setSearchInput(value);
    commitSearch.run(value.trim());
  };

  const selectCollection = (id?: string) => {
    setActiveCollectionId(id);
    setPage(1);
  };

  const onSelectSort = (value: SortValue) => {
    setSort(value);
    setPage(1);
  };

  const onToggleInStock = (next: boolean) => {
    setInStockOnly(next);
    setPage(1);
  };

  const publishedCollections = useMemo(
    () => (collections ?? []).filter((c) => c.isPublished),
    [collections],
  );

  // A linked id that names no PUBLISHED collection of this store filters nothing:
  // the grid must never become a way to list an unpublished collection's members.
  // While the collections are still loading the link is trusted, so a valid deep
  // link does not first render the whole store.
  const filterCollectionId =
    activeCollectionId !== undefined &&
    collections !== undefined &&
    !publishedCollections.some((c) => c.id === activeCollectionId)
      ? undefined
      : activeCollectionId;

  /**
   * The store's OWN merchandising (a paid plan tool): when the shopper has not
   * chosen a sort, a search or a filter, the grid takes the order the merchant
   * set for this page or collection. It is this page's order only — search and
   * every other surface never see it — and when no rule applies (none set, the
   * rule ended, or the plan no longer includes the tool) the grid is exactly
   * what every store page shows.
   */
  const merchandising = useStoreMerchandising(handle);
  const defaultView = sort === 'best' && !q && !inStockOnly;
  const merchandisedTarget =
    defaultView &&
    merchandising.data !== undefined &&
    (filterCollectionId === undefined
      ? merchandising.data.storeSorted
      : merchandising.data.sortedCollectionIds.includes(filterCollectionId));
  // Wait for the (prefetched) merchandising answer before the default grid, so a
  // merchandised page does not first flash the other order.
  const awaitingMerchandising = defaultView && merchandising.isPending;
  const merchandised = useStoreMerchandisedListings(
    handle,
    { collectionId: filterCollectionId, page, limit: PAGE_LIMIT },
    merchandisedTarget,
  );
  const fallBack = !merchandisedTarget || merchandised.data === null || merchandised.isError;
  const listingsQuery = useListings(
    {
      storeId: store.id,
      collectionId: filterCollectionId,
      q: q || undefined,
      sort: toQuerySort(sort),
      inStock: inStockOnly ? true : undefined,
      page,
      limit: PAGE_LIMIT,
    },
    { enabled: fallBack && !awaitingMerchandising },
  );
  const data = fallBack ? listingsQuery.data : (merchandised.data ?? undefined);
  const isLoading =
    awaitingMerchandising || (fallBack ? listingsQuery.isLoading : merchandised.isLoading);
  const isError = fallBack ? listingsQuery.isError : false;
  const spotlights =
    activeCollectionId === undefined && !q ? (merchandising.data?.spotlights ?? []) : [];

  const resolveImage = useImageResolver();
  const logoSource = merchantImageSource(store.logoUrl, resolveImage, store.logoFileId);
  const products = useMemo(
    () => (data?.data ?? []).map((listing) => toProductSummary(listing, store.name)),
    [data, store.name],
  );

  const hasNextPage = data?.pagination.hasNextPage ?? false;
  const activeSortLabelKey =
    SORT_OPTIONS.find((o) => o.value === sort)?.labelKey ?? SORT_OPTIONS[0].labelKey;

  return (
    <BloomColorScope tokens={themeTokens} mode={store.textTone === 'light' ? 'dark' : 'light'}>
      {/* ---- Hero ---- */}
      <View className="relative w-full overflow-hidden" style={{ height: HERO_HEIGHT }}>
        {store.coverFileId || store.coverImageUrl ? (
          <ParallaxCover uri={store.coverImageUrl} fileId={store.coverFileId} />
        ) : null}
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { backgroundColor: COVER_DARK_OVERLAY }]}
        />
        {/* Brand-color scrim fading up from the bottom into the page tint. */}
        <LinearGradient
          pointerEvents="none"
          colors={['transparent', store.brandColor]}
          locations={HERO_GRADIENT_LOCATIONS}
          start={{ x: 0, y: 0 }}
          end={{ x: 0, y: 1 }}
          style={StyleSheet.absoluteFill}
        />

        {/* Top-left store identity (glassy) — opens the store menu sheet. */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('store.menu.openLabel', { store: store.name })}
          onPress={() => setMenuOpen(true)}
          className="absolute start-4 top-4 flex-row items-center gap-2 rounded-full border border-white/30 px-3 py-2 web:shadow"
          style={glassStyle(store)}
        >
          {logoSource ? (
            <Image source={logoSource} contentFit="contain" style={{ width: 22, height: 22 }} />
          ) : null}
          <Text numberOfLines={1} className="text-sm font-bold" style={{ color: toneColor }}>
            {store.name}
          </Text>
        </Pressable>

        <View className="absolute end-4 top-4">
          <StoreFollowButton store={store} />
        </View>

        {/* Centered wordmark + rating. */}
        <View className="absolute inset-x-0 bottom-6 items-center px-6">
          {logoSource ? (
            <View role="heading" aria-level={1} className="w-full items-center">
              <Image
                source={logoSource}
                accessibilityLabel={store.name}
                contentFit="contain"
                style={{ height: WORDMARK_HEIGHT, width: '70%', maxWidth: 320 }}
              />
            </View>
          ) : (
            <Text
              role="heading"
              aria-level={1}
              numberOfLines={2}
              className="text-center text-4xl font-bold"
              style={{ color: toneColor }}
            >
              {store.name}
            </Text>
          )}
          {/*
            The store's rating names its SCOPE (#76 UI rule 6) — and the scope
            depends on where the figure came from. A store linked to a canonical
            merchant is showing the MERCHANT's service rating, resolved by one
            server function that returns one value; an unlinked one is showing
            its own. Never both, never a sum.
          */}
          <Rating
            {...ratingDisplay({
              rating: store.rating,
              reviews: store.reviewCount,
              subject: t(STORE_RATING_LABEL_KEY),
              variant: 'stars',
            })}
            variant="stars"
            color={toneColor}
            emptyStarColor={`${toneColor}${EMPTY_STAR_ALPHA}`}
            style={{ marginTop: 12 }}
          />
          <Text className="mt-1 text-xs opacity-80" style={{ color: toneColor }}>
            {t(STORE_RATING_LABEL_KEY)}
          </Text>
        </View>
      </View>

      {/* Content panel: sits on the brand-tinted page surface; the hero gradient
          fades into it. Cards/pills below use the glassy themed tokens. */}
      <View className="rounded-t-3xl bg-background pt-5">
        {/* ---- Collection pills ---- */}
        {publishedCollections.length > 0 ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}
            className="mb-6"
          >
            <CollectionPill
              title={t('store.shopAll')}
              active={activeCollectionId === undefined}
              toneColor={toneColor}
              store={store}
              onPress={() => selectCollection(undefined)}
            />
            {publishedCollections.map((collection) => (
              <CollectionPill
                key={collection.id}
                title={collection.title}
                imageUrl={collection.imageUrl}
                imageFileId={collection.imageFileId}
                active={activeCollectionId === collection.id}
                toneColor={toneColor}
                store={store}
                onPress={() => selectCollection(collection.id)}
              />
            ))}
          </ScrollView>
        ) : null}

        {/* ---- Collection tiles grid ---- */}
        {publishedCollections.length > 0 ? (
          <View className="mb-8">
            <SectionHeader title={t('store.collections')} />
            <View className="flex-row flex-wrap px-2">
              {publishedCollections.map((collection) => {
                const isActive = activeCollectionId === collection.id;
                const image = resolveCatalogImage(
                  collection.imageFileId,
                  collection.imageUrl,
                  resolveImage,
                );
                return (
                  <View key={collection.id} className="w-1/2 p-2 md:w-1/3 lg:w-1/4">
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={collection.title}
                      onPress={() => selectCollection(isActive ? undefined : collection.id)}
                      className={`group overflow-hidden rounded-2xl border bg-muted web:shadow-sm web:transition-transform web:duration-300 web:hover:-translate-y-1 ${
                        isActive ? 'border-foreground' : 'border-border'
                      }`}
                    >
                      <View className="relative aspect-[4/3] w-full">
                        {image ? (
                          <Image
                            source={{ uri: image }}
                            contentFit="cover"
                            style={StyleSheet.absoluteFill}
                            className="web:transition-transform web:duration-300 web:group-hover:scale-105"
                          />
                        ) : null}
                        <View
                          pointerEvents="none"
                          style={[StyleSheet.absoluteFill, { backgroundColor: COVER_DARK_OVERLAY }]}
                        />
                        <View className="absolute inset-x-0 bottom-0 p-3">
                          <Text
                            numberOfLines={1}
                            className="text-sm font-bold"
                            style={{ color: TONE_LIGHT }}
                          >
                            {collection.title}
                          </Text>
                        </View>
                      </View>
                    </Pressable>
                  </View>
                );
              })}
            </View>
          </View>
        ) : null}

        {/* ---- The merchant's own spotlight shelves (paid merchandising) ---- */}
        {spotlights.map((spotlight) => (
          <SpotlightShelf
            key={spotlight.ruleId}
            handle={handle}
            store={store}
            spotlight={spotlight}
          />
        ))}

        {/* ---- Products section ---- */}
        <SectionHeader title={t('store.products.heading')} />

        {/* Search input */}
        <View className="mb-3 px-4">
          <TextField radius={999}>
            <TextFieldIcon icon={toBloomFieldIcon(Search)} />
            <TextFieldInput
              label={t('store.products.searchPlaceholder', { store: store.name })}
              value={searchInput}
              onValueChange={onChangeSearch}
              returnKeyType="search"
            />
          </TextField>
        </View>

        {/* Filter bar: Sort dropdown + In-stock toggle */}
        <View className="mb-4 flex-row flex-wrap items-center gap-3 px-4">
          <DropdownMenu>
            <DropdownMenuTrigger asChild label={t('store.sort.label')}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('store.sort.label')}
                className="h-10 flex-row items-center gap-2 rounded-full border border-border bg-muted px-4"
              >
                <Icon as={SlidersHorizontal} size={15} className="text-foreground" />
                <Text className="text-sm font-medium text-foreground">{t(activeSortLabelKey)}</Text>
                <Icon as={ChevronDown} size={16} className="text-muted-foreground" />
              </Pressable>
            </DropdownMenuTrigger>
            <DropdownMenuContent label={t('store.sort.label')}>
              <DropdownMenuRadioGroup
                value={sort}
                onValueChange={(next) => {
                  const option = SORT_OPTIONS.find((o) => o.value === next);
                  if (option) onSelectSort(option.value);
                }}
              >
                {SORT_OPTIONS.map((option) => (
                  <DropdownMenuRadioItem
                    key={option.value}
                    value={option.value}
                    indicator={<Icon as={Check} size={16} className="text-foreground" />}
                  >
                    {t(option.labelKey)}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>

          <View className="h-10 flex-row items-center gap-2 rounded-full border border-border bg-muted px-4">
            <Text className="text-sm font-medium text-foreground">
              {t('store.filters.inStock')}
            </Text>
            <Switch
              checked={inStockOnly}
              onCheckedChange={onToggleInStock}
              accessibilityLabel={t('store.filters.inStock')}
            />
          </View>
        </View>

        {/* Products grid */}
        {isLoading && !data ? (
          <ProductGridSkeleton accessibilityLabel={t('store.products.loadingLabel')} />
        ) : null}

        {isError && !data ? (
          <View className="items-center px-8 py-16">
            <Text className="text-center text-base text-muted-foreground">
              {t('store.products.loadError')}
            </Text>
          </View>
        ) : null}

        {!isLoading && products.length === 0 && !isError ? (
          <EmptyState description={t('store.products.empty')} />
        ) : null}

        {products.length > 0 ? (
          <View className="flex-row flex-wrap px-2">
            {products.map((product) => (
              <View key={product.id} className="w-1/2 p-2 md:w-1/3 lg:w-1/4">
                <ProductCard product={product} renderLink={renderListingLink} />
              </View>
            ))}
          </View>
        ) : null}

        {/* Load more */}
        {hasNextPage ? (
          <View className="items-center px-4 py-6">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('store.products.loadMoreLabel')}
              onPress={() => setPage((p) => p + 1)}
              className="rounded-full border border-border bg-muted px-6 py-3 web:shadow-sm"
            >
              <Text className="text-sm font-semibold text-foreground">
                {t('store.products.loadMore')}
              </Text>
            </Pressable>
          </View>
        ) : null}

        {/* ---- Visit us: the store's shop fronts, each read from its GoWay place ---- */}
        <StoreVisitUs storeId={store.id} focusLocationId={linkedLocationId} />

        <View className="h-24" />
      </View>

      {/* Store-menu side-sheet (Shopify-style), opened from the hero chip. */}
      <StoreMenuSheet
        open={menuOpen}
        onClose={() => setMenuOpen(false)}
        store={store}
        collections={publishedCollections}
        onSelectCollection={(id) => {
          selectCollection(id);
          setMenuOpen(false);
        }}
      />
    </BloomColorScope>
  );
}

export default function StoreScreen() {
  const { t } = useTranslation();
  const { handle, collection, location } = useLocalSearchParams<{
    handle: string;
    collection?: string;
    location?: string;
  }>();
  const linkedCollectionId =
    typeof collection === 'string' && collection !== '' ? collection : undefined;
  // `/stores/<handle>?location=<id>` — the URL the public API serves for a
  // location (#1017): its card is listed first in "Visit us".
  const linkedLocationId = typeof location === 'string' && location !== '' ? location : undefined;
  const { data, isLoading, isError } = useStore(handle ?? '');
  // Started beside the store read rather than after it, so the grid rarely has
  // to wait for it (see `StoreBody`).
  useStoreMerchandising(handle ?? '');

  const head = (
    <>
      <Head>
        <title>
          {data?.store.name
            ? t('store.documentTitle', { store: data.store.name })
            : t('store.documentTitleFallback')}
        </title>
      </Head>
      <CatalogHead
        path={
          handle === undefined || handle === ''
            ? undefined
            : `/stores/${encodeURIComponent(handle)}`
        }
      />
    </>
  );

  // Loading / error states render inside the shell on the default `bg-card`
  // surface (they predate brand color). The loaded body paints its own
  // brand-colored full-height surface, so its shell surface is transparent.
  if (isLoading && !data) {
    return (
      <ScreenShell>
        {head}
        <View className="w-full bg-muted" style={{ height: HERO_HEIGHT }} />
        <View className="pt-5">
          <ProductGridSkeleton accessibilityLabel={t('store.products.loadingLabel')} />
        </View>
      </ScreenShell>
    );
  }

  if (isError || !data) {
    return (
      <ScreenShell>
        {head}
        <View className="items-center justify-center px-8 py-16 web:min-h-screen">
          <Text className="text-center text-base text-muted-foreground">
            {t('store.loadError')}
          </Text>
        </View>
      </ScreenShell>
    );
  }

  return (
    <ScreenShell
      surfaceClassName="bg-transparent"
      surfaceStyle={{ backgroundColor: data.store.brandColor }}
    >
      {head}
      <StoreBody
        handle={handle ?? ''}
        store={data.store}
        linkedCollectionId={linkedCollectionId}
        linkedLocationId={linkedLocationId}
      />
    </ScreenShell>
  );
}
