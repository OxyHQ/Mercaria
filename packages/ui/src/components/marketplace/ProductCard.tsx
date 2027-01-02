import { useEffect, useState, type ReactElement, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { Button } from '@oxy.so/bloom/button';
import { CatalogImage } from './CatalogImage';
import { ShopDetailIcon } from './ShopDetailIcon';
import { Text } from '../ui/text';
import { useSharedUiLocale, useSharedUiTranslation } from '../../i18n/ui-translation';
import { PRODUCT_CARD_DISCOUNT_KEY, PRODUCT_CARD_SAVE_KEY } from '../../lib/marketplace-labels';
import { Rating } from '@oxy.so/bloom/rating';
import { PriceDisplay, usePriceText } from '../PriceDisplay';
import type { ProductSummary } from '../../lib/format';
import { formatPercent } from '../../lib/format';
import { useFormatters } from '../../lib/use-formatters';
import { useRatingDisplay } from '../../lib/rating-display';
import { useListingSaveAction, type SaveListing } from './ListingSaveProvider';

/** Light color used for content drawn over the image (badge text, heart). */
const ON_IMAGE_LIGHT = '#FFFFFF';
/** Heart icon size for the favorite button. */
const HEART_SIZE = 18;

/**
 * The consuming app owns routing; the card owns its separate image/text links.
 * `product` is the card's own summary: a catalogue product (`catalogSlug`)
 * opens its product page rather than a listing's.
 */
export type ProductLinkRenderer = (
  id: string,
  child: ReactElement,
  product?: ProductSummary,
) => ReactNode;

export interface ProductCardProps {
  variant?: 'standard' | 'image-only';
  product: ProductSummary;
  /**
   * Initial saved/favorited state. Overrides `product.saved` when provided;
   * otherwise the card seeds from the DTO's `saved` flag.
   */
  saved?: boolean;
  renderLink: ProductLinkRenderer;
  onToggleSave?: SaveListing;
}

/** `formatPercent` reads BASIS POINTS; a whole percent is one hundred of them. */
const BASIS_POINTS_PER_PERCENT = 100;

function isOnSale(product: ProductSummary): boolean {
  return (
    product.compareAtPrice !== undefined && product.compareAtPrice.amount > product.price.amount
  );
}

export function ProductCard({
  product,
  saved,
  renderLink,
  onToggleSave,
  variant = 'standard',
}: ProductCardProps) {
  const priceText = usePriceText()(product.price);
  const t = useSharedUiTranslation();
  const [isSaved, setIsSaved] = useState(saved ?? product.saved ?? false);
  const [saving, setSaving] = useState(false);
  const defaultSaveAction = useListingSaveAction();
  const saveAction = onToggleSave ?? defaultSaveAction;
  useEffect(() => {
    setIsSaved(saved ?? product.saved ?? false);
  }, [saved, product.saved, product.id]);
  const { formatMoney } = useFormatters();
  const ratingDisplay = useRatingDisplay();
  const locale = useSharedUiLocale();
  const onSale = isOnSale(product);
  const discountPercent =
    onSale && product.compareAtPrice
      ? Math.round((1 - product.price.amount / product.compareAtPrice.amount) * 100)
      : 0;

  const handleToggleSave = async () => {
    if (!saveAction || saving) return;
    const next = !isSaved;
    setSaving(true);
    try {
      if ((await saveAction(product.id, next, product)) !== false) setIsSaved(next);
    } finally {
      setSaving(false);
    }
  };

  return (
    // The card itself is NOT a button. Navigation lives in two SEPARATE,
    // sibling interactive zones (the image link and the text link), and the
    // favorite button is a SIBLING of the image link — never nested inside
    // another interactive element (avoids invalid `<button>`-in-`<button>` on
    // web). `group` is kept here so the image still scales on hover.
    <View className="group flex flex-col gap-2">
      {/* Image block */}
      <View
        className="relative aspect-square overflow-hidden rounded-[20px] bg-white"
        style={{ boxShadow: '0px 2px 8px rgba(0,0,0,0.06)' }}
      >
        {/* Image navigation link — fills the block, sits beneath the favorite. */}
        {renderLink(
          product.id,
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={product.title}
            className="absolute inset-0"
          >
            <CatalogImage
              fileId={product.imageFileId}
              legacyUrl={product.imageUrl}
              accessibilityLabel={product.title}
              contentFit="cover"
              className="h-full w-full web:transition-transform web:duration-300 web:group-hover:scale-105 web:motion-reduce:transition-none web:motion-reduce:transform-none"
            />
          </Pressable>,
          product,
        )}

        {/* Subtle dark wash over the image (Shop bg-bg-overlay-inverse-04). */}
        {variant !== 'image-only' ? (
          <View pointerEvents="none" className="absolute inset-0 rounded-[20px] bg-black/[0.04]" />
        ) : null}

        {/* Hairline inner border */}
        <View
          pointerEvents="none"
          className="absolute inset-0 rounded-[20px] border-[0.5px] border-black/10"
        />

        {/* Sale badge */}
        {variant === 'image-only' ? (
          <View
            pointerEvents="none"
            className="absolute start-3 top-3 rounded-full bg-black/30 px-1.5 py-0.5"
          >
            <Text className="text-shop-badgeBold text-white">{priceText.primary}</Text>
          </View>
        ) : onSale ? (
          <View
            pointerEvents="none"
            className="absolute start-3 top-3 rounded-full bg-black/75 px-1.5 py-0.5"
          >
            <Text className="text-[10px] font-bold" style={{ color: ON_IMAGE_LIGHT }}>
              {t(PRODUCT_CARD_DISCOUNT_KEY, {
                percent: formatPercent(discountPercent * BASIS_POINTS_PER_PERCENT, locale, 0),
              })}
            </Text>
          </View>
        ) : null}

        {/* Favorite button — SIBLING of the image link (rendered last so it
            stacks on top and receives presses). Not nested in any link. */}
        {saveAction ? (
          <View className="absolute bottom-3 end-3">
            <Button
              iconOnly
              appearance="plain"
              tone="neutral"
              pressed={isSaved}
              accessibilityLabel={t(PRODUCT_CARD_SAVE_KEY)}
              disabled={saving}
              onPress={handleToggleSave}
              style={{
                width: variant === 'image-only' ? 32 : 36,
                height: variant === 'image-only' ? 32 : 36,
                minHeight: variant === 'image-only' ? 32 : 36,
                borderRadius: 18,
                padding: 0,
                backgroundColor: 'rgba(0,0,0,0.4)',
              }}
              icon={() => (
                <ShopDetailIcon
                  name="heart"
                  size={variant === 'image-only' ? 16 : HEART_SIZE}
                  color={ON_IMAGE_LIGHT}
                  filled={isSaved}
                />
              )}
            />
          </View>
        ) : null}
      </View>

      {/* Text block — its own separate navigation link. */}
      {variant !== 'image-only'
        ? renderLink(
            product.id,
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={product.title}
              className="flex flex-col ps-1"
            >
              <Text numberOfLines={1} className="text-xs text-muted-foreground">
                {product.brand}
              </Text>
              <Text numberOfLines={1} className="text-xs font-bold text-foreground">
                {product.title}
              </Text>

              {/* Review row */}
              <Rating
                {...ratingDisplay({
                  rating: product.rating,
                  reviews: product.reviewCount,
                })}
                size="sm"
              />

              {/* Price row. The primary FAIR figure (plus the optional dual-currency
            secondary, driven by FxContext) renders via PriceDisplay; the
            compare-at strikethrough stays a plain formatted figure. */}
              <View className="mt-0.5 flex-row items-center gap-1">
                <PriceDisplay price={product.price} primaryClassName="text-xs font-bold" />
                {onSale && product.compareAtPrice ? (
                  <Text className="text-xs font-normal text-muted-foreground line-through">
                    {formatMoney(product.compareAtPrice)}
                  </Text>
                ) : null}
              </View>
              {product.soldOut === true ? (
                <Text className="text-xs font-semibold text-muted-foreground">
                  {t('ui.purchase.soldOut')}
                </Text>
              ) : null}
            </Pressable>,
            product,
          )
        : null}
    </View>
  );
}
