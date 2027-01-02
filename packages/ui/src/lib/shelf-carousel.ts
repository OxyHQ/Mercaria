import { useMemo } from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import type { CarouselProps } from '@oxy.so/bloom/carousel';
import { useSharedUiTranslation } from '../i18n/ui-translation';
import { useColorScheme } from './useColorScheme';
import { CAROUSEL_GO_TO_KEY, CAROUSEL_NEXT_KEY, CAROUSEL_PREVIOUS_KEY } from './marketplace-labels';

/** Shop's custom `sm` is 480px (Carousel CSS), rather than Tailwind's 640px. */
const WIDE_GAP_BREAKPOINT = 480;
/** Inter-card gap on phones and on native. */
const NARROW_GAP = 8;
/** Inter-card gap on web from `sm` up. */
const WIDE_GAP = 16;
/** The page gutter the shelves have always sat inside. */
const SHELF_GUTTER = 16;
/**
 * The gutter when the arrows are drawn. The overlay arrows rest 8px inside the
 * track (Bloom's default `arrowsInset`) and are 40px wide, so they occupy 8–48px.
 * A gutter narrower than that puts an arrow on top of the first card's label;
 * 48px ends exactly where the content starts.
 */
const ARROW_GUTTER = 48;

type ArrowButtonProps = NonNullable<CarouselProps['arrowButtonProps']>;

/** The arrow's size, padding and shadow, which differ by where the carousel sits. */
const ARROW_GEOMETRY = {
  /** A card shelf: 40px with Shop's medium shadow. */
  shelf: { size: 40, padding: 10, shadow: '0px 4px 24px #0000001f' },
  /** Shop's review-preview controls use 12px padding and a smaller shadow. */
  review: { size: 44, padding: 12, shadow: '0px 2px 8px #0000000f' },
  /** The product gallery's 44px control with the medium shadow. */
  gallery: { size: 44, padding: 12, shadow: '0px 4px 24px #0000001f' },
  /** The gallery's footer arrows on tablets: the small shadow. */
  tablet: { size: 44, padding: 12, shadow: '0px 2px 8px #0000000f' },
} as const;

export type ShopCarouselArrowKind = keyof typeof ARROW_GEOMETRY;

/**
 * Marketplace recipe from Shop's global CSS, as Bloom's own props: the carousel
 * draws its arrows with `arrowButtonProps`, which carries `style` and `colors`
 * only. Bloom's card colour is a raised surface in dark mode; these outlined
 * controls use the plain page fill.
 */
export function useShopCarouselArrowButtonProps(kind: ShopCarouselArrowKind): ArrowButtonProps {
  const { isDarkColorScheme, colors } = useColorScheme();
  return useMemo(() => {
    const { size, padding, shadow } = ARROW_GEOMETRY[kind];
    return {
      material: 'flat',
      appearance: 'outline',
      tone: 'neutral',
      iconSize: 20,
      colors: {
        background: isDarkColorScheme ? '#121212' : '#ffffff',
        foreground: colors.foreground,
      },
      style: {
        width: size,
        height: size,
        minWidth: 0,
        minHeight: 0,
        padding,
        borderRadius: 9999,
        borderWidth: 0.5,
        borderColor: colors.border,
        boxShadow: shadow,
      },
    };
  }, [kind, isDarkColorScheme, colors.foreground, colors.border]);
}

/** What every card shelf hands Bloom's `Carousel` beyond its own label. */
export type ShelfCarouselProps = Required<
  Pick<
    CarouselProps,
    | 'gap'
    | 'showArrows'
    | 'showDots'
    | 'inset'
    | 'previousLabel'
    | 'nextLabel'
    | 'dotLabel'
    | 'arrowsPlacement'
    | 'arrowButtonProps'
    | 'hideUnavailableArrows'
  >
>;

/**
 * The props every horizontal card shelf passes to `@oxy.so/bloom/carousel`.
 *
 * One place for three decisions, so the product, merchant and cart shelves
 * cannot drift apart:
 *
 * - **The copy is ours.** Bloom's arrow and dot names default to English, so
 *   they come from `@mercaria/ui`'s own bundles, in the viewer's language.
 * - **Overlay arrows from `sm` on web.** Phones and native use swipe. The
 *   40px flat outlined controls match Shop's Carousel, without a separate
 *   control row between the section heading and its cards. Bloom owns hiding
 *   unavailable arrows and moving focus when a focused arrow reaches an edge.
 * - **The gap is 8px, 16px from `sm` on web.** The step is web-only because the
 *   reference it was measured from is a web capture.
 *
 * The accessible name of the carousel itself is NOT here: it says which shelf
 * this is, and only the shelf knows that.
 */
export function useShelfCarouselProps(): ShelfCarouselProps {
  const t = useSharedUiTranslation();
  const { width } = useWindowDimensions();
  const isWeb = Platform.OS === 'web';
  const arrowButtonProps = useShopCarouselArrowButtonProps('shelf');
  const showArrows = isWeb && width >= WIDE_GAP_BREAKPOINT;
  const gap = showArrows ? WIDE_GAP : NARROW_GAP;
  return useMemo(
    () => ({
      gap,
      showArrows,
      showDots: false,
      arrowsPlacement: 'overlay',
      hideUnavailableArrows: true,
      arrowButtonProps,
      // The arrows live in the gutter, so wherever they are drawn it is wide
      // enough to hold them (it was 16px below 1024px, under the arrows).
      inset: showArrows ? ARROW_GUTTER : SHELF_GUTTER,
      previousLabel: t(CAROUSEL_PREVIOUS_KEY),
      nextLabel: t(CAROUSEL_NEXT_KEY),
      dotLabel: (slide: number) => t(CAROUSEL_GO_TO_KEY, { position: slide }),
    }),
    [arrowButtonProps, gap, showArrows, t],
  );
}

/**
 * `items` without its repeated keys, keeping the first of each.
 *
 * Defensive on purpose: a partial/in-transition feed payload can hand a shelf
 * `undefined`, and a backend can return the same listing twice across
 * overlapping sections — which would otherwise crash on `.map` or on React's
 * duplicate-key check.
 */
export function uniqueByKey<T>(items: readonly T[] | undefined, keyOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  return (items ?? []).filter((item) => {
    const key = keyOf(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
