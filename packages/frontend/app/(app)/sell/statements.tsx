import { useState } from 'react';
import { Pressable, View } from 'react-native';
import Head from 'expo-router/head';
import { Loading } from '@oxy.so/bloom/loading';
import { useOxy } from '@oxy.so/services/ui/client';
import type { AbuseReportedType } from '@mercaria/shared-types';
import { Text } from '@mercaria/ui';
import { ComplaintForm } from '@/components/notices/ComplaintForm';
import { StatementOfReasons } from '@/components/notices/StatementOfReasons';
import { ScreenShell } from '@/components/shell/ScreenShell';
import { useMyStatements } from '@/lib/hooks/use-notices';
import { useTranslation } from '@/lib/i18n';

const SUBJECT_KEYS: Readonly<Record<AbuseReportedType, string>> = {
  listing: 'notices.subjectType.listing',
  review: 'notices.subjectType.review',
  seller: 'notices.subjectType.seller',
  store: 'notices.subjectType.store',
};

/**
 * `/sell/statements` — the statements of reasons addressed to the signed-in seller
 * (DSA Art. 17), each with the way to challenge it (Art. 20). Private to the seller
 * and not indexed (`sell` is a private segment).
 */
export default function SellerStatementsScreen() {
  const { t } = useTranslation();
  const { isAuthenticated, openAccountDialog } = useOxy();
  const statements = useMyStatements();
  const [challenging, setChallenging] = useState<string | undefined>(undefined);

  if (!isAuthenticated) {
    return (
      <ScreenShell>
        <Head>
          <title>{t('notices.statements.documentTitle')}</title>
        </Head>
        <View className="items-center gap-4 py-16">
          <Text className="text-center text-muted-foreground">
            {t('notices.statements.signIn')}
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

  return (
    <ScreenShell>
      <Head>
        <title>{t('notices.statements.documentTitle')}</title>
      </Head>
      <View className="gap-4 py-6">
        <Text accessibilityRole="header" className="text-2xl font-semibold">
          {t('notices.statements.heading')}
        </Text>
        <Text className="text-sm text-muted-foreground">{t('notices.statements.intro')}</Text>

        {statements.isPending ? <Loading /> : null}
        {statements.isError ? (
          <Text accessibilityRole="alert" className="text-sm text-destructive">
            {t('notices.statements.loadFailed')}
          </Text>
        ) : null}
        {statements.data && statements.data.length === 0 ? (
          <Text className="text-sm text-muted-foreground">{t('notices.statements.empty')}</Text>
        ) : null}

        {(statements.data ?? []).map((statement) => (
          <View key={statement.reference} className="gap-3">
            <Text className="text-sm font-medium">
              {t('notices.statements.about', { type: t(SUBJECT_KEYS[statement.subjectType]) })}
            </Text>
            <StatementOfReasons statement={statement} />
            {challenging === statement.reference ? (
              <ComplaintForm statementReference={statement.reference} askEmail={false} />
            ) : (
              <Pressable
                accessibilityRole="button"
                className="self-start rounded-full border border-border px-4 py-2"
                onPress={() => setChallenging(statement.reference)}
              >
                <Text className="text-sm">{t('notices.statements.challenge')}</Text>
              </Pressable>
            )}
          </View>
        ))}
      </View>
    </ScreenShell>
  );
}
