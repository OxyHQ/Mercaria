import { useCallback } from 'react';
import { View } from 'react-native';
import { CURRENCY_PRECISION, type CurrencyCode, type Money } from '@mercaria/shared-types';
import { Text } from './ui/text';
import { cn } from '../lib/cn';
import { useFormatters } from '../lib/use-formatters';
import { useFx } from './FxContext';

/** Radix used to convert between a currency's major value and its minor units. */
const DECIMAL_RADIX = 10;
/**
 * Prefix marking the secondary figure as an approximate conversion. The space
 * is a NO-BREAK space (U+00A0): a plain one is a line-break opportunity, and a
 * narrow card wrapped right after the `≈`, leaving the sign alone at the end of
 * one line and the number on the next.
 */
const APPROX_PREFIX = '≈\u00A0';
/**
 * The pivot this DISPLAY conversion uses, matching how the `/rates` endpoint
 * quotes by default (per 1 FAIR). It is a property of the rate map this
 * component is handed, not a claim about how anything is stored or settled.
 */
const FAIR: CurrencyCode = 'FAIR';

/**
 * FAIR-pivot rate for `currency`: the number of units of `currency` per 1 FAIR.
 * FAIR is itself the pivot, so its rate is exactly 1; every other code is looked
 * up in the display-side `rates` map. Returns `undefined` when no rate is known.
 */
function fairPivotRate(currency: CurrencyCode, rates: Record<string, number>): number | undefined {
  return currency === FAIR ? 1 : rates[currency];
}

/**
 * Convert a stored `Money` (any native currency) into `target` via the FAIR
 * pivot — `targetMajor = nativeMajor / rate[native] * rate[target]` — then
 * re-quantize to the target currency's integer minor units. Returns the input
 * unchanged when it is already in `target` (no float round-trip), and `null`
 * when a needed rate is missing so the caller can fall back to the native amount
 * rather than fabricate a figure. Presentation-only; never mutates stored money.
 */
function convertMoney(
  price: Money,
  target: CurrencyCode,
  rates: Record<string, number>,
): Money | null {
  if (price.currency === target) {
    return price;
  }
  const nativeRate = fairPivotRate(price.currency, rates);
  const targetRate = fairPivotRate(target, rates);
  if (nativeRate === undefined || targetRate === undefined || nativeRate === 0) {
    return null;
  }
  const nativeMajor = price.amount / DECIMAL_RADIX ** CURRENCY_PRECISION[price.currency];
  const targetMajor = (nativeMajor / nativeRate) * targetRate;
  const targetMinor = Math.round(targetMajor * DECIMAL_RADIX ** CURRENCY_PRECISION[target]);
  return { amount: targetMinor, currency: target };
}

/**
 * The two figures `PriceDisplay` draws, as STRINGS — for a Bloom component that
 * takes pre-formatted amounts (`PriceLine.amount` / `secondaryAmount`,
 * `CartLine.price` / `secondaryPrice`, `CheckoutConfirm.amount` /
 * `secondaryAmount`). `secondary` already carries the `≈` prefix and its no-break space, and is
 * `null` whenever `PriceDisplay` would draw no second figure.
 */
export interface PriceText {
  primary: string;
  secondary: string | null;
}

/**
 * The formatter behind `PriceDisplay`, for callers that need its figures as
 * text. Returns a function (not a single price's text) so a list can format
 * each row without calling a hook in a loop. Same conversion, same fallback to
 * the native amount, same `formatMoney` — this is the ONE place the display
 * figures are produced, and `PriceDisplay` draws what it returns.
 */
export function usePriceText(): (price: Money) => PriceText {
  const { primaryCurrency, secondaryCurrency, dualDisplayEnabled, rates } = useFx();
  const { formatMoney } = useFormatters();
  return useCallback(
    (price: Money): PriceText => {
      // Primary: convert to the shopper's display currency; if a needed rate is
      // missing, gracefully render the native amount rather than crash or fabricate.
      const primaryMoney = convertMoney(price, primaryCurrency, rates) ?? price;

      // Secondary: only when enabled, a distinct secondary is chosen (no point
      // showing the same currency twice), and it can actually be converted.
      const secondaryMoney =
        dualDisplayEnabled &&
        secondaryCurrency !== null &&
        secondaryCurrency !== primaryMoney.currency
          ? convertMoney(price, secondaryCurrency, rates)
          : null;

      return {
        primary: formatMoney(primaryMoney),
        secondary:
          secondaryMoney !== null ? `${APPROX_PREFIX}${formatMoney(secondaryMoney)}` : null,
      };
    },
    [primaryCurrency, secondaryCurrency, dualDisplayEnabled, rates, formatMoney],
  );
}

export interface PriceDisplayProps {
  /**
   * The stored price in its NATIVE currency (FAIR, or a store's own fiat). It is
   * converted to the shopper's chosen display currency for the primary figure.
   */
  price: Money;
  /** Optional classes for the wrapping row. */
  className?: string;
  /** Optional classes for the primary (display-currency) figure. */
  primaryClassName?: string;
  /** Optional classes for the secondary (converted fiat) figure. */
  secondaryClassName?: string;
}

/**
 * Dual-currency price label. Renders the stored `price` converted into the
 * shopper's chosen PRIMARY display currency (FAIR by default) as the main
 * figure, and — when dual display is enabled and a distinct secondary currency
 * is chosen — an approximate converted secondary figure (`≈ <symbol>Y.YY`).
 * Conversion pivots through FAIR using the context rates; a missing rate falls
 * back gracefully to the native amount. Purely presentational: it reads the
 * display-side FX state from context and never fetches.
 */
export function PriceDisplay({
  price,
  className,
  primaryClassName,
  secondaryClassName,
}: PriceDisplayProps) {
  const { primary, secondary } = usePriceText()(price);

  return (
    // Each figure is one unbreakable unit; the row wraps BETWEEN them, so a
    // narrow container puts the converted figure under the price rather than
    // splitting either one.
    <View className={cn('flex-row flex-wrap items-baseline gap-x-1', className)}>
      <Text
        className={cn('whitespace-nowrap text-sm font-semibold text-foreground', primaryClassName)}
      >
        {primary}
      </Text>
      {secondary !== null ? (
        <Text className={cn('whitespace-nowrap text-xs text-muted-foreground', secondaryClassName)}>
          {secondary}
        </Text>
      ) : null}
    </View>
  );
}
