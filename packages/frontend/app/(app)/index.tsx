import { useCartPayment } from '@/components/payment/CartPaymentProvider';
import { renderListingLink, renderMerchantLink } from '@/lib/catalog/product-links';
import { renderCartVendorLink } from '@/lib/catalog/cart-vendor-links';
import { useState } from 'react';
import { View, Pressable, Platform } from 'react-native';
import Head from 'expo-router/head';
import { Link, useRouter } from 'expo-router';
import { CartShelf, CategoryPills, ProductShelf, MerchantCarousel, Text } from '@mercaria/ui';
import * as Skeleton from '@oxy.so/bloom/skeleton';
import type { CartGroup } from '@mercaria/shared-types';
import { ScreenShell } from '@/components/shell/ScreenShell';
import { HeroSearch } from '@/components/shell/HeroSearch';
import { AboutMercaria } from '@/components/shell/AboutMercaria';
import { Footer } from '@/components/shell/Footer';
import { useTranslation } from '@/lib/i18n';
import { useFeed } from '@/lib/hooks/use-feed';
import { useCart } from '@/lib/hooks/use-cart';
import { categoryHref } from '@/lib/catalog/routes';
import { ShoppingHistoryShelves } from '@/components/discovery/ShoppingHistoryShelves';
import { HomeCategoryMosaics } from '@/components/discovery/HomeCategoryMosaics';

/** Number of placeholder shelves shown while the feed loads. */
const SKELETON_SHELF_COUNT = 2;
/** Number of placeholder cards shown per skeleton shelf. */
const SKELETON_CARD_COUNT = 3;

function FeedSkeleton() {
  const { t } = useTranslation();
  return (
    <View accessibilityLabel={t('home.loadingProducts')} aria-busy>
      {Array.from({ length: SKELETON_SHELF_COUNT }).map((_, shelfIndex) => (
        <View key={shelfIndex} className="mb-6">
          {/* Heading placeholder */}
          <View className="mx-4 mb-3">
            <Skeleton.Box width={160} height={20} borderRadius={6} />
          </View>
          {/* Card row placeholder */}
          <View className="flex-row gap-3 px-4">
            {Array.from({ length: SKELETON_CARD_COUNT }).map((__, cardIndex) => (
              <View key={cardIndex} className="flex-1 gap-2">
                <Skeleton.Box width="100%" borderRadius={16} style={{ aspectRatio: 1 }} />
                <Skeleton.Box width="50%" height={12} borderRadius={4} />
                <Skeleton.Box width="75%" height={12} borderRadius={4} />
              </View>
            ))}
          </View>
        </View>
      ))}
    </View>
  );
}

function FeedError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <View className="items-center px-8 py-16">
      <Text className="text-center text-base text-muted-foreground">{t('home.loadError')}</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('common.tryAgain')}
        onPress={onRetry}
        className="mt-4 rounded-full border border-border px-5 py-2"
      >
        <Text className="text-sm font-semibold text-foreground">{t('common.tryAgain')}</Text>
      </Pressable>
    </View>
  );
}

interface FeedBodyProps {
  data: ReturnType<typeof useFeed>['data'];
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
  onHeroVisibilityChange: (visible: boolean) => void;
}

/** The feed content — identical on web and native, only its scroll host differs. */
function FeedBody({ data, isLoading, isError, refetch, onHeroVisibilityChange }: FeedBodyProps) {
  const router = useRouter();
  const cartPayment = useCartPayment();
  const { data: cart } = useCart();

  const onCheckout = (group: CartGroup) => {
    if (group.guestCheckout?.status === 'blocked') router.push('/cart');
    else if (cart) cartPayment.begin(cart, [group.sellerKey]);
  };

  return (
    <>
      {/* Hero search header (provides branding — replaces the old top bar) */}
      <HeroSearch
        merchants={(data?.sections ?? []).flatMap((section) =>
          section.kind === 'merchants' ? section.merchants : [],
        )}
        products={(data?.sections ?? [])
          .flatMap((section) => (section.kind === 'products' ? section.products : []))
          .filter(
            (product, index, all) => all.findIndex((item) => item.id === product.id) === index,
          )}
        onVisibilityChange={onHeroVisibilityChange}
      />
      {(data?.sections ?? [])
        .filter((section) => section.kind === 'category-pills')
        .map((section) => (
          <CategoryPills
            key={section.id}
            pills={section.pills ?? []}
            onPressPill={(id, slug) => router.push(categoryHref(slug.length > 0 ? slug : id))}
          />
        ))}

      <CartShelf
        groups={cart?.groups ?? []}
        renderVendorLink={renderCartVendorLink}
        onCheckout={onCheckout}
        renderCartLink={(child) => (
          <Link href="/cart" asChild>
            {child}
          </Link>
        )}
      />
      <ShoppingHistoryShelves />
      <HomeCategoryMosaics />

      {isLoading && !data ? <FeedSkeleton /> : null}

      {isError && !data ? <FeedError onRetry={refetch} /> : null}

      {/* Defensive: a feed that is partial or in transition (hot-reload, an
          older cached payload) must never crash the home. Guard the section
          list and each section's items against undefined. */}
      {(data?.sections ?? []).map((section) => {
        if (section.kind === 'products') {
          return (
            <ProductShelf
              key={section.id}
              title={section.title}
              items={section.products ?? []}
              renderProductLink={renderListingLink}
            />
          );
        }
        if (section.kind === 'merchants') {
          return (
            <MerchantCarousel
              key={section.id}
              title={section.title}
              merchants={section.merchants}
              renderMerchantLink={renderMerchantLink}
              renderProductLink={renderListingLink}
              cardVariant="home"
            />
          );
        }
        return null;
      })}

      <AboutMercaria />

      <Footer />
    </>
  );
}

export default function HomeScreen() {
  const { t } = useTranslation();
  const { data, isLoading, isError, refetch } = useFeed();
  const onRetry = () => refetch();
  const [heroVisible, setHeroVisible] = useState(true);

  return (
    <ScreenShell
      hideComposer={Platform.OS === 'web' && heroVisible}
      surfaceClassName="bg-[#fbfbfb] dark:bg-background"
    >
      <Head>
        <title>{t('home.title')}</title>
        <meta
          name="description"
          content="Buy and sell new and secondhand items from shops and people — one page per product, every seller compared."
        />
      </Head>
      <FeedBody
        onHeroVisibilityChange={setHeroVisible}
        data={data}
        isLoading={isLoading}
        isError={isError}
        refetch={onRetry}
      />
    </ScreenShell>
  );
}
