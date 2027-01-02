import { CartPaymentProvider } from '@/components/payment/CartPaymentProvider';
import { SupervisedStorefrontGate } from '@/components/shell/SupervisedStorefrontGate';
import { Slot, Stack } from 'expo-router';
import { Platform } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { AppShell, AppShellPanel } from '@oxy.so/bloom/app-shell';
import { CartFlightProvider } from '@mercaria/ui';
import { STOREFRONT_NAV_FROM } from '@/lib/layout';
import { AppErrorBoundary } from '@/components/error-boundary';
import { useStorefrontSidebar } from '@/components/shell/useStorefrontSidebar';
import { BottomTabBar } from '@/components/shell/BottomTabBar';
import { StorefrontViewport } from '@/components/shell/StorefrontViewport';
import { useNotificationSetup } from '@/lib/hooks/use-notification-setup';
import { ShoppingActionsProvider } from '@/components/shell/ShoppingActionsProvider';
import { ReferralDisclosureNotice } from '@/components/referrals/ReferralDisclosureNotice';

// Bloom's AppShell paints the page surface. Native Stack's default light
// background would cover it even when Bloom and the page text are dark-mode.
const SCREEN_OPTIONS = {
  headerShown: false,
  contentStyle: { backgroundColor: 'transparent' },
} as const;

const GESTURE_ROOT_STYLE = { flex: 1 } as const;

const IS_WEB = Platform.OS === 'web';

/**
 * The storefront's reading column. A MAXIMUM, not a width: Bloom's feed column
 * shrinks to the space it has, so this only centres the page once the window is
 * wider than a product grid wants to be (the old `max-w-[2000px]`).
 */
const CONTENT_WIDTH = 2000;

export default function AppLayout() {
  return (
    <SupervisedStorefrontGate>
      <CartFlightProvider>
        <StorefrontLayout />
      </CartFlightProvider>
    </SupervisedStorefrontGate>
  );
}

function StorefrontLayout() {
  // Push notification registration + tap handling.
  useNotificationSetup();

  const sidebar = useStorefrontSidebar();

  // Bloom's `AppShell` owns the responsive layout: the sidebar in flow from
  // 976px (a drawer below it), the bottom bar below it, and the framed
  // `AppShellPanel` around the page. This layout only supplies the
  // app-specific slots: the routed content element (a `<Stack>` for native
  // push/pop transitions, a `<Slot>` for the web document-scroll flow), the
  // storefront sidebar and the `BottomTabBar`.
  const routed = IS_WEB ? (
    <Slot />
  ) : (
    <Stack screenOptions={SCREEN_OPTIONS}>
      <Stack.Screen name="index" />
      <Stack.Screen name="stores/[handle]" />
      {/* The PUBLIC P2P seller page (#92), keyed on the Oxy account id —
            never a handle, which a person can change. */}
      <Stack.Screen name="sellers/[oxyUserId]" />
      <Stack.Screen name="products/[id]" />
      <Stack.Screen name="cart" />
      <Stack.Screen name="checkout" />
      <Stack.Screen name="orders/index" />
      <Stack.Screen name="orders/[id]" />
      <Stack.Screen name="notifications" />
    </Stack>
  );

  return (
    <AppErrorBoundary>
      <ShoppingActionsProvider>
        <GestureHandlerRootView style={GESTURE_ROOT_STYLE}>
          <AppShell
            layout="catalog"
            presentation="framed"
            safeArea
            panels
            // Both platforms are one fixed frame and the page owns its scroller:
            // NATIVE in each `ScreenShell`, WEB once, here (`StorefrontViewport`),
            // so the composer and the tab bar dock BELOW the scroller instead of
            // floating over a scrolling document and hiding what passes under them.
            scroll={IS_WEB ? 'fixed' : 'page'}
            sidebar={sidebar}
            // Mobile destinations live in the bottom bar or Profile (Orders),
            // so no drawer trigger is needed. Pages draw their own headings.
            header={null}
            bottomBar={<BottomTabBar />}
            navFrom={STOREFRONT_NAV_FROM}
            contentWidth={CONTENT_WIDTH}
          >
            <AppShellPanel role="main">
              <StorefrontViewport>
                {/* Web only: a referral link opens in the browser, never the app. */}
                {IS_WEB ? <ReferralDisclosureNotice /> : null}
                <CartPaymentProvider>{routed}</CartPaymentProvider>
              </StorefrontViewport>
            </AppShellPanel>
          </AppShell>
        </GestureHandlerRootView>
      </ShoppingActionsProvider>
    </AppErrorBoundary>
  );
}
