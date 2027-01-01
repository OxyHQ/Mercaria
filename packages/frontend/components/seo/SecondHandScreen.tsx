import Head from 'expo-router/head';
import { Pressable, View } from 'react-native';
import { Link } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Text } from '@mercaria/ui';
import { ScreenShell } from '@/components/shell/ScreenShell';
import { Footer } from '@/components/shell/Footer';
import { CatalogHead } from '@/components/seo/CatalogHead';
import { fetchSecondHand } from '@/lib/api/catalog-seo';
import { queryKeys } from '@/lib/hooks/query-keys';
import { useTranslation } from '@/lib/i18n';

/**
 * `/second-hand` and `/second-hand/:handle` — the second-hand hub and one
 * category of it (SEO M6).
 *
 * The SAME read the SEO document is composed from (`GET /seo/second-hand`), so a
 * crawler's copy and a shopper's name the same listings. Each listing is a plain
 * link to its own page; a category page is indexable only from five listings and
 * says `noindex` below that, which the document decides, not this screen.
 */
export function SecondHandScreen({ category }: { readonly category?: string }) {
  const { t } = useTranslation();
  const query = useQuery({
    queryKey: queryKeys.catalog.secondHand(category ?? ''),
    queryFn: () => fetchSecondHand(category),
    staleTime: 1000 * 60 * 5,
    retry: 1,
  });
  const read = query.data;
  const title =
    read?.category === undefined
      ? t('secondHand.title')
      : t('secondHand.categoryTitle', { category: read.category.name });
  const intro =
    read?.category === undefined
      ? t('secondHand.intro')
      : t('secondHand.categoryIntro', { category: read.category.name });

  return (
    <ScreenShell contentClassName="pt-6">
      <Head>
        <title>{t('secondHand.documentTitle', { title })}</title>
      </Head>
      <CatalogHead
        path={
          category === undefined ? '/second-hand' : `/second-hand/${encodeURIComponent(category)}`
        }
      />
      <View className="mb-space-32 web:mx-auto web:w-full web:max-w-[960px] gap-space-16 px-5">
        <Text
          className="text-[36px] font-bold leading-[40px] tracking-tight text-text"
          accessibilityRole="header"
        >
          {title}
        </Text>
        <Text className="text-shop-body text-text-secondary">{intro}</Text>

        {query.isLoading ? (
          <Text className="text-shop-body text-text-tertiary">{t('common.loading')}</Text>
        ) : null}
        {query.isError ? (
          <Text className="text-shop-body text-text-tertiary">{t('secondHand.loadError')}</Text>
        ) : null}

        {read === undefined || read.categories.length === 0 ? null : (
          <View className="gap-space-8">
            <Text className="text-shop-sectionTitle text-text" accessibilityRole="header">
              {t('secondHand.categoriesTitle')}
            </Text>
            {read.categories.map((entry) => (
              <Link
                key={entry.slug}
                href={{ pathname: '/second-hand/[handle]', params: { handle: entry.slug } }}
                asChild
              >
                <Pressable accessibilityRole="link" className="gap-space-2">
                  <Text className="text-shop-bodyTitleSmall text-text underline">{entry.name}</Text>
                  <Text className="text-shop-caption text-text-secondary">
                    {t('secondHand.count', { count: entry.count })}
                  </Text>
                </Pressable>
              </Link>
            ))}
          </View>
        )}

        {read === undefined ? null : (
          <View className="gap-space-8">
            <Text className="text-shop-sectionTitle text-text" accessibilityRole="header">
              {t('secondHand.listingsTitle')}
            </Text>
            {read.listings.length === 0 ? (
              <Text className="text-shop-body text-text-tertiary">{t('secondHand.empty')}</Text>
            ) : (
              read.listings.map((listing) => (
                <Link
                  key={listing.id}
                  href={{ pathname: '/products/[id]', params: { id: listing.id } }}
                  asChild
                >
                  <Pressable accessibilityRole="link">
                    <Text className="text-shop-body text-text underline">{listing.title}</Text>
                  </Pressable>
                </Link>
              ))
            )}
          </View>
        )}
      </View>
      <Footer />
    </ScreenShell>
  );
}
