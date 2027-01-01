import { useState } from 'react';
import { Pressable, View } from 'react-native';
import Head from 'expo-router/head';
import { Link } from 'expo-router';
import { Loading } from '@oxy.so/bloom/loading';
import { useOxy } from '@oxy.so/services/ui/client';
import { SellerTypeBadge, Text, formatDateTime } from '@mercaria/ui';
import { ScreenShell } from '@/components/shell/ScreenShell';
import { ListingSafetyForm } from '@/components/seller-compliance/ListingSafetyForm';
import { SellerDeclarationForm } from '@/components/seller-compliance/SellerDeclarationForm';
import { TraderProfileForm } from '@/components/seller-compliance/TraderProfileForm';
import { useTranslation } from '@/lib/i18n';
import {
  useMyListingsForSafety,
  useSellerCompliance,
  useSellerDeclarations,
} from '@/lib/hooks/use-seller-compliance';

/**
 * `/sell/compliance` — the seller's own legal standing (Omnibus Directive; DSA Art.
 * 30-31): whether they are a trader or a private seller, with the log of every time
 * they said so; for a trader, the identity buyers are shown and where verification
 * stands; and the product-safety facts for each listing.
 *
 * Private to the seller and not indexed (`sell` is a private segment). It is reached
 * from the sell flow, which asks for the declaration before a first listing.
 */
export default function SellerComplianceScreen() {
  const { t, locale } = useTranslation();
  const { isAuthenticated, openAccountDialog } = useOxy();
  const status = useSellerCompliance();
  const declarations = useSellerDeclarations();
  const isTrader = status.data?.sellerType === 'trader';
  const listings = useMyListingsForSafety(isTrader);
  const [changing, setChanging] = useState(false);
  const [safetyListingId, setSafetyListingId] = useState<string | undefined>(undefined);

  if (!isAuthenticated) {
    return (
      <ScreenShell>
        <Head>
          <title>{t('sellerCompliance.screen.documentTitle')}</title>
        </Head>
        <View className="items-center gap-4 py-16">
          <Text className="text-center text-muted-foreground">
            {t('sellerCompliance.screen.signIn')}
          </Text>
          <Pressable
            accessibilityRole="button"
            className="rounded-full bg-primary px-5 py-3"
            onPress={() => openAccountDialog()}
          >
            <Text className="text-primary-foreground">{t('sell.index.signIn.action')}</Text>
          </Pressable>
        </View>
      </ScreenShell>
    );
  }

  const declared = status.data?.sellerType ?? null;
  const needsDeclaration = declared === null || status.data?.repromptRequired === true;

  return (
    <ScreenShell>
      <Head>
        <title>{t('sellerCompliance.screen.documentTitle')}</title>
      </Head>
      <View className="gap-6 py-6">
        <Text accessibilityRole="header" className="text-2xl font-semibold">
          {t('sellerCompliance.screen.heading')}
        </Text>

        {status.isPending ? <Loading /> : null}
        {status.isError ? (
          <Text accessibilityRole="alert" className="text-sm text-destructive">
            {t('sellerCompliance.screen.loadFailed')}
          </Text>
        ) : null}

        {status.data ? (
          <>
            {needsDeclaration || changing ? (
              <SellerDeclarationForm
                current={declared}
                reprompt={status.data.repromptRequired}
                onDone={() => setChanging(false)}
              />
            ) : (
              <View className="flex-row flex-wrap items-center gap-3">
                <SellerTypeBadge sellerType={declared ?? undefined} />
                <Pressable accessibilityRole="button" onPress={() => setChanging(true)}>
                  <Text className="text-sm underline">
                    {t('sellerCompliance.screen.changeDeclaration')}
                  </Text>
                </Pressable>
              </View>
            )}

            {declared !== null ? (
              <View className="gap-2">
                <Text accessibilityRole="header" className="text-base font-semibold">
                  {t('sellerCompliance.history.heading')}
                </Text>
                {declarations.data && declarations.data.length > 0 ? (
                  declarations.data.map((entry) => (
                    <Text key={entry.id} className="text-sm text-muted-foreground">
                      {t('sellerCompliance.history.entry', {
                        type: t(
                          entry.sellerType === 'trader'
                            ? 'sellerCompliance.type.trader'
                            : 'sellerCompliance.type.private',
                        ),
                        date: formatDateTime(entry.declaredAt, locale) ?? entry.declaredAt,
                        version: entry.termsVersion,
                      })}
                    </Text>
                  ))
                ) : (
                  <Text className="text-sm text-muted-foreground">
                    {t('sellerCompliance.history.empty')}
                  </Text>
                )}
              </View>
            ) : null}

            {isTrader ? (
              <>
                <TraderProfileForm
                  key={status.data.trader?.updatedAt ?? 'new'}
                  trader={status.data.trader}
                />

                <View className="gap-4 rounded-2xl border border-border p-4">
                  <Text accessibilityRole="header" className="text-lg font-semibold">
                    {t('sellerCompliance.safety.heading')}
                  </Text>
                  <Text className="text-sm text-muted-foreground">
                    {t('sellerCompliance.safety.intro')}
                  </Text>
                  {listings.data && listings.data.length === 0 ? (
                    <Text className="text-sm text-muted-foreground">
                      {t('sellerCompliance.safety.noListings')}
                    </Text>
                  ) : null}
                  {(listings.data ?? []).map((listing) => (
                    <Pressable
                      key={listing.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected: safetyListingId === listing.id }}
                      onPress={() => setSafetyListingId(listing.id)}
                      className={`rounded-xl border p-3 ${
                        safetyListingId === listing.id ? 'border-primary' : 'border-border'
                      }`}
                    >
                      <Text className="text-sm font-medium">{listing.title}</Text>
                    </Pressable>
                  ))}
                  {safetyListingId ? <ListingSafetyForm listingId={safetyListingId} /> : null}
                </View>
              </>
            ) : null}

            <Link href="/sell/statements" accessibilityRole="link" className="self-start underline">
              <Text className="text-sm text-muted-foreground">{t('notices.statements.link')}</Text>
            </Link>

            <Link href="/sell/tax" accessibilityRole="link" className="self-start underline">
              <Text className="text-sm">{t('sellerCompliance.screen.taxLink')}</Text>
            </Link>
          </>
        ) : null}
      </View>
    </ScreenShell>
  );
}
