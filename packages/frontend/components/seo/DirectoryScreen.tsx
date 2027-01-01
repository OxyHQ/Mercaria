import Head from 'expo-router/head';
import { Pressable, View } from 'react-native';
import { Link } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { Text } from '@mercaria/ui';
import { ScreenShell } from '@/components/shell/ScreenShell';
import { Footer } from '@/components/shell/Footer';
import { CatalogHead } from '@/components/seo/CatalogHead';
import { fetchDirectory } from '@/lib/api/catalog-seo';
import { queryKeys } from '@/lib/hooks/query-keys';
import { useTranslation } from '@/lib/i18n';

/**
 * A hub directory — `/brands` or `/stores` (SEO M4).
 *
 * The SAME read the SEO document is composed from (`GET /seo/directory/:kind`),
 * so what a crawler reads and what a shopper sees name the same entries. Each
 * entry is a plain link to its canonical page; only brands and shops with enough
 * real stock are listed, so the directory never leads to a page the policy
 * withheld.
 */
export function DirectoryScreen({ kind }: { readonly kind: 'brands' | 'stores' }) {
  const { t } = useTranslation();
  const query = useQuery({
    queryKey: queryKeys.catalog.directory(kind),
    queryFn: () => fetchDirectory(kind),
    staleTime: 1000 * 60 * 10,
    retry: 1,
  });
  const title = kind === 'brands' ? t('directory.brandsTitle') : t('directory.storesTitle');
  const intro = kind === 'brands' ? t('directory.brandsIntro') : t('directory.storesIntro');
  const entries = query.data?.entries ?? [];

  return (
    <ScreenShell contentClassName="pt-6">
      <Head>
        <title>{t('directory.brandsDocumentTitle', { title })}</title>
      </Head>
      <CatalogHead path={kind === 'brands' ? '/brands' : '/stores'} />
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
          <Text className="text-shop-body text-text-tertiary">{t('directory.loadError')}</Text>
        ) : null}
        {query.data !== undefined && entries.length === 0 ? (
          <Text className="text-shop-body text-text-tertiary">{t('directory.empty')}</Text>
        ) : null}

        {entries.map((entry) => (
          <Link
            key={entry.slug}
            href={
              kind === 'brands'
                ? { pathname: '/brands/[handle]', params: { handle: entry.slug } }
                : { pathname: '/stores/[handle]', params: { handle: entry.slug } }
            }
            asChild
          >
            <Pressable accessibilityRole="link" className="gap-space-2">
              <Text className="text-shop-bodyTitleSmall text-text underline">{entry.name}</Text>
              <Text className="text-shop-caption text-text-secondary">
                {kind === 'brands'
                  ? t('directory.brandCount', { count: entry.count })
                  : t('directory.storeCount', { count: entry.count })}
              </Text>
            </Pressable>
          </Link>
        ))}
      </View>
      <Footer />
    </ScreenShell>
  );
}
