import { View } from 'react-native';
import type { SellerLegalType } from '@mercaria/shared-types';
import { Text } from '../ui/text';
import { useSharedUiTranslation } from '../../i18n/ui-translation';
import { SELLER_TYPE_A11Y_KEY, SELLER_TYPE_LABEL_KEYS } from '../../lib/seller-type-labels';

export interface SellerTypeBadgeProps {
  /** What the seller declared. Renders nothing when the seller has not declared. */
  sellerType: SellerLegalType | undefined;
}

/**
 * "Trader" or "Private seller", next to the seller's name (DSA Art. 30-31; Omnibus
 * Directive).
 *
 * A neutral chip with the words carrying the meaning, for `ConditionBadge`'s reasons:
 * a private seller is not a worse seller, it is a different legal footing, and a
 * colour would turn a disclosure into a recommendation. Nothing renders for an
 * individual who has not declared yet — a label is a legal claim, and Mercaria does
 * not know it until they say.
 */
export function SellerTypeBadge({ sellerType }: SellerTypeBadgeProps) {
  const t = useSharedUiTranslation();
  if (sellerType === undefined) return null;
  const label = t(SELLER_TYPE_LABEL_KEYS[sellerType]);
  return (
    <View
      testID="seller-type-badge"
      accessible
      accessibilityLabel={t(SELLER_TYPE_A11Y_KEY, { type: label })}
      className="self-start rounded-radius-max border border-border-secondary px-space-8 py-space-2"
    >
      <Text className="text-shop-captionMedium text-text-secondary">{label}</Text>
    </View>
  );
}
