import { useState } from 'react';
import { Pressable, View } from 'react-native';
import Head from 'expo-router/head';
import { Link } from 'expo-router';
import { Button } from '@oxy.so/bloom/button';
import { Loading } from '@oxy.so/bloom/loading';
import { useOxy } from '@oxy.so/services/ui/client';
import type { Dac7CollectionRequestDTO } from '@mercaria/shared-types';
import { Text, formatDate } from '@mercaria/ui';
import { ScreenShell } from '@/components/shell/ScreenShell';
import { ProfileSummary } from '@/components/dac7/ProfileSummary';
import { TaxProfileForm } from '@/components/dac7/TaxProfileForm';
import { YearSummaryCard } from '@/components/dac7/YearSummaryCard';
import { useDac7Status, useDac7Year } from '@/lib/hooks/use-dac7';
import { useTranslation } from '@/lib/i18n';

/** The seller's own copy of one year: what would be reported, with the identifiers masked. */
function YearCopy({
  year,
  profile,
}: {
  year: number;
  profile: Parameters<typeof ProfileSummary>[0]['profile'] | null;
}) {
  const { t } = useTranslation();
  const summary = useDac7Year(year, true);
  return (
    <View className="gap-3 rounded-xl border border-dashed border-border p-4">
      <Text accessibilityRole="header" className="text-sm font-semibold">
        {t('dac7.copy.heading', { year })}
      </Text>
      <Text className="text-xs text-muted-foreground">{t('dac7.copy.note')}</Text>
      {summary.isPending ? <Loading /> : null}
      {summary.isError ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t('dac7.copy.loadFailed')}
        </Text>
      ) : null}
      {summary.data ? <YearSummaryCard summary={summary.data} /> : null}
      {profile ? (
        <ProfileSummary profile={profile} />
      ) : (
        <Text className="text-sm text-muted-foreground">{t('dac7.copy.noProfile')}</Text>
      )}
    </View>
  );
}

function RequestNotice({ request }: { request: Dac7CollectionRequestDTO }) {
  const { t, locale } = useTranslation();
  const date = (iso: string) => formatDate(iso, locale) ?? iso;
  const stopped = request.status === 'actioned';
  return (
    <View
      accessibilityRole={stopped ? 'alert' : 'text'}
      className={`gap-1 rounded-xl border p-4 ${stopped ? 'border-destructive' : 'border-border'}`}
    >
      <Text className="text-sm font-semibold">
        {t(stopped ? 'dac7.request.stoppedHeading' : 'dac7.request.heading', {
          year: request.year,
        })}
      </Text>
      {stopped ? (
        <Text className="text-sm text-destructive">{t('dac7.request.stoppedBody')}</Text>
      ) : null}
      <Text className="text-sm">
        {t('dac7.request.requestedOn', { date: date(request.initialRequestAt) })}
      </Text>
      <Text className="text-sm text-muted-foreground">
        {request.firstReminderAt
          ? t('dac7.request.firstReminder', { date: date(request.firstReminderAt) })
          : t('dac7.request.noFirstReminder')}
      </Text>
      <Text className="text-sm text-muted-foreground">
        {request.secondReminderAt
          ? t('dac7.request.secondReminder', { date: date(request.secondReminderAt) })
          : t('dac7.request.noSecondReminder')}
      </Text>
      {stopped ? null : (
        <Text className="text-sm">
          {t('dac7.request.stopAfter', { date: date(request.actionEligibleAt) })}
        </Text>
      )}
    </View>
  );
}

/**
 * `/sell/tax` — the seller's DAC7 tax information (Council Directive (EU) 2021/514):
 * why Mercaria asks, where the request and its reminders stand, the form, what is on
 * file (masked), and each year's totals with the seller's own copy of what is reported.
 *
 * Private to the seller and not indexed (`sell` is a private segment).
 */
export default function SellerTaxScreen() {
  const { t } = useTranslation();
  const { isAuthenticated, openAccountDialog } = useOxy();
  const status = useDac7Status();
  const [editing, setEditing] = useState(false);
  const [copyYear, setCopyYear] = useState<number | undefined>(undefined);

  if (!isAuthenticated) {
    return (
      <ScreenShell>
        <Head>
          <title>{t('dac7.screen.documentTitle')}</title>
        </Head>
        <View className="items-center gap-4 py-16">
          <Text className="text-center text-muted-foreground">{t('dac7.screen.signIn')}</Text>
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

  const profile = status.data?.profile ?? null;
  const showForm = editing || (status.data !== undefined && profile === null);

  return (
    <ScreenShell>
      <Head>
        <title>{t('dac7.screen.documentTitle')}</title>
      </Head>
      <View className="gap-6 py-6">
        <Text accessibilityRole="header" className="text-2xl font-semibold">
          {t('dac7.screen.heading')}
        </Text>
        <View className="gap-2">
          <Text className="text-sm">{t('dac7.screen.why')}</Text>
          <Text className="text-sm text-muted-foreground">{t('dac7.screen.threshold')}</Text>
        </View>

        {status.isPending ? <Loading /> : null}
        {status.isError ? (
          <Text accessibilityRole="alert" className="text-sm text-destructive">
            {t('dac7.screen.loadFailed')}
          </Text>
        ) : null}

        {status.data ? (
          <>
            {status.data.request ? <RequestNotice request={status.data.request} /> : null}

            {showForm ? (
              <TaxProfileForm
                key={profile?.updatedAt ?? 'new'}
                profile={profile}
                onDone={() => setEditing(false)}
              />
            ) : profile ? (
              <View className="gap-3 rounded-2xl border border-border p-4">
                <Text accessibilityRole="header" className="text-lg font-semibold">
                  {t('dac7.profile.heading')}
                </Text>
                <ProfileSummary profile={profile} />
                <Button appearance="subtle" tone="neutral" onPress={() => setEditing(true)}>
                  {t('dac7.profile.update')}
                </Button>
              </View>
            ) : null}

            <View className="gap-3">
              <Text accessibilityRole="header" className="text-lg font-semibold">
                {t('dac7.years.heading')}
              </Text>
              {status.data.years.length === 0 ? (
                <Text className="text-sm text-muted-foreground">{t('dac7.years.empty')}</Text>
              ) : (
                status.data.years.map((summary) => (
                  <View key={summary.year} className="gap-2">
                    <YearSummaryCard summary={summary} />
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ expanded: copyYear === summary.year }}
                      onPress={() =>
                        setCopyYear(copyYear === summary.year ? undefined : summary.year)
                      }
                    >
                      <Text className="text-sm underline">
                        {t(copyYear === summary.year ? 'dac7.copy.hide' : 'dac7.copy.show', {
                          year: summary.year,
                        })}
                      </Text>
                    </Pressable>
                    {copyYear === summary.year ? (
                      <YearCopy year={summary.year} profile={profile} />
                    ) : null}
                  </View>
                ))
              )}
            </View>

            <Link href="/sell/compliance" accessibilityRole="link" className="self-start underline">
              <Text className="text-sm text-muted-foreground">{t('dac7.screen.backLink')}</Text>
            </Link>
          </>
        ) : null}
      </View>
    </ScreenShell>
  );
}
