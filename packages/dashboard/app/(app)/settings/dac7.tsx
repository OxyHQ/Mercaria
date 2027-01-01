import { useState } from 'react';
import { View, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import Head from 'expo-router/head';
import { ChevronLeft } from 'lucide-react-native';
import type { CurrencyCode, Dac7SellerStatus, Dac7YearSummaryDTO } from '@mercaria/shared-types';
import { Text, formatDate, useColorScheme, useFormatters } from '@mercaria/ui';
import { Button } from '@oxy.so/bloom/button';
import { Field } from '@oxy.so/bloom/field';
import { TextFieldInput } from '@oxy.so/bloom/text-field';
import { toast } from '@oxy.so/bloom/toast';
import { Screen, ScreenLoading, ScreenMessage } from '@/components/shell/Screen';
import { RequireStore } from '@/components/shell/RequireStore';
import { useTranslation } from '@/lib/i18n';
import { useDac7Status, useSaveDac7Profile } from '@/lib/hooks/use-dac7';
import {
  DAC7_STANDING_KEYS,
  dac7FormFromProfile,
  dac7NeedsProfile,
  dac7YearStanding,
  invalidDac7Fields,
  toDac7Input,
  type Dac7FormField,
  type Dac7FormState,
} from '@/lib/dac7-form';

/**
 * Tax information (DAC7, Council Directive (EU) 2021/514).
 *
 * Mercaria reports some sellers' yearly sales to the tax authority, so it needs who
 * to report: a TIN, a date of birth or registration number, an address and the
 * account the money is paid to. A store that does not answer the request and both
 * reminders can have NEW sales stopped after 60 days; saving the information lifts it
 * at once.
 *
 * ## What this screen does with the identifiers
 *
 * The server returns the TIN and the account MASKED, so they are shown as masked text
 * and the form starts with those two fields EMPTY: they are typed again whenever the
 * profile is saved. They live in form state only while this screen is open, are not
 * logged and not cached (`useDac7Status` has `gcTime: 0`).
 *
 * ## `store:manage`
 *
 * The route's own permission: the store's legal and tax identity is the owner's.
 */
export default function Dac7Screen() {
  const { t } = useTranslation();
  return (
    <>
      <Head>
        <title>{t('settings.dac7.documentTitle')}</title>
      </Head>
      <RequireStore permission="store:manage">
        {(storeId) => <Dac7Body storeId={storeId} />}
      </RequireStore>
    </>
  );
}

function Dac7Body({ storeId }: { storeId: string }) {
  const router = useRouter();
  const { colors } = useColorScheme();
  const { t } = useTranslation();
  const { data, isPending, isError } = useDac7Status(storeId);

  const back = (
    <Pressable
      onPress={() => router.back()}
      className="h-9 flex-row items-center gap-1 rounded-lg border border-border px-3 active:opacity-70"
    >
      <ChevronLeft size={16} color={colors.foreground} />
      <Text className="text-sm font-medium text-foreground">{t('common.back')}</Text>
    </Pressable>
  );

  if (isPending) {
    return (
      <Screen title={t('settings.dac7.title')} action={back}>
        <ScreenLoading />
      </Screen>
    );
  }
  if (isError || data === undefined) {
    return (
      <Screen title={t('settings.dac7.title')} action={back}>
        <ScreenMessage title={t('settings.dac7.loadFailed')} body={t('common.pleaseTryAgain')} />
      </Screen>
    );
  }

  return (
    <Screen title={t('settings.dac7.title')} subtitle={t('settings.dac7.subtitle')} action={back}>
      <View className="gap-5">
        <Text className="text-sm text-foreground">{t('settings.dac7.why')}</Text>
        <RequestPanel status={data} />
        <ProfileSummary status={data} />
        <Dac7Form storeId={storeId} status={data} />
        <Years status={data} />
      </View>
    </Screen>
  );
}

/** The open request, and whether new sales are already stopped. */
function RequestPanel({ status }: { status: Dac7SellerStatus }) {
  const { t, locale } = useTranslation();
  const { request } = status;
  if (!request || request.status === 'provided') return null;

  if (request.status === 'actioned') {
    return (
      <View
        className="rounded-2xl border border-destructive bg-surface p-4"
        accessibilityRole="alert"
      >
        <Text className="text-sm font-semibold text-foreground">
          {t('settings.dac7.stopped.heading')}
        </Text>
        <Text className="mt-1 text-sm text-foreground">{t('settings.dac7.stopped.body')}</Text>
      </View>
    );
  }
  return (
    <View className="rounded-2xl border border-border bg-surface p-4" accessibilityRole="summary">
      <Text className="text-sm font-semibold text-foreground">
        {t('settings.dac7.request.heading')}
      </Text>
      <Text className="mt-1 text-sm text-foreground">
        {t('settings.dac7.request.body', {
          year: request.year,
          date: formatDate(request.initialRequestAt, locale),
          eligible: formatDate(request.actionEligibleAt, locale),
        })}
      </Text>
    </View>
  );
}

/** What is on file, masked. */
function ProfileSummary({ status }: { status: Dac7SellerStatus }) {
  const { t, locale } = useTranslation();
  const profile = status.profile;
  if (!profile) return null;
  return (
    <View className="rounded-2xl border border-border bg-surface p-4" accessibilityRole="summary">
      <Text className="text-sm font-semibold text-foreground">
        {t('settings.dac7.profile.heading')}
      </Text>
      <Text className="mt-1 text-sm text-foreground">
        {t('settings.dac7.profile.summary', {
          tin: profile.tinMasked,
          country: profile.tinCountry,
          account: profile.financialAccountMasked,
        })}
      </Text>
      <Text className="mt-1 text-xs text-muted-foreground">
        {t('settings.dac7.profile.updated', { date: formatDate(profile.updatedAt, locale) })}
      </Text>
      <Text className="mt-1 text-xs text-muted-foreground">
        {t('settings.dac7.profile.retype')}
      </Text>
    </View>
  );
}

const FIELD_ERROR_KEYS: Readonly<Record<Dac7FormField, string>> = {
  tin: 'settings.dac7.errors.required',
  tinCountry: 'settings.dac7.errors.country',
  dateOfBirth: 'settings.dac7.errors.date',
  businessRegistrationNumber: 'settings.dac7.errors.required',
  line1: 'settings.dac7.errors.required',
  city: 'settings.dac7.errors.required',
  postalCode: 'settings.dac7.errors.required',
  country: 'settings.dac7.errors.country',
  financialAccountIdentifier: 'settings.dac7.errors.required',
};

function Dac7Form({ storeId, status }: { storeId: string; status: Dac7SellerStatus }) {
  const { t } = useTranslation();
  const save = useSaveDac7Profile(storeId);
  const [state, setState] = useState<Dac7FormState>(() => dac7FormFromProfile(status.profile));
  const [showErrors, setShowErrors] = useState(false);

  const invalid = invalidDac7Fields(state);
  const set = <K extends keyof Dac7FormState>(key: K, value: Dac7FormState[K]) =>
    setState((current) => ({ ...current, [key]: value }));
  const errorFor = (field: Dac7FormField) =>
    showErrors && invalid.includes(field) ? t(FIELD_ERROR_KEYS[field]) : undefined;

  async function onSave(): Promise<void> {
    setShowErrors(true);
    if (invalid.length > 0) return;
    try {
      await save.mutateAsync(toDac7Input(state));
      // The identifiers leave form state the moment they are saved.
      setState((current) => ({ ...current, tin: '', financialAccountIdentifier: '' }));
      setShowErrors(false);
      toast.success(t('settings.dac7.saved'));
    } catch {
      toast.error(t('settings.dac7.saveFailed'));
    }
  }

  const text = (
    field: keyof Dac7FormState,
    label: string,
    extra: { secure?: boolean; help?: string } = {},
  ) => (
    <Field
      label={label}
      error={field in FIELD_ERROR_KEYS ? errorFor(field as Dac7FormField) : undefined}
      description={extra.help}
    >
      <TextFieldInput
        label={label}
        value={state[field] as string}
        onValueChange={(value: string) => set(field, value as never)}
        autoCapitalize="none"
        autoCorrect={false}
        secureTextEntry={extra.secure}
        placeholder={null}
      />
    </Field>
  );

  const individual = state.sellerKind === 'individual';

  return (
    <View className="gap-5">
      <View className="gap-2">
        <Text className="text-sm font-semibold text-foreground">
          {t('settings.dac7.sellerKindLabel')}
        </Text>
        <View className="flex-row flex-wrap gap-3">
          <Button
            appearance={individual ? 'outline' : 'solid'}
            tone={individual ? 'neutral' : 'accent'}
            onPress={() => set('sellerKind', 'entity')}
          >
            {t('settings.dac7.kind.entity')}
          </Button>
          <Button
            appearance={individual ? 'solid' : 'outline'}
            tone={individual ? 'accent' : 'neutral'}
            onPress={() => set('sellerKind', 'individual')}
          >
            {t('settings.dac7.kind.individual')}
          </Button>
        </View>
      </View>

      {text('tin', t('settings.dac7.tinLabel'), { secure: true })}
      {text('tinCountry', t('settings.dac7.tinCountryLabel'))}
      {text('vatNumber', t('settings.dac7.vatLabel'))}
      {individual
        ? text('dateOfBirth', t('settings.dac7.dateOfBirthLabel'))
        : text('businessRegistrationNumber', t('settings.dac7.registrationLabel'))}

      <View className="gap-4 rounded-2xl border border-border bg-surface p-4">
        <Text className="text-sm font-semibold text-foreground">
          {t('settings.dac7.addressHeading')}
        </Text>
        {text('line1', t('settings.dac7.line1Label'))}
        {text('line2', t('settings.dac7.line2Label'))}
        {text('city', t('settings.dac7.cityLabel'))}
        {text('region', t('settings.dac7.regionLabel'))}
        {text('postalCode', t('settings.dac7.postalCodeLabel'))}
        {text('country', t('settings.dac7.countryLabel'))}
      </View>

      {text('financialAccountIdentifier', t('settings.dac7.accountLabel'), { secure: true })}

      <View className="flex-row flex-wrap gap-3">
        <Button
          tone="accent"
          loading={save.isPending}
          disabled={save.isPending}
          onPress={() => void onSave()}
        >
          {t('settings.dac7.save')}
        </Button>
      </View>
    </View>
  );
}

/** Each year: what was sold, what was withheld, and whether it is reported. */
function Years({ status }: { status: Dac7SellerStatus }) {
  const { t } = useTranslation();
  return (
    <View className="gap-3">
      <Text className="text-sm font-semibold text-foreground">
        {t('settings.dac7.year.heading')}
      </Text>
      {status.years.length === 0 ? (
        <Text className="text-sm text-muted-foreground">{t('settings.dac7.year.none')}</Text>
      ) : (
        status.years.map((summary) => <YearCard key={summary.year} summary={summary} />)
      )}
    </View>
  );
}

function YearCard({ summary }: { summary: Dac7YearSummaryDTO }) {
  const { t } = useTranslation();
  const { formatMoney } = useFormatters();
  const standing = dac7YearStanding(summary);
  return (
    <View
      className="gap-1 rounded-2xl border border-border bg-surface p-4"
      accessibilityRole="summary"
    >
      <Text className="text-sm font-semibold text-foreground">
        {t('settings.dac7.year.title', { year: summary.year })}
      </Text>
      <Text className="text-sm text-foreground">{t(DAC7_STANDING_KEYS[standing])}</Text>
      <Text className="text-xs text-muted-foreground">
        {t('settings.dac7.year.sales', { count: summary.totalSales })}
      </Text>
      {Object.entries(summary.considerationByCurrency).map(([currency, amount]) => (
        <Text key={`c-${currency}`} className="text-xs text-muted-foreground">
          {t('settings.dac7.year.consideration', {
            amount: formatMoney({ amount, currency: currency as CurrencyCode }),
          })}
        </Text>
      ))}
      {Object.entries(summary.feesByCurrency).map(([currency, amount]) => (
        <Text key={`f-${currency}`} className="text-xs text-muted-foreground">
          {t('settings.dac7.year.fees', {
            amount: formatMoney({ amount, currency: currency as CurrencyCode }),
          })}
        </Text>
      ))}
      <Text className="text-xs text-muted-foreground">
        {summary.profileOnFile
          ? t('settings.dac7.year.profileOnFile')
          : dac7NeedsProfile(summary)
            ? t('settings.dac7.year.needsProfile')
            : t('settings.dac7.year.profileNotNeeded')}
      </Text>
    </View>
  );
}
