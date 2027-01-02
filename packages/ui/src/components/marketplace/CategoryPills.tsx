import { useState } from 'react';
import { Platform, View, Pressable, ScrollView, useWindowDimensions } from 'react-native';
import { Image } from '../ui/image';
import { Text } from '../ui/text';
import type { CategoryPill } from '@mercaria/shared-types';
import { ShopNavigationIcon } from './ShopNavigationIcon';
import { useColorScheme } from '../../lib/useColorScheme';
import { useImageResolver } from '@oxy.so/bloom/image-resolver';
import { resolveCatalogImage } from '../../lib/stored-image-url';

/** Horizontal gap (px) between adjacent chips. */
const CHIP_GAP = 8;
/** Horizontal padding (px) of the scroll content. */
const CONTENT_PADDING = 16;
/**
 * From this window width (px) on the web the chips wrap onto as many centred
 * rows as they need instead of scrolling. A scrolling row that is wider than its
 * column always ends in a half-drawn chip, which reads as a clipped one; a
 * phone's swipe makes that the obvious cue, a wide window's pointer does not.
 */
const WRAP_FROM = 768;

export interface CategoryPillsProps {
  pills: CategoryPill[];
  /** Opens the published category by its slug, or id when no slug is available. */
  onPressPill?: (id: string, slug: string) => void;
}

/**
 * A row of category "chip" pills (a small round image + the category name, in a
 * rounded-full bordered chip), shown at the very top of the home feed. On a
 * phone it is one horizontally scrollable row; chips size to their content, so a
 * plain horizontal `ScrollView` is used rather than Bloom's snapping `Carousel`.
 * From {@link WRAP_FROM} on the web the chips wrap and centre, so none is ever
 * cut off at the column's edge. Fully theme/token based. Returns `null` when there
 * are no pills or they are unavailable, so the row leaves no gap behind — safe to
 * render always.
 */
export function CategoryPills({ pills, onPressPill }: CategoryPillsProps) {
  const { width } = useWindowDimensions();
  if (!pills || pills.length === 0) return null;

  if (Platform.OS === 'web' && width >= WRAP_FROM) {
    return (
      <View
        className="mb-6 flex-row flex-wrap justify-center"
        style={{ paddingHorizontal: CONTENT_PADDING, gap: CHIP_GAP }}
        testID="category-pills"
      >
        {pills.map((pill) => (
          <CategoryPillChip key={pill.id} pill={pill} onPressPill={onPressPill} />
        ))}
      </View>
    );
  }

  return (
    <View className="mb-6" testID="category-pills">
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{
          paddingHorizontal: CONTENT_PADDING,
          gap: CHIP_GAP,
          flexGrow: 1,
          justifyContent: 'center',
        }}
      >
        {pills.map((pill) => (
          <CategoryPillChip key={pill.id} pill={pill} onPressPill={onPressPill} />
        ))}
      </ScrollView>
    </View>
  );
}

interface CategoryPillChipProps {
  pill: CategoryPill;
  onPressPill?: (id: string, slug: string) => void;
}

/**
 * One chip: a horizontal rounded-full pill (image left, label right) — a tag
 * with a small round avatar. The whole chip is one link; no nested interactives.
 */
function CategoryPillChip({ pill, onPressPill }: CategoryPillChipProps) {
  const { colors } = useColorScheme();
  const [failedUri, setFailedUri] = useState<string>();
  const imageUrl = resolveCatalogImage(
    pill.imageFileId,
    pill.imageUrl,
    useImageResolver(),
    'thumb',
  );
  const showImage = Boolean(imageUrl && imageUrl !== failedUri);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={pill.name}
      onPress={() => onPressPill?.(pill.id, pill.slug)}
      className="h-11 flex-row items-center gap-2 rounded-full border border-border bg-card py-2 ps-1.5 pe-3 web:transition-colors web:duration-150 web:hover:bg-muted active:bg-muted web:motion-reduce:transition-none"
    >
      {/* Round 32px category image with a 1px border ring. */}
      <View className="relative h-8 w-8 items-center justify-center overflow-hidden rounded-full bg-muted">
        {showImage && imageUrl ? (
          <Image
            testID="category-pill-image"
            source={{ uri: imageUrl }}
            contentFit="cover"
            className="h-8 w-8 rounded-full"
            onError={() => setFailedUri(imageUrl)}
          />
        ) : (
          <View testID="category-pill-image-fallback">
            <ShopNavigationIcon name="explore" size={18} fill={colors.foreground} />
          </View>
        )}
        <View pointerEvents="none" className="absolute inset-0 rounded-full border border-border" />
      </View>
      <Text numberOfLines={1} className="text-sm font-medium text-foreground">
        {pill.name}
      </Text>
    </Pressable>
  );
}
