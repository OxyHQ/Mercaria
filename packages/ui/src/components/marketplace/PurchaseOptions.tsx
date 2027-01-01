import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';
import { Button } from '@oxy.so/bloom/button';
import { ShopDetailIcon } from './ShopDetailIcon';
import { Text } from '../ui/text';
import { useSharedUiTranslation } from '../../i18n/ui-translation';
import { useShopControlProps } from '../../lib/useShopControlProps';
import { useColorScheme } from '../../lib/useColorScheme';
import { usePrefersReducedMotion } from '@oxy.so/bloom/hooks';

export interface PurchaseOptionsProps {
  canBuy: boolean;
  isPending: boolean;
  /** A selected unavailable variant is sold out, not an incomplete selection. */
  hasSelection?: boolean;
  added?: boolean;
  /** Selling-plan panels place the two actions on one row. */
  horizontal?: boolean;
  purchaseKind?: 'one-time' | 'subscription';
  /** Real saved-item state and action owned by the caller. Only shown for a
   * selected sold-out variant; never substitutes for choosing an option. */
  unavailableSaveAction?: {
    saved: boolean;
    pending: boolean;
    label: string;
    accessibilityLabel: string;
    onPress: () => void;
  };
  onAddToCart: () => void;
  onBuyNow: () => void;
}

/** Shop slides two full-height labels inside the purchase button after success.
 * Keep the animated copy decorative: the button's accessible label owns state. */
function AddToCartLabel({ added }: { added: boolean }) {
  const t = useSharedUiTranslation();
  const reduced = usePrefersReducedMotion();
  const progress = useSharedValue(added ? 1 : 0);
  useEffect(() => {
    const target = added ? 1 : 0;
    progress.value = reduced
      ? target
      : withDelay(
          150,
          withTiming(target, {
            duration: 300,
            easing: Easing.bezier(0.42, 0, 0.58, 1),
          }),
        );
  }, [added, progress, reduced]);
  const motion = useAnimatedStyle(() => ({ transform: [{ translateY: -52 * progress.value }] }));
  return (
    <View
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ height: 52, width: '100%', overflow: 'hidden' }}
    >
      <Animated.View testID="add-to-cart-label-motion" style={[{ height: 104 }, motion]}>
        <View style={{ height: 52, alignItems: 'center', justifyContent: 'center' }}>
          <Text className="text-shop-buttonLarge text-white">{t('ui.purchase.addToCart')}</Text>
        </View>
        <View
          style={{
            height: 52,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
          }}
        >
          <Svg width={24} height={24} viewBox="0 0 24 24" fill="none">
            <Path
              d="M15 9.5L10.5 15L8.5 13M21 12C21 16.9706 16.9706 21 12 21C7.02944 21 3 16.9706 3 12C3 7.02944 7.02944 3 12 3C16.9706 3 21 7.02944 21 12Z"
              stroke="white"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
          <Text className="text-shop-buttonLarge text-white">{t('ui.purchase.added')}</Text>
        </View>
      </Animated.View>
    </View>
  );
}

/** The standard Shop purchase stack. Selling plans must come from commerce
 * data; a decorative subscription selector cannot promise a recurring order. */
export function PurchaseOptions({
  canBuy,
  isPending,
  hasSelection = true,
  added = false,
  horizontal = false,
  purchaseKind = 'one-time',
  unavailableSaveAction,
  onAddToCart,
  onBuyNow,
}: PurchaseOptionsProps) {
  const t = useSharedUiTranslation();
  const shopControl = useShopControlProps();
  const { colors } = useColorScheme();
  const checkoutLabel = t(
    purchaseKind === 'subscription' ? 'ui.purchase.subscribeNow' : 'ui.purchase.buyNow',
  );
  const label = !canBuy
    ? t(hasSelection ? 'ui.purchase.soldOut' : 'ui.purchase.selectOptions')
    : t(added ? 'ui.purchase.added' : 'ui.purchase.addToCart');
  if (!canBuy && hasSelection && unavailableSaveAction) {
    const action = unavailableSaveAction;
    const saveControl = shopControl(
      action.saved ? 'primary-flat' : 'secondary-flat',
      action.pending,
      action.pending,
    );
    return (
      <View testID="product-purchase-actions" className="gap-space-16">
        <Button
          {...saveControl}
          testID="sold-out-save"
          material="flat"
          pressed={action.saved}
          disabled={action.pending}
          loading={action.pending}
          accessibilityLabel={action.accessibilityLabel}
          onPress={action.onPress}
          textStyle={[saveControl.textStyle, { flexShrink: 1, textAlign: 'center' }]}
        >
          {action.label}
        </Button>
        <View className="flex-row gap-space-8">
          <View
            aria-hidden
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
          >
            <ShopDetailIcon name="about" size={16} color={colors.foreground} />
          </View>
          <Text className="flex-1 text-shop-caption text-foreground">
            {t(action.saved ? 'ui.purchase.soldOutSaved' : 'ui.purchase.soldOutSave')}
          </Text>
        </View>
      </View>
    );
  }
  const addControl = shopControl('primary', !canBuy, isPending);
  const checkoutControl = shopControl('secondary', isPending);
  return (
    <View
      className={horizontal ? 'flex-row-reverse gap-space-8' : 'gap-space-8'}
      testID="product-purchase-actions"
    >
      <Button
        {...addControl}
        material="flat"
        accessibilityLabel={label}
        disabled={!canBuy || isPending}
        loading={isPending}
        onPress={onAddToCart}
        style={[
          addControl.style,
          horizontal ? (canBuy ? { width: '50%', flexShrink: 0 } : { flex: 1 }) : undefined,
        ]}
      >
        {canBuy ? <AddToCartLabel added={added} /> : label}
      </Button>
      {canBuy ? (
        <Button
          {...checkoutControl}
          material="flat"
          accessibilityLabel={checkoutLabel}
          disabled={isPending}
          onPress={onBuyNow}
          style={[checkoutControl.style, horizontal ? { flex: 1 } : undefined]}
          textStyle={[checkoutControl.textStyle, { flexShrink: 1, textAlign: 'center' }]}
        >
          {checkoutLabel}
        </Button>
      ) : null}
      <Text accessibilityLiveRegion="polite" className="sr-only">
        {added ? t('ui.purchase.added') : ''}
      </Text>
    </View>
  );
}
