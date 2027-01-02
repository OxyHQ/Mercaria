import { isOxyFileId } from '@mercaria/shared-types';
import FontAwesome from '@expo/vector-icons/FontAwesome';
import { useFonts } from 'expo-font';
import { Slot, Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useCallback, useEffect } from 'react';
import { OxyProvider, useAccountColor, useOxy } from '@oxy.so/services/ui/client';
import { BloomNativeWindTheme } from '@oxy.so/app-preset/nativewind-theme';
import { BloomProvider } from '@oxy.so/bloom/provider';
import { OverlayInertBoundary, PortalOutlet, PortalProvider } from '@oxy.so/bloom/portal';
import { expoRouterScrollAdapter } from '@oxy.so/bloom/scroll/expo-router';
import { ImageResolverProvider } from '@oxy.so/bloom/image-resolver';
import * as Linking from 'expo-linking';
import { Platform } from 'react-native';

import { AppErrorBoundary } from '@/components/error-boundary';
import AppSplashScreen from '@/components/AppSplashScreen';
import { DashboardSettingsProvider } from '@/components/settings/DashboardSettingsProvider';
import { SharedUiTranslationProvider, useColorScheme } from '@mercaria/ui';
import { AppFxProvider } from '@/lib/fx';
import { DashboardQueryProvider } from '@/lib/query-client';
import { bindApiClient, releaseApiClient } from '@/lib/api/client';
import { OXY_CLIENT_ID, OXY_API_URL } from '@/lib/config';
import {
  BLOOM_DEFAULT_COLOR_PRESET,
  BLOOM_THEME_PERSIST_KEY,
  BLOOM_THEME_STORAGE,
} from '@/lib/themePersistence';
import 'react-native-reanimated';
import '../global.css';
// Imported at the ROOT for its side effect as much as for the binding: building
// the i18n store applies the resolved locale (device, then the persisted
// preference) before the first paint, so no screen renders a frame of English on
// a device set to another language.
import { useTranslation } from '@/lib/i18n';

export { ErrorBoundary } from 'expo-router';

export const unstable_settings = {
  initialRouteName: '(app)',
};

SplashScreen.preventAutoHideAsync();

const AUTH_REDIRECT_URI = Linking.createURL('/');

function AuthSetup({ children }: { children: React.ReactNode }) {
  const { oxyServices } = useOxy();

  bindApiClient(oxyServices);
  useEffect(() => {
    bindApiClient(oxyServices);
    return () => releaseApiClient(oxyServices);
  }, [oxyServices]);

  // The account's colour wears the Bloom theme for every Oxy app; signed out,
  // Bloom's default stays.
  useAccountColor();

  // Resolve public Oxy file IDs using the rendition requested by Bloom.
  // No rendition means the original; Avatar explicitly requests its thumbnail.
  const resolveImageSource = useCallback(
    (fileId: string, variant?: string): string | undefined => {
      if (!isOxyFileId(fileId)) return undefined;
      const url = oxyServices.assets.publicUrl(fileId, variant);
      return url?.startsWith('http') ? url : undefined;
    },
    [oxyServices],
  );

  return (
    <ImageResolverProvider value={resolveImageSource}>
      <DashboardQueryProvider>
        <AppFxProvider>{children}</AppFxProvider>
      </DashboardQueryProvider>
    </ImageResolverProvider>
  );
}

function AppContent() {
  const { colors } = useColorScheme();

  // OxyProvider mounts the one KeyboardProvider; a second one nested with it took the native keyboard events.
  // WEB: <Slot/>, so the matched route stays in normal document flow and
  // Bloom's AppShell can scroll the DOCUMENT (sticky navigation, scroll
  // restoration). A web Stack wraps every scene in a viewport-clamped
  // card, which is a scroll container between the root and the shell.
  return Platform.OS === 'web' ? (
    <Slot />
  ) : (
    <Stack
      screenOptions={{
        contentStyle: { backgroundColor: colors.background },
        headerShown: false,
      }}
    >
      <Stack.Screen name="(app)" options={{ headerShown: false }} />
    </Stack>
  );
}

function RootLayout() {
  // `@mercaria/ui`'s own reader-facing copy (#437) resolves through THIS app's
  // `t`, so a shared sentence and the screen around it are always in one
  // language. Read here rather than inside a nested component so the provider
  // below sits above every branch that renders anything.
  const { t, locale } = useTranslation();
  const [loaded, error] = useFonts({
    SpaceMono: require('../assets/fonts/SpaceMono-Regular.ttf'),
    Inter: require('../assets/fonts/Inter-VariableFont_opsz,wght.ttf'),
    'Inter-Italic': require('../assets/fonts/Inter-Italic-VariableFont_opsz,wght.ttf'),
    ...FontAwesome.font,
  });

  useEffect(() => {
    if (error) throw error;
  }, [error]);

  useEffect(() => {
    if (loaded) SplashScreen.hideAsync();
  }, [loaded]);

  if (!loaded) return null;

  return (
    <AppErrorBoundary>
      <SharedUiTranslationProvider t={t} locale={locale}>
        {/* The single Bloom root: theme, haptics, scroll restoration (keyed by
            expo-router through the module-level adapter) and the bottom-edge
            registry the app shell's bar publishes its height through. */}
        <BloomProvider
          locale={locale}
          scrollAdapter={expoRouterScrollAdapter}
          defaultMode="system"
          colorPreset={BLOOM_DEFAULT_COLOR_PRESET}
          defaultColorPreset={BLOOM_DEFAULT_COLOR_PRESET}
          persistKey={BLOOM_THEME_PERSIST_KEY}
          storage={BLOOM_THEME_STORAGE}
          fonts={false}
          onFontsLoading={<AppSplashScreen />}
        >
          <BloomNativeWindTheme>
            {/* The dashboard requires login — no anonymous surface. The SDK
                device-first cold boot restores sessions from persisted device
                credentials; the auth gate renders sign-in when unauthenticated. */}
            <OxyProvider
              baseURL={OXY_API_URL}
              clientId={OXY_CLIENT_ID}
              authRedirectUri={Platform.OS !== 'web' ? AUTH_REDIRECT_URI : undefined}
            >
              <AuthSetup>
                {/* Settings is Bloom's `SettingsModal`, which native draws
                    through the portal. The OUTLET sits inside the settings
                    provider and every data provider (`AuthSetup`): a portalled
                    page reads its context from where the outlet is, and outside
                    the inert boundary, which disables the app under a modal. */}
                <PortalProvider>
                  <DashboardSettingsProvider>
                    <OverlayInertBoundary testID="app-content-boundary">
                      <AppContent />
                    </OverlayInertBoundary>
                    <PortalOutlet />
                  </DashboardSettingsProvider>
                </PortalProvider>
              </AuthSetup>
            </OxyProvider>
          </BloomNativeWindTheme>
        </BloomProvider>
      </SharedUiTranslationProvider>
    </AppErrorBoundary>
  );
}

export default RootLayout;
