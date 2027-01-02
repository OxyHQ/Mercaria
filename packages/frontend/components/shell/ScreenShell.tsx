import { Platform, View } from 'react-native';
import { usePathname } from 'expo-router';
import { PageFooterProvider, usePageFooterInset } from '@oxy.so/bloom/page-footer';
import { useBottomEdgeInset } from '@oxy.so/bloom/layout';
import { ScreenShell as SharedScreenShell, type ScreenShellProps } from '@mercaria/ui';
import Animated, { FadeIn, ReduceMotion } from 'react-native-reanimated';
import { isShoppingPath } from '@/lib/shopping-paths';
import {
  ShoppingComposer,
  ShoppingComposerProvider,
  useHideShoppingComposer,
} from './ShoppingComposer';

const PAGE_ARRIVAL = FadeIn.duration(150).reduceMotion(ReduceMotion.System);
export type { ScreenShellProps } from '@mercaria/ui';

type StorefrontScreenShellProps = ScreenShellProps & { hideComposer?: boolean };

/**
 * WEB: the layout (`StorefrontViewport`) owns the page's scroller and docks the
 * composer and the tab bar BELOW it, so a page has nothing to reserve and nothing
 * to measure: it lays its content out and the scroller ends above the bars. All
 * a screen says is whether the composer should stay out of the way
 * (`hideComposer`), because it has its own search field in view.
 */
function WebScreenShell({ children, hideComposer = false, ...props }: StorefrontScreenShellProps) {
  useHideShoppingComposer(hideComposer);
  return (
    <SharedScreenShell {...props}>
      <Animated.View
        entering={PAGE_ARRIVAL}
        style={props.scroll === false ? { flex: 1 } : undefined}
      >
        {children}
      </Animated.View>
    </SharedScreenShell>
  );
}

function ComposerClearance() {
  const footer = usePageFooterInset();
  const navigation = useBottomEdgeInset();
  return <View style={{ height: Math.max(0, footer - navigation) }} />;
}

/**
 * NATIVE: the page owns its `ScrollView` and the composer floats over the frame
 * (Bloom's `PageFooter`), so the page pads its scroller by the composer's claim.
 * Bloom owns the footer's geometry and its measured clearance.
 */
function NativeScreenShell({
  children,
  hideComposer = false,
  ...props
}: StorefrontScreenShellProps) {
  const pathname = usePathname();
  const shopping = !hideComposer && isShoppingPath(pathname);

  return (
    <ShoppingComposerProvider>
      <PageFooterProvider>
        <View className="grow native:flex-1">
          <SharedScreenShell {...props}>
            <View style={props.scroll === false ? { flex: 1 } : undefined}>{children}</View>
            {shopping ? <ComposerClearance /> : null}
          </SharedScreenShell>
          {shopping ? <ShoppingComposer /> : null}
        </View>
      </PageFooterProvider>
    </ShoppingComposerProvider>
  );
}

export function ScreenShell(props: StorefrontScreenShellProps) {
  return Platform.OS === 'web' ? <WebScreenShell {...props} /> : <NativeScreenShell {...props} />;
}
