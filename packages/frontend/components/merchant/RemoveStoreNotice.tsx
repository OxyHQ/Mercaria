import { Pressable, View } from 'react-native';
import { Link } from 'expo-router';
import { Text } from '@mercaria/ui';
import { useTranslation } from '@/lib/i18n';
import { STORE_REMOVAL_EMAIL, storeRemovalHref } from '@/lib/legal-contact';

/**
 * "Is this your store? Remove my store" — the way out for a store Mercaria lists
 * from public sources.
 *
 * A store Clarity crawls has not joined Mercaria, so Mercaria keeps only its
 * product names, prices, availability and a link back (the legal ruling), and
 * its owner must be able to have it removed. This says so in plain words and
 * gives the one contact, `legal@oxy.so`, as a real `mailto:` link — on the web a
 * real `<a href>` — whose subject already names the store so the request needs no
 * back-and-forth.
 *
 * Shown on every merchant page, not only on crawled ones: the page cannot tell a
 * visitor which kind it is, and a store that JOINED is just as entitled to leave.
 */
export function RemoveStoreNotice({ merchantName }: { merchantName: string }) {
  const { t } = useTranslation();
  const href = storeRemovalHref(t('merchants.removeStore.subject', { name: merchantName }));

  return (
    <View className="gap-2 px-4 pt-6" testID="remove-store-notice">
      <Text className="text-sm font-semibold text-foreground">
        {t('merchants.removeStore.title')}
      </Text>
      <Text className="text-xs text-muted-foreground">
        {t('merchants.removeStore.body', { email: STORE_REMOVAL_EMAIL })}
      </Text>
      <Link href={href} asChild>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={t('merchants.removeStore.actionLabel', {
            email: STORE_REMOVAL_EMAIL,
            name: merchantName,
          })}
          className="self-start rounded-full border border-border px-4 py-2 active:opacity-70"
        >
          <Text className="text-sm font-medium text-foreground">
            {t('merchants.removeStore.action')}
          </Text>
        </Pressable>
      </Link>
    </View>
  );
}
