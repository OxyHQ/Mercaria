import { Pressable, View } from 'react-native';
import { Image } from '../ui/image';
import { ALL_CURRENCY_CODES } from '@mercaria/shared-types';
import type {
  CatalogProductCard,
  CatalogPriceConditionScope,
  CurrencyCode,
} from '@mercaria/shared-types';
import { Text } from '../ui/text';
import { useSharedUiTranslation } from '../../i18n/ui-translation';
import {
  CANONICAL_CARD_FROM_PRICE_KEY,
  CANONICAL_CARD_NO_OFFERS_KEY,
  CANONICAL_CARD_OFFER_LINE_KEY,
  CANONICAL_CARD_PRICES_UNAVAILABLE_KEY,
  CANONICAL_CARD_PRICE_IN_CURRENCY_KEY,
} from '../../lib/marketplace-labels';
import { Rating } from '@oxy.so/bloom/rating';
import { useFormatters } from '../../lib/use-formatters';
import { useRatingDisplay } from '../../lib/rating-display';
import { cn } from '../../lib/cn';
import { NoPhotoPlaceholder } from './NoPhotoPlaceholder';

/**
 * One canonical PRODUCT in a grid (#72 product-browse rules 1–4).
 *
 * A different component from `ProductCard`, which renders a LISTING — one
 * seller's copy of one thing, with its own price and its own save state. This
 * one renders a product the marketplace as a whole sells, so it carries a
 * representative price and an offer COUNT instead of a price and a heart, and
 * it has no save affordance at all: saving a canonical product is #80's and
 * goes through a different endpoint with a different meaning.
 *
 * ## The three things this card refuses to render
 *
 * 1. **A price with no condition context.** `conditionScope` is printed beside
 *    every figure. "From 320 €" over a headline about the new model, when the
 *    320 is a scratched used unit, is the most misleading thing a catalogue
 *    grid does.
 * 2. **A zero rating.** `rating` is ABSENT rather than zero when nothing has
 *    been rated, and an absent rating draws no stars — an empty star row reads
 *    as a bad product rather than as an unrated one.
 * 3. **A price that is not there.** A product with no current offer shows its
 *    identity and says so; it does not show "0 €" and does not disappear (#72
 *    product-browse rule 4).
 */

/** What each condition coverage SAYS above a price. */
const CONDITION_SCOPE_TEXT: Readonly<Record<CatalogPriceConditionScope, string>> = Object.freeze({
  new: 'New',
  used: 'Pre-owned',
  mixed: 'New & pre-owned',
  unknown: 'Condition not stated',
});

export interface CanonicalProductCardProps {
  product: CatalogProductCard;
  /**
   * Resolve an Oxy media file id to a URL. The card holds a bare `fileId`
   * because that is what the API serves; the app supplies the resolver, which
   * is the ecosystem's one media chokepoint.
   */
  resolveImage?: (fileId: string) => string | undefined;
  /**
   * Whether the PAGE computed offers at all. `false` (the `withdrawn` state)
   * makes the card say prices are unavailable instead of "no offers" — those
   * are different facts and a shopper must not read an incident as an empty
   * catalogue.
   */
  offersIncluded?: boolean;
  onPress?: (canonicalProductId: string) => void;
  className?: string;
}

/**
 * A product's lowest price and offer count — or the honest absence of both.
 *
 * Lifted out of {@link CanonicalProductCard} so every surface that lists
 * canonical products says the same thing in the same words: the catalogue grid,
 * the conversation's results and `/search`. A second rendering of "From X ·
 * Offers: N" is how two screens come to disagree about a price, and this one
 * carries the rules that matter (condition beside every figure, a code and no
 * number for a currency Mercaria cannot express, "no current offers" instead of
 * a zero).
 */
