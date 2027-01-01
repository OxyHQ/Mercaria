import { View } from 'react-native';
import Head from 'expo-router/head';
import { useLocalSearchParams } from 'expo-router';
import { Loading } from '@oxy.so/bloom/loading';
import type { DsaNoticeStatus } from '@mercaria/shared-types';
import { Text, formatDateTime } from '@mercaria/ui';
import { ComplaintForm } from '@/components/notices/ComplaintForm';
import { StatementOfReasons } from '@/components/notices/StatementOfReasons';
import { ScreenShell } from '@/components/shell/ScreenShell';
import { apiNoticeFailure } from '@/lib/api/notices';
import { useNoticeStatus } from '@/lib/hooks/use-notices';
import { useTranslation } from '@/lib/i18n';
import { isNoticeReference } from '@/lib/notices/notice-form';

const STATE_KEYS: Readonly<Record<DsaNoticeStatus, string>> = {
  received: 'notices.status.state.received',
  under_review: 'notices.status.state.underReview',
  decided: 'notices.status.state.decided',
};

/**
 * `/notices/:reference` — a notifier follows their notice (DSA Art. 16(5)) and reads
 * the statement of reasons. PUBLIC and account-less: the reference is the credential,
 * it is unguessable, and the page carries no personal data. Not indexed.
 */
export default function NoticeStatusScreen() {
  const { t, locale } = useTranslation();
  const { reference = '' } = useLocalSearchParams<{ reference: string }>();
  const valid = isNoticeReference(reference);
  const notice = useNoticeStatus(reference, valid);
  const missing = !valid || (notice.isError && apiNoticeFailure(notice.error) === 'notFound');

  return (
    <ScreenShell>
      <Head>
        <title>{t('notices.status.documentTitle')}</title>
        <meta name="robots" content="noindex" />
      </Head>
      <View className="gap-4 py-6">
        <Text accessibilityRole="header" className="text-2xl font-semibold">
          {t('notices.status.heading')}
        </Text>

        {valid && notice.isPending ? <Loading /> : null}
        {missing ? (
          <Text accessibilityRole="alert" className="text-sm text-destructive">
            {t('notices.status.notFound')}
          </Text>
        ) : null}
        {!missing && notice.isError ? (
          <Text accessibilityRole="alert" className="text-sm text-destructive">
            {t('notices.status.loadFailed')}
          </Text>
        ) : null}

        {notice.data ? (
          <>
            <Text className="text-sm text-muted-foreground">
              {t('notices.status.reference', { reference: notice.data.reference })}
            </Text>
            <Text className="text-sm text-muted-foreground">
              {t('notices.status.received', {
                date: formatDateTime(notice.data.receivedAt, locale) ?? notice.data.receivedAt,
              })}
            </Text>
            <Text className="text-base font-medium">{t(STATE_KEYS[notice.data.status])}</Text>
            {notice.data.decidedAt ? (
              <Text className="text-sm text-muted-foreground">
                {t('notices.status.decidedOn', {
                  date: formatDateTime(notice.data.decidedAt, locale) ?? notice.data.decidedAt,
                })}
              </Text>
            ) : null}
            {notice.data.statement ? (
              <>
                <StatementOfReasons statement={notice.data.statement} />
                <ComplaintForm statementReference={notice.data.statement.reference} askEmail />
              </>
            ) : null}
          </>
        ) : null}
      </View>
    </ScreenShell>
  );
}
