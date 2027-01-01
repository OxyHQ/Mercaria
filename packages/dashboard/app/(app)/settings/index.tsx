import { View, Pressable } from 'react-native';
import { useRouter, type RoutePath } from 'expo-router';
import Head from 'expo-router/head';
import {
  Store as StoreIcon,
  Users,
  Percent,
  Bell,
  MapPin,
  Plug,
  CreditCard,
  Sparkles,
  Receipt,
  FileDown,
  ShieldCheck,
  FileText,
  ChevronRight,
  type LucideIcon,
} from 'lucide-react-native';
import type { StorePermission } from '@mercaria/shared-types';
import { Text, useColorScheme } from '@mercaria/ui';
import { Screen } from '@/components/shell/Screen';
import { RequireStore } from '@/components/shell/RequireStore';
import { useTranslation } from '@/lib/i18n';
import { useActiveStoreContext } from '@/lib/hooks/use-stores';

interface SettingsItem {
  key: string;
  /**
   * Translation keys for the row's title and one-line explanation (#398).
   *
   * KEYS rather than the sentences: this array is evaluated once at import,
   * before the locale store has rehydrated, so a resolved string here would
   * freeze whatever language the first render happened to see. `SettingsList`
   * calls `t()` per row and therefore re-renders when the locale changes.
   */
  labelKey: string;
  descriptionKey: string;
  icon: LucideIcon;
  href: RoutePath;
  permission: StorePermission;
}

const ITEMS: SettingsItem[] = [
  {
    key: 'profile',
    labelKey: 'settings.sections.profile.label',
    descriptionKey: 'settings.sections.profile.description',
    icon: StoreIcon,
    href: '/settings/store',
    permission: 'store:manage',
  },
  {
    key: 'policies',
    labelKey: 'settings.sections.policies.label',
    descriptionKey: 'settings.sections.policies.description',
    icon: Bell,
    href: '/settings/policies',
    permission: 'settings:write',
  },
  {
    key: 'members',
    labelKey: 'settings.sections.members.label',
    descriptionKey: 'settings.sections.members.description',
    icon: Users,
    href: '/settings/members',
    permission: 'members:manage',
  },
  {
    key: 'tax',
    labelKey: 'settings.sections.tax.label',
    descriptionKey: 'settings.sections.tax.description',
    icon: Percent,
    href: '/settings/tax',
    permission: 'settings:write',
  },
  {
    key: 'locations',
    labelKey: 'settings.sections.locations.label',
    descriptionKey: 'settings.sections.locations.description',
    icon: MapPin,
    href: '/settings/locations',
    permission: 'locations:write',
  },
  {
    key: 'channels',
    labelKey: 'settings.sections.channels.label',
    descriptionKey: 'settings.sections.channels.description',
    icon: Plug,
    href: '/channels',
    permission: 'channels:write',
  },
  // Deliberately a separate row from "Sales channels", and worded so the two
  // cannot be read as the same thing: a sales channel is where a catalogue is
  // listed, this is where money is settled.
  {
    key: 'payments',
    labelKey: 'settings.sections.payments.label',
    descriptionKey: 'settings.sections.payments.description',
    icon: CreditCard,
    href: '/settings/payments',
    permission: 'store:manage',
  },
  // A money row the store does not choose: "Payments & payouts" is money coming
  // IN, "Plan & billing" is what the store buys, and this is what Mercaria takes
  // from each sale. It sits beside them rather than inside either, because
  // accepting these terms is a precondition of selling at all — an unaccepted
  // schedule refuses the store's checkouts.
  {
    key: 'fees',
    labelKey: 'settings.sections.fees.label',
    descriptionKey: 'settings.sections.fees.description',
    icon: Receipt,
    href: '/settings/fees',
    permission: 'store:manage',
  },
  // Who the store is as a trader, shown to buyers and verified before it sells to
  // consumers (DSA Art. 30-31). The store's legal identity, so `store:manage`.
  {
    key: 'trader',
    labelKey: 'settings.sections.trader.label',
    descriptionKey: 'settings.sections.trader.description',
    icon: ShieldCheck,
    href: '/settings/trader',
    permission: 'store:manage',
  },
  // DAC7: the tax details Mercaria needs to report some sellers' yearly sales to the tax
  // authority (Directive 2021/514). The store's tax identity, so `store:manage`.
  {
    key: 'dac7',
    labelKey: 'settings.sections.dac7.label',
    descriptionKey: 'settings.sections.dac7.description',
    icon: FileText,
    href: '/settings/dac7',
    permission: 'store:manage',
  },
  // Exporting the store's own data is free for every store and never part of a
  // plan; the paid tool is only the SCHEDULE over the same file.
  {
    key: 'exports',
    labelKey: 'settings.sections.exports.label',
    descriptionKey: 'settings.sections.exports.description',
    icon: FileDown,
    href: '/settings/exports',
    permission: 'orders:read',
  },
  // What a store pays Mercaria for tooling — never money coming IN for orders,
  // and worded so a plan cannot read as a condition of getting paid.
  {
    key: 'plan',
    labelKey: 'settings.sections.plan.label',
    descriptionKey: 'settings.sections.plan.description',
    icon: Sparkles,
    href: '/settings/plan',
    permission: 'store:manage',
  },
];

export default function SettingsScreen() {
  const { t } = useTranslation();
  return (
    <>
      <Head>
        <title>{t('settings.documentTitle')}</title>
      </Head>
      <Screen title={t('settings.title')} subtitle={t('settings.subtitle')}>
        {/* The interface language is not here: it is the person's, not the
            store's, and lives in the Settings dialog (account menu → Manage),
            which needs no permission on the store. */}
        <RequireStore>{() => <SettingsList />}</RequireStore>
      </Screen>
    </>
  );
}

function SettingsList() {
  const router = useRouter();
  const { colors } = useColorScheme();
  const { can } = useActiveStoreContext();
  const { t } = useTranslation();

  const visible = ITEMS.filter((item) => can(item.permission));

  return (
    <View className="gap-2">
      {visible.map((item) => {
        const Icon = item.icon;
        return (
          <Pressable
            key={item.key}
            onPress={() => router.push(item.href)}
            className="flex-row items-center gap-3 rounded-2xl border border-border bg-surface p-4 active:opacity-80 web:hover:border-primary"
          >
            <View className="h-10 w-10 items-center justify-center rounded-xl bg-muted">
              <Icon size={18} color={colors.mutedForeground} />
            </View>
            <View className="flex-1">
              <Text className="text-sm font-semibold text-foreground">{t(item.labelKey)}</Text>
              <Text className="text-xs text-muted-foreground">{t(item.descriptionKey)}</Text>
            </View>
            <ChevronRight size={18} color={colors.mutedForeground} />
          </Pressable>
        );
      })}
    </View>
  );
}