export function CanonicalOfferSummary({
  offers,
  offersIncluded = true,
}: {
  offers: CatalogProductCard['offers'];
  offersIncluded?: boolean;
}) {
  const { formatMoney } = useFormatters();
  const t = useSharedUiTranslation();
  const lowestPrice = offers?.summary.lowestPrice;
  // Narrowed by MEMBERSHIP rather than an `as CurrencyCode` cast: `find` hands
  // back a real `CurrencyCode | undefined`, so the presentable branch reaches
  // `formatMoney` with a currency the precision and symbol tables both know.
  const presentable: CurrencyCode | undefined = ALL_CURRENCY_CODES.find(
    (code) => code === lowestPrice?.currency,
  );

  if (!offersIncluded) {
    return (
      <Text className="text-xs text-muted-foreground">
        {t(CANONICAL_CARD_PRICES_UNAVAILABLE_KEY)}
      </Text>
    );
  }
  if (offers === undefined || lowestPrice === undefined) {
    return <Text className="text-xs text-muted-foreground">{t(CANONICAL_CARD_NO_OFFERS_KEY)}</Text>;
  }
  return (
    <View className="flex flex-col">
      {/*
        An offer's currency is the SOURCE's own code, shape-checked and
        deliberately not enumerated (#57) — a Romanian retailer's RON price
        is a real offer even where Mercaria cannot present in RON.

        A code outside the presentment set therefore gets the CODE AND NO
        NUMBER (#441). It used to render `lowestPrice.amount` raw, which is
        integer MINOR units: `From 32000 RON` for a price of 320.00. That
        is a worse failure than the missing symbol it was avoiding, because
        a wrong number reads as a real one. Membership here is the same
        question as a known `CURRENCY_PRECISION` entry, so this is the
        branch where `formatSourceMoney` returns `null` — with no precision
        there is no divisor, and every digit printed would be a guess.

        `formatMoney` and not `PriceDisplay` on the other branch: "From X"
        is the lowest price a SELLER published, and the offer count beside
        it is counted in that same currency. `PriceDisplay` would convert
        to the viewer's display currency, which needs an `FxProvider` this
        grid does not require and would restate the offer's own figure as
        an approximation.
      */}
      {presentable === undefined ? (
        <Text className="text-sm font-semibold">
          {t(CANONICAL_CARD_PRICE_IN_CURRENCY_KEY, { currency: lowestPrice.currency })}
        </Text>
      ) : (
        <Text className="text-sm font-semibold">
          {t(CANONICAL_CARD_FROM_PRICE_KEY, {
            price: formatMoney({ amount: lowestPrice.amount, currency: presentable }),
          })}
        </Text>
      )}
      <Text className="text-xs text-muted-foreground">
        {t(CANONICAL_CARD_OFFER_LINE_KEY, {
          conditions: CONDITION_SCOPE_TEXT[offers.conditionScope],
          offers: offers.summary.currentOfferCount,
        })}
      </Text>
    </View>
  );
}

export function CanonicalProductCard({
  product,
  resolveImage,
  offersIncluded = true,
  onPress,
  className,
}: CanonicalProductCardProps) {
  const ratingDisplay = useRatingDisplay();
  const asset = product.image;
  const imageUrl =
    asset?.state === 'displayable' && resolveImage ? resolveImage(asset.fileId) : undefined;
  return (
    <View className={cn('group flex flex-col gap-2', className)}>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={product.name}
        onPress={() => onPress?.(product.canonicalProductId)}
        className="relative aspect-square overflow-hidden rounded-[20px] bg-card web:shadow-sm"
      >
        {imageUrl ? (
          <Image
            source={{ uri: imageUrl }}
            contentFit="cover"
            className="h-full w-full web:transition-transform web:duration-150 web:group-hover:scale-[1.03] web:motion-reduce:transition-none web:motion-reduce:transform-none"
          />
        ) : (
          // A withheld asset and an absent one both land here. The card does
          // NOT explain which: a shopper has no action to take either way, and
          // the rights state belongs in the operator surface, not on a tile.
          <NoPhotoPlaceholder />
        )}
      </Pressable>

      <Pressable
        accessibilityRole="link"
        onPress={() => onPress?.(product.canonicalProductId)}
        className="flex flex-col gap-1"
      >
        <Text numberOfLines={2} className="text-sm font-medium">
          {product.name}
        </Text>

        {product.modelYear === undefined ? null : (
          <Text className="text-xs text-muted-foreground">{product.modelYear}</Text>
        )}

        {product.rating === undefined ? null : (
          <Rating
            {...ratingDisplay({ rating: product.rating.value, reviews: product.rating.count })}
            size="sm"
          />
        )}

        <CanonicalOfferSummary offers={product.offers} offersIncluded={offersIncluded} />
      </Pressable>
    </View>
  );
}
