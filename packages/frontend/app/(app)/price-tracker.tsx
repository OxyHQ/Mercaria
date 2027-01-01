import Head from 'expo-router/head';
import { Pressable, View } from 'react-native';
import { Link } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import type { PriceTrackerDrop } from '@mercaria/shared-types';
import { Text, useFormatters } from '@mercaria/ui';
import { ScreenShell } from '@/components/shell/ScreenShell';
import { Footer } from '@/components/shell/Footer';
import { CatalogHead } from '@/components/seo/CatalogHead';
import { fetchPriceTracker } from '@/lib/api/catalog-seo';
import { queryKeys } from '@/lib/hooks/query-keys';
import { useTranslation } from '@/lib/i18n';

/**
 * `/price-tracker` — how price tracking works, the products with recorded price
 * history, and the real recent drops (SEO M3).
 *
 * The SAME read the SEO document is composed from (`GET /seo/price-tracker`), so
 * what a crawler reads and what a shopper sees name the same products. A drop is
 * one seller's offer against itself in one currency — never a comparison between
 * sellers and never a `compareAtPrice` — and every amount is shown in the
 * currency it was recorded in. Personal alerts stay at the private
 * `/price-alerts`.
 */
export default function PriceTrackerScreen() {
  const { t } = useTranslation();
  const { formatSourceMoney } = useFormatters();
  const query = useQuery({
    queryKey: queryKeys.catalog.priceTracker,
    queryFn: fetchPriceTracker,
    staleTime: 1000 * 60 * 10,
    retry: 1,
  });
  const read = query.data;

  const dropNote = (drop: PriceTrackerDrop): string =>
    t('priceTracker.dropNote', {
      from: formatSourceMoney({ amount: drop.fromAmount, currency: drop.currency }) ?? '',
      to: formatSourceMoney({ amount: drop.toAmount, currency: drop.currency }) ?? '',
      percent: drop.percent.toFixed(1),
      since: drop.since,
      until: drop.until,
    });

  return (
    <ScreenShell contentClassName="pt-6">
      <Head>
        <title>{t('priceTracker.documentTitle', { title: t('priceTracker.title') })}</title>
      </Head>
      <CatalogHead path="/price-tracker" />
      <View className="mb-space-32 web:mx-auto web:w-full web:max-w-[960px] gap-space-24 px-5">
        <Text
          className="text-[36px] font-bold leading-[40px] tracking-tight text-text"
          accessibilityRole="header"
        >
          {t('priceTracker.title')}
        </Text>
        <Text className="text-shop-body text-text-secondary">{t('priceTracker.intro')}</Text>

        <View className="gap-space-8">
          <Text className="text-shop-sectionTitle text-text" accessibilityRole="header">
            {t('priceTracker.howTitle')}
          </Text>
          <Text className="text-shop-body text-text-secondary">{t('priceTracker.howRecord')}</Text>
          <Text className="text-shop-body text-text-secondary">{t('priceTracker.howShown')}</Text>
          <Text className="text-shop-body text-text-secondary">{t('priceTracker.howAlerts')}</Text>
          <Link href="/price-alerts" asChild>
            <Pressable accessibilityRole="link">
              <Text className="text-shop-body text-text underline">
                {t('priceTracker.alertsLink')}
              </Text>
            </Pressable>
          </Link>
        </View>

        {query.isLoading ? (
          <Text className="text-shop-body text-text-tertiary">{t('common.loading')}</Text>
        ) : null}
        {query.isError ? (
          <Text className="text-shop-body text-text-tertiary">{t('priceTracker.loadError')}</Text>
        ) : null}

        {read === undefined ? null : (
          <>
            <View className="gap-space-8">
              <Text className="text-shop-sectionTitle text-text" accessibilityRole="header">
                {t('priceTracker.dropsTitle', { days: read.windowDays })}
              </Text>
              {read.drops.length === 0 ? (
                <Text className="text-shop-body text-text-tertiary">
                  {t('priceTracker.dropsEmpty')}
                </Text>
              ) : (
                read.drops.map((drop) => (
                  <Link
                    key={`${drop.slug}-${drop.until}`}
                    href={{ pathname: '/p/[handle]', params: { handle: drop.slug } }}
                    asChild
                  >
                    <Pressable accessibilityRole="link" className="gap-space-2">
                      <Text className="text-shop-bodyTitleSmall text-text underline">
                        {drop.name}
                      </Text>
                      <Text className="text-shop-caption text-text-secondary">
                        {dropNote(drop)}
                      </Text>
                    </Pressable>
                  </Link>
                ))
              )}
            </View>

            <View className="gap-space-8">
              <Text className="text-shop-sectionTitle text-text" accessibilityRole="header">
                {t('priceTracker.trackedTitle')}
              </Text>
              {read.tracked.length === 0 ? (
                <Text className="text-shop-body text-text-tertiary">
                  {t('priceTracker.trackedEmpty')}
                </Text>
              ) : (
                read.tracked.map((product) => (
                  <Link
                    key={product.slug}
                    href={{ pathname: '/p/[handle]', params: { handle: product.slug } }}
                    asChild
                  >
                    <Pressable accessibilityRole="link" className="gap-space-2">
                      <Text className="text-shop-bodyTitleSmall text-text underline">
                        {product.name}
                      </Text>
                      <Text className="text-shop-caption text-text-secondary">
                        {t('priceTracker.trackedNote', {
                          count: product.observations,
                          since: product.since,
                        })}
                      </Text>
                    </Pressable>
                  </Link>
                ))
              )}
            </View>

            {read.categories.length === 0 ? null : (
              <View className="gap-space-8">
                <Text className="text-shop-sectionTitle text-text" accessibilityRole="header">
                  {t('priceTracker.categoriesTitle')}
                </Text>
                {read.categories.map((category) => (
                  <Link
                    key={category.slug}
                    href={{ pathname: '/categories/[handle]', params: { handle: category.slug } }}
                    asChild
                  >
                    <Pressable accessibilityRole="link">
                      <Text className="text-shop-body text-text underline">{category.name}</Text>
                    </Pressable>
                  </Link>
                ))}
              </View>
            )}
          </>
        )}
      </View>
      <Footer />
    </ScreenShell>
  );
}
