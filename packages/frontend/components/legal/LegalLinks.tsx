import { Link } from 'expo-router';
import { Text } from '@mercaria/ui';
import { useTranslation } from '@/lib/i18n';

/**
 * "How ranking works" — the public explanation every ordered list of offers must
 * link to (DSA Article 27). One component so search, the comparison and the
 * product page cannot drift apart on wording or destination.
 */
export function RankingLink({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <Link href="/ranking" accessibilityRole="link" className={className ?? 'underline'}>
      <Text className="text-shop-caption text-text-secondary">{t('ranking.howItWorksLink')}</Text>
    </Link>
  );
}

/** The Price Tracker Notice, linked from every price comparison. */
export function PriceTrackerNoticeLink({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <Link href="/terms/price-tracker" accessibilityRole="link" className={className ?? 'underline'}>
      <Text className="text-shop-caption text-text-secondary">
        {t('shell.footer.links.priceTrackerNotice')}
      </Text>
    </Link>
  );
}

/** The seller's own information screen (declaration, trader details, tax, statements of reasons). */
export function SellerInformationLink({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <Link href="/sell/compliance" accessibilityRole="link" className={className ?? 'underline'}>
      <Text className="text-shop-caption text-text-secondary">
        {t('sellerCompliance.screen.link')}
      </Text>
    </Link>
  );
}
