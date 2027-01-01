import type React from 'react';
import Head from 'expo-router/head';
import { View } from 'react-native';
import { useOxy } from '@oxy.so/services/ui/client';
import { Text } from '@mercaria/ui';
import { Button } from '@oxy.so/bloom/button';
import { Logo } from '@/components/Logo';
import { ScreenLoading } from '@/components/shell/Screen';
import { useTranslation } from '@/lib/i18n';

/**
 * Auth gate for the whole dashboard. The admin panel has NO anonymous surface:
 *  - while the SDK cold boot is resolving the session, render a neutral spinner;
 *  - once resolved with no user, render a clean sign-in screen;
 *  - once authenticated, render the app.
 *
 * The root `OxyProvider` owns device-first session restore; this component only
 * renders the right surface for the resolved state.
 */
export function AuthGate({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isAuthResolved } = useOxy();

  if (!isAuthResolved) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ScreenLoading />
      </View>
    );
  }

  if (!isAuthenticated) {
    return <SignInScreen />;
  }

  return <>{children}</>;
}

function SignInScreen() {
  const { openAccountDialog } = useOxy();
  const { t } = useTranslation();
  return (
    <View className="flex-1 items-center justify-center bg-background px-6">
      <Head>
        <title>{t('auth.signInTitle')}</title>
      </Head>
      <View className="w-full max-w-sm items-center">
        <View className="mb-6 h-16 w-16 items-center justify-center">
          <Logo size={64} />
        </View>
        <Text className="text-center text-2xl font-bold text-foreground">
          {t('auth.signInTitle')}
        </Text>
        <Text className="mt-2 text-center text-sm text-muted-foreground">
          {t('auth.signInBody')}
        </Text>
        <Button
          tone="accent"
          style={{ marginTop: 32, width: '100%' }}
          onPress={() => openAccountDialog()}
        >
          {t('auth.signInAction')}
        </Button>
      </View>
    </View>
  );
}
