import { Pressable, View } from 'react-native';
import { Text } from '../ui/text';
import { useSharedUiTranslation } from '../../i18n/ui-translation';
import {
  PRIVATE_SELLER_NOTICE_KEY,
  PRIVATE_SELLER_NOTICE_LINK_KEY,
} from '../../lib/seller-type-labels';

export interface PrivateSellerNoticeProps {
  /**
   * Opens the Buyer Terms. Supplied by the app (which owns routing) rather than
   * hardcoded here; without it the notice renders as text alone.
   */
  onPressTerms?: () => void;
}

/**
 * Shown next to the buy button when the seller is a PRIVATE seller: the buyer is
 * told, before paying, that consumer-law rights for purchases from traders do not
 * apply (Omnibus Directive; Mercaria Buyer Terms §2.3).
 *
 * One sentence, one key, wherever it appears. It is a statement about the buyer's
 * rights, not a promotional badge, so it is plain text with no colour treatment.
 */
export function PrivateSellerNotice({ onPressTerms }: PrivateSellerNoticeProps) {
  const t = useSharedUiTranslation();
  return (
    <View
      testID="private-seller-notice"
      accessibilityRole="alert"
      className="gap-space-4 rounded-radius-16 border border-border-secondary p-space-12"
    >
      <Text className="text-shop-bodySmall text-text">{t(PRIVATE_SELLER_NOTICE_KEY)}</Text>
      {onPressTerms ? (
        <Pressable accessibilityRole="link" onPress={onPressTerms} className="self-start">
          <Text className="text-shop-caption text-text-secondary underline">
            {t(PRIVATE_SELLER_NOTICE_LINK_KEY)}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}
