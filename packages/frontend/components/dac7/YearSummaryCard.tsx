import { View } from 'react-native';
import type { CurrencyCode, Dac7YearSummaryDTO } from '@mercaria/shared-types';
import { Text, useFormatters } from '@mercaria/ui';
import { useTranslation } from '@/lib/i18n';
import { classifyYear, type YearOutcome } from '@/lib/dac7/tax-form';

/** What a year means for the seller, in words. KEYS in a `Record` over the closed set. */
const OUTCOME_KEYS: Readonly<Record<YearOutcome, string>> = {
  no_sales: 'dac7.year.outcome.noSales',
  exempt: 'dac7.year.outcome.exempt',
  undetermined: 'dac7.year.outcome.undetermined',
  reportable: 'dac7.year.outcome.reportable',
};

/**
 * One calendar year of a seller's sales as DAC7 sees them: per quarter and currency,
 * what they sold, what they were paid and what Mercaria withheld, and whether the
 * year is reported. Amounts are minor units of the stated currency and go through the
 * shared formatter; nothing is converted, so two currencies are two lines.
 */
export function YearSummaryCard({ summary }: { summary: Dac7YearSummaryDTO }) {
  const { t } = useTranslation();
  const { formatMoney } = useFormatters();
  const money = (amount: number, currency: string) =>
    formatMoney({ amount, currency: currency as CurrencyCode });
  const outcome = classifyYear(summary);

  return (
    <View className="gap-2 rounded-xl border border-border p-4">
      <Text accessibilityRole="header" className="text-base font-semibold">
        {t('dac7.year.heading', { year: summary.year })}
      </Text>
      <Text className="text-sm">{t(OUTCOME_KEYS[outcome])}</Text>
      <Text className="text-sm text-muted-foreground">
        {t(summary.profileOnFile ? 'dac7.year.profileOnFile' : 'dac7.year.profileMissing')}
      </Text>
      <Text className="text-sm">{t('dac7.year.totalSales', { count: summary.totalSales })}</Text>
      {Object.entries(summary.considerationByCurrency).map(([currency, amount]) => (
        <Text key={`c-${currency}`} className="text-sm">
          {t('dac7.year.consideration', { amount: money(amount, currency) })}
        </Text>
      ))}
      {Object.entries(summary.feesByCurrency).map(([currency, amount]) => (
        <Text key={`f-${currency}`} className="text-sm">
          {t('dac7.year.fees', { amount: money(amount, currency) })}
        </Text>
      ))}
      {summary.quarters.map((quarter) => (
        <Text
          key={`${quarter.quarter}-${quarter.currency}`}
          className="text-xs text-muted-foreground"
        >
          {t('dac7.year.quarter', {
            quarter: quarter.quarter,
            count: quarter.salesCount,
            consideration: money(quarter.considerationAmount, quarter.currency),
            fees: money(quarter.feesAmount, quarter.currency),
          })}
        </Text>
      ))}
    </View>
  );
}
