import { View } from 'react-native';
import type {
  DsaDecision,
  DsaStatementGround,
  StatementOfReasonsDTO,
} from '@mercaria/shared-types';
import { Text, formatDateTime } from '@mercaria/ui';
import { useTranslation } from '@/lib/i18n';
import { COMPLAINT_WINDOW_MONTHS } from '@/lib/notices/notice-form';

/** What Mercaria decided, as KEYS in a `Record` over the closed set: a new decision fails `tsc` here. */
const DECISION_KEYS: Readonly<Record<DsaDecision, string>> = {
  removed: 'notices.statement.decision.removed',
  restricted: 'notices.statement.decision.restricted',
  changes_requested: 'notices.statement.decision.changesRequested',
  no_action: 'notices.statement.decision.noAction',
};

const GROUND_KEYS: Readonly<Record<DsaStatementGround, string>> = {
  illegal_content: 'notices.statement.ground.illegalContent',
  terms_and_conditions: 'notices.statement.ground.terms',
};

/**
 * A statement of reasons (DSA Art. 17), the way its recipient reads it: the decision,
 * the facts relied on, the ground, whether automated means were involved, and every
 * way to challenge it. It never names a notifier — the statement carries none.
 */
export function StatementOfReasons({ statement }: { statement: StatementOfReasonsDTO }) {
  const { t, locale } = useTranslation();
  const yes = t('notices.common.yes');
  const no = t('notices.common.no');
  const issued = formatDateTime(statement.issuedAt, locale) ?? statement.issuedAt;

  return (
    <View className="gap-3 rounded-2xl border border-border p-4">
      <Text accessibilityRole="header" className="text-lg font-semibold">
        {t('notices.statement.heading')}
      </Text>
      <Text className="text-sm text-muted-foreground">
        {t('notices.statement.reference', { reference: statement.reference })}
      </Text>
      <Text className="text-sm text-muted-foreground">
        {t('notices.statement.issued', { date: issued })}
      </Text>

      <Text className="text-sm font-medium">{t('notices.statement.decisionLabel')}</Text>
      <Text className="text-base">{t(DECISION_KEYS[statement.decision])}</Text>

      <Text className="text-sm font-medium">{t('notices.statement.factsLabel')}</Text>
      <Text className="text-base">{statement.facts}</Text>

      <Text className="text-sm font-medium">{t('notices.statement.groundLabel')}</Text>
      <Text className="text-base">{t(GROUND_KEYS[statement.ground.kind])}</Text>
      <Text className="text-sm text-muted-foreground">{statement.ground.detail}</Text>

      <Text className="text-sm">
        {t('notices.statement.automatedDetection', {
          answer: statement.automatedDetection ? yes : no,
        })}
      </Text>
      <Text className="text-sm">
        {t('notices.statement.automatedDecision', {
          answer: statement.automatedDecision ? yes : no,
        })}
      </Text>

      <Text accessibilityRole="header" className="text-base font-semibold">
        {t('notices.statement.redressHeading')}
      </Text>
      <Text className="text-sm">
        {t('notices.statement.redressInternal', {
          months: COMPLAINT_WINDOW_MONTHS,
          email: statement.redress.internalComplaint.email,
        })}
      </Text>
      <Text className="text-sm">{t('notices.statement.redressOutOfCourt')}</Text>
      <Text className="text-sm">{t('notices.statement.redressCourt')}</Text>
    </View>
  );
}
