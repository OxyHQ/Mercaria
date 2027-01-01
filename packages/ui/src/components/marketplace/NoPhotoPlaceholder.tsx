import { View } from 'react-native';
import { ImageOff } from 'lucide-react-native';
import { useColorScheme } from '../../lib/useColorScheme';
import { useSharedUiTranslation } from '../../i18n/ui-translation';
import { cn } from '../../lib/cn';
import {
  MARKETPLACE_NO_PHOTO_DETAIL_KEY,
  MARKETPLACE_NO_PHOTO_LABEL_KEY,
} from '../../lib/marketplace-labels';
import { Text } from '../ui/text';

/**
 * The state a product shows when Mercaria holds no AUTHORIZED photograph of it.
 *
 * A store Clarity crawls has not joined Mercaria and has not handed it a feed,
 * so its photographs are not Mercaria's to keep or to show (the legal ruling on
 * scraped storefronts). Such a product is still a real, priced, linkable
 * product — it simply has no photo yet — and this is how every surface says so:
 * one quiet tile with an icon and one sentence, the same everywhere.
 *
 * ## Why this is not "No image"
 *
 * The old tile said "No image", which reads as a broken asset and invites a
 * shopper to report it. This one says the photo is not available YET and, where
 * there is room (`detail`), why: the store has not shared photos with Mercaria.
 * It resolves when the store joins or provides an authorized feed, and nothing
 * in this component changes when it does — the surface just stops rendering it.
 *
 * ## One component, because five surfaces drew it five ways
 *
 * `CatalogImage`, `CanonicalProductCard`, the gallery, both bundle shelves and the
 * merchant card each rendered their own grey box with their own wording (the last
 * rendered nothing at all). The copy lives in the `ui` bundles, so every locale
 * the app ships gets it from one key pair.
 *
 * It fills its parent (`h-full w-full`) and draws no border, radius or aspect
 * ratio of its own: the PARENT frames the tile exactly as it frames a photo, so
 * swapping one for the other never moves the layout.
 */
export function NoPhotoPlaceholder({
  compact = false,
  showDetail = false,
  className,
}: {
  /** A small tile (a bundle component, a cart thumbnail): the icon alone, no sentence. */
  compact?: boolean;
  /** A large frame (the product gallery): add the sentence saying why. */
  showDetail?: boolean;
  className?: string;
}) {
  const t = useSharedUiTranslation();
  const { colors } = useColorScheme();
  const label = t(MARKETPLACE_NO_PHOTO_LABEL_KEY);

  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={label}
      testID="no-photo-placeholder"
      className={cn(
        'h-full w-full items-center justify-center gap-2 bg-muted p-space-8',
        className,
      )}
    >
      <ImageOff size={compact ? 16 : 28} color={colors.mutedForeground} />
      {compact ? null : <Text className="text-center text-xs text-muted-foreground">{label}</Text>}
      {showDetail && !compact ? (
        <Text className="max-w-[260px] text-center text-xs text-muted-foreground">
          {t(MARKETPLACE_NO_PHOTO_DETAIL_KEY)}
        </Text>
      ) : null}
    </View>
  );
}
