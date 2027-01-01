import { View } from 'react-native';
import Head from 'expo-router/head';
import { Link } from 'expo-router';
import { Text } from '@mercaria/ui';
import { Footer } from '@/components/shell/Footer';
import { ScreenShell } from '@/components/shell/ScreenShell';
import { useTranslation } from '@/lib/i18n';

/**
 * The eleven ranking parameters, in the order `OFFER_RANKING_SIGNALS` declares
 * them (`@mercaria/shared-types` `offer-ranking.ts`). KEYS, not sentences: a
 * module-scope `const` is evaluated before the locale store rehydrates.
 */
const PARAMETERS = [
  { name: 'ranking.param.itemPrice.name', description: 'ranking.param.itemPrice.description' },
  {
    name: 'ranking.param.deliveryCost.name',
    description: 'ranking.param.deliveryCost.description',
  },
  {
    name: 'ranking.param.taxInclusion.name',
    description: 'ranking.param.taxInclusion.description',
  },
  {
    name: 'ranking.param.deliverySpeed.name',
    description: 'ranking.param.deliverySpeed.description',
  },
  { name: 'ranking.param.condition.name', description: 'ranking.param.condition.description' },
  {
    name: 'ranking.param.merchantRating.name',
    description: 'ranking.param.merchantRating.description',
  },
  {
    name: 'ranking.param.returnPolicy.name',
    description: 'ranking.param.returnPolicy.description',
  },
  {
    name: 'ranking.param.availabilityConfidence.name',
    description: 'ranking.param.availabilityConfidence.description',
  },
  {
    name: 'ranking.param.observationFreshness.name',
    description: 'ranking.param.observationFreshness.description',
  },
  {
    name: 'ranking.param.verifiedRelationship.name',
    description: 'ranking.param.verifiedRelationship.description',
  },
  {
    name: 'ranking.param.pickupProximity.name',
    description: 'ranking.param.pickupProximity.description',
  },
] as const;

/**
 * What never affects ranking — `OFFER_FORBIDDEN_RANKING_SIGNALS`, with brand and
 * merchant popularity read as ONE line for a shopper (the code keeps them as two
 * values). Each is enforced by the type system, the schema and a scanned test
 * (`docs/offer-ranking.md`), which is why the page can say "never".
 */
const NEVER = [
  'ranking.never.affiliateCommission',
  'ranking.never.commercialMargin',
  'ranking.never.marketplaceFee',
  'ranking.never.retailMargin',
  'ranking.never.fairCoinAcceptance',
  'ranking.never.merchantPlan',
  'ranking.never.nativeOfferPreference',
  'ranking.never.popularity',
  'ranking.never.sponsoredPlacement',
  'ranking.never.sensitiveAttributes',
] as const;

function Heading({ children }: { children: string }) {
  return (
    <Text className="mt-4 text-xl font-semibold leading-7 text-text" accessibilityRole="header">
      {children}
    </Text>
  );
}

/**
 * `/ranking` — how Mercaria orders offers (DSA Article 27; P2B Regulation
 * Article 5). Public and unauthenticated: it is linked from search and from the
 * comparison, and must read without an account.
 */
export default function RankingScreen() {
  const { t } = useTranslation();

  return (
    <ScreenShell contentClassName="pt-6">
      <Head>
        <title>{t('ranking.documentTitle')}</title>
        <link rel="canonical" href="https://mercaria.co/ranking" />
      </Head>
      <View className="mb-space-32 web:mx-auto web:w-full web:max-w-[760px] gap-space-16 px-5">
        <Text
          className="text-[28px] font-bold leading-[34px] tracking-tight text-text"
          accessibilityRole="header"
        >
          {t('ranking.title')}
        </Text>
        <Text className="text-base leading-6 text-text">{t('ranking.intro')}</Text>

        <Heading>{t('ranking.parametersHeading')}</Heading>
        <Text className="text-base leading-6 text-text">{t('ranking.parametersIntro')}</Text>
        <View className="gap-3" accessibilityRole="list">
          {PARAMETERS.map((parameter) => (
            <View key={parameter.name} accessibilityRole="none">
              <Text className="text-base font-semibold text-text">{t(parameter.name)}</Text>
              <Text className="text-sm leading-5 text-muted-foreground">
                {t(parameter.description)}
              </Text>
            </View>
          ))}
        </View>

        <Heading>{t('ranking.yourSortHeading')}</Heading>
        <Text className="text-base leading-6 text-text">{t('ranking.yourSortBody')}</Text>

        <Heading>{t('ranking.unknownHeading')}</Heading>
        <Text className="text-base leading-6 text-text">{t('ranking.unknownBody')}</Text>

        <Heading>{t('ranking.neverHeading')}</Heading>
        <Text className="text-base leading-6 text-text">{t('ranking.neverIntro')}</Text>
        <View className="gap-1" accessibilityRole="list">
          {NEVER.map((key) => (
            <Text key={key} className="text-base leading-6 text-text">
              {`• ${t(key)}`}
            </Text>
          ))}
        </View>
        <Text className="text-base leading-6 text-text">{t('ranking.paidBody')}</Text>

        <View className="mt-6 border-t border-border pt-4">
          <Link href="/terms/buyers" className="text-sm underline">
            <Text className="text-sm text-muted-foreground">{t('ranking.termsLink')}</Text>
          </Link>
        </View>
      </View>
      <Footer />
    </ScreenShell>
  );
}
