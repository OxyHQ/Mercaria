import { useCallback } from 'react';
import { Platform, type TextStyle, type ViewStyle } from 'react-native';
import { useColorScheme } from './useColorScheme';

type ShopControlAppearance =
  'primary' | 'secondary' | 'primary-flat' | 'secondary-flat' | 'outline' | 'tertiary';

/** The props of a Bloom `Button` that paint it with Shop's marketplace recipe. */
export interface ShopControlProps {
  style: ViewStyle;
  textStyle: TextStyle;
  fill: string;
  color: string;
  /** The label keeps the recipe's ink under a pointer and a press. */
  hoverColor: string;
  activeColor: string;
  hoverFill?: string;
  /** Bloom dims a disabled control; the recipe paints its own disabled state. */
  disabledOpacity: 1;
}

type Recipe = {
  style?: ViewStyle;
  fill?: string;
  color?: string;
  hoverFill?: string;
};

/** CSS properties React Native's `ViewStyle` does not name; react-native-web passes them through. */
export const WEB_NORMAL_WRAP = { whiteSpace: 'normal' } as ViewStyle;
const WEB_OUTLINE_BLUR = { backdropFilter: 'blur(10px)' } as ViewStyle;

const PRIMARY_SHADOW =
  '-0.5px -0.5px 1px #ffffff52 inset, 1px 1px 0.5px #ffffff52 inset, 0px 4px 24px #5433eb3d';
const SECONDARY_SHADOW =
  '-0.5px -0.5px 1px #ffffff52 inset, 1px 1px 0.5px #ffffff52 inset, 0px 4px 24px #0000003d';

// Shop's public styleConstants-DxOS3Sd3.css, measured 2026-10-09. Geometry and
// paint are separate from the button typography. Bloom owns interaction
// semantics; these props only paint marketplace CTAs. Each recipe overrides the
// one before it, in the order Shop's stylesheet declared them.
const BASE: Recipe = {
  style: {
    height: 52,
    minHeight: 52,
    minWidth: 0,
    borderRadius: 9999,
    borderWidth: 0.5,
    borderStyle: 'solid',
    padding: 0,
    overflow: 'hidden',
  },
};
const TERTIARY: [Recipe, Recipe] = [
  {
    style: {
      height: 'auto',
      minHeight: 32,
      minWidth: 72,
      padding: 8,
      borderWidth: 0,
      boxShadow: 'none',
    },
    fill: '#f2f4f5',
    color: '#000000',
    hoverFill: '#e1e4e5',
  },
  { fill: '#2a2a2a', color: '#ffffff', hoverFill: '#404040' },
];
const COMPACT: Recipe = { style: { height: 44, minHeight: 44 } };
const PRIMARY: [Recipe, Recipe] = [
  {
    style: { borderColor: '#5433eb', boxShadow: PRIMARY_SHADOW },
    fill: '#5433eb',
    color: '#ffffff',
    hoverFill: '#4524db',
  },
  { style: { borderColor: '#9c83f8' } },
];
const SECONDARY: [Recipe, Recipe] = [
  {
    style: {
      height: 'auto',
      padding: 16,
      borderColor: '#000000',
      boxShadow: SECONDARY_SHADOW,
      ...WEB_NORMAL_WRAP,
    },
    fill: '#121212',
    color: '#ffffff',
    hoverFill: '#2a2a2a',
  },
  { style: { borderColor: '#ffffff' }, fill: '#ffffff', color: '#000000', hoverFill: '#c9cbcc' },
];
/** Shop Button size=l without the purchase buttons' "juicy" treatment. */
const FLAT: Recipe = {
  style: {
    height: 'auto',
    minHeight: 44,
    padding: 12,
    borderWidth: 0,
    boxShadow: 'none',
    ...WEB_NORMAL_WRAP,
  },
};
const OUTLINE: [Recipe, Recipe] = [
  {
    style: {
      borderColor: '#183b4e0f',
      boxShadow: '0px 2px 8px #0000000f',
      ...WEB_OUTLINE_BLUR,
    },
    fill: '#ffffff',
    color: '#000000',
    hoverFill: '#f2f4f5',
  },
  { style: { borderColor: '#ffffff1a' }, fill: '#121212', color: '#ffffff', hoverFill: '#2a2a2a' },
];
const DISABLED: [Recipe, Recipe] = [
  { style: { borderWidth: 0, boxShadow: 'none' }, fill: '#eef0f1', color: '#00000066' },
  { fill: '#404040', color: '#ffffff66' },
];

/**
 * `text-shop-buttonMedium` and `text-shop-buttonLarge` (`theme/shop-typography.css`).
 * Bloom's web fork puts a `textStyle` straight into the DOM, where a numeric
 * `lineHeight` is CSS's unitless multiplier (20 draws twenty times the size),
 * so the web takes the ratio and native the points.
 */
const WEB = Platform.OS === 'web';
const TEXT_MEDIUM: TextStyle = {
  fontSize: 14,
  lineHeight: WEB ? 16 / 14 : 16,
  fontWeight: '600',
  letterSpacing: -0.2,
};
const TEXT_LARGE: TextStyle = {
  fontSize: 16,
  lineHeight: WEB ? 20 / 16 : 20,
  fontWeight: '600',
  letterSpacing: -0.5,
};

function merge(recipes: readonly (Recipe | false | undefined)[]) {
  const merged: Recipe = { style: {} };
  for (const recipe of recipes) {
    if (!recipe) continue;
    merged.style = { ...merged.style, ...recipe.style };
    if (recipe.fill !== undefined) merged.fill = recipe.fill;
    if (recipe.color !== undefined) merged.color = recipe.color;
    if (recipe.hoverFill !== undefined) merged.hoverFill = recipe.hoverFill;
  }
  return merged;
}

/**
 * A function from a Shop control's appearance (and its disabled and loading
 * state) to the Bloom `Button` props that paint it with Shop's marketplace
 * recipe: `style` for the geometry, `fill`, `color` and `hoverFill` for the
 * paint (Bloom draws its hover and press states from them; its press scale
 * stays Bloom's). Spread them, and add layout in `style` with
 * `[shop.style, { flex: 1 }]`. A disabled or loading control gets no hover fill.
 */
export function useShopControlProps() {
  const { isDarkColorScheme: dark } = useColorScheme();
  return useCallback(
    (appearance: ShopControlAppearance, disabled = false, loading = false): ShopControlProps => {
      const kind = appearance.replace('-flat', '') as
        | 'primary'
        | 'secondary'
        | 'outline'
        | 'tertiary';
      const pick = (pair: readonly [Recipe, Recipe]) => [pair[0], dark && pair[1]] as const;
      const merged = merge([
        BASE,
        ...(kind === 'tertiary' ? pick(TERTIARY) : []),
        kind === 'outline' && COMPACT,
        ...(kind === 'primary' ? pick(PRIMARY) : []),
        ...(kind === 'secondary' ? pick(SECONDARY) : []),
        appearance.endsWith('-flat') && FLAT,
        ...(kind === 'outline' ? pick(OUTLINE) : []),
        ...(disabled ? pick(DISABLED) : []),
      ]);
      const color = merged.color ?? '#000000';
      return {
        style: merged.style ?? {},
        textStyle: kind === 'tertiary' ? TEXT_MEDIUM : TEXT_LARGE,
        fill: merged.fill ?? 'transparent',
        color,
        hoverColor: color,
        activeColor: color,
        hoverFill: disabled || loading ? merged.fill : merged.hoverFill,
        disabledOpacity: 1,
      };
    },
    [dark],
  );
}
