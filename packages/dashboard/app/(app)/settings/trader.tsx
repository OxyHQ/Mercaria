import { useState } from 'react';
import { View, Pressable } from 'react-native';
import { useRouter } from 'expo-router';
import Head from 'expo-router/head';
import { ChevronLeft } from 'lucide-react-native';
import type { TraderProfileDTO } from '@mercaria/shared-types';
import { Text, formatDate, useColorScheme } from '@mercaria/ui';
import { Button } from '@oxy.so/bloom/button';
import { Checkbox } from '@oxy.so/bloom/checkbox';
import { Field } from '@oxy.so/bloom/field';
import { Switch } from '@oxy.so/bloom/switch';
import { TextFieldInput } from '@oxy.so/bloom/text-field';
import { toast } from '@oxy.so/bloom/toast';
import { Screen, ScreenLoading, ScreenMessage } from '@/components/shell/Screen';
import { RequireStore } from '@/components/shell/RequireStore';
import { useTranslation } from '@/lib/i18n';
import {
  useSaveStoreTrader,
  useStoreTrader,
  useSubmitStoreTrader,
} from '@/lib/hooks/use-compliance';
import {
  TRADER_METHOD_KEYS,
  TRADER_MISSING_KEYS,
  TRADER_RESULT_KEYS,
  TRADER_STATUS_KEYS,
  canSubmitTrader,
  invalidTraderFields,
  toTraderInput,
  traderFormFromProfile,
  type TraderFormField,
  type TraderFormState,
} from '@/lib/trader-form';

/**
 * Legal and trader information (DSA Articles 30 and 31).
 *
 * A store is always a trader. Before it can offer products to consumers Mercaria
 * collects who the trader is and checks it; what a buyer sees of it (name, address,
 * contact, register) is shown on every listing. The ID-document field takes a
 * REFERENCE, not a scan: Mercaria stores no identity document image.
 *
 * ## `store:manage`
 *
 * The same permission the route carries: this is the store's legal identity and a
 * self-certification, so it is the owner's decision (an `admin` does not hold it).
 *
 * ## The server decides
 *
 * What is complete (`missing`), what is verified and whether the store is suspended
 * all come from the server. This screen only marks fields it cannot send.
 */
export default function TraderScreen() {
  const { t } = useTranslation();
  return (
    <>
      <Head>
        <title>{t('settings.trader.documentTitle')}</title>
      </Head>
      <RequireStore permission="store:manage">
        {(storeId) => <TraderBody storeId={storeId} />}
      </RequireStore>
    </>
  );
}

function TraderBody({ storeId }: { storeId: string }) {
  const router = useRouter();
  const { colors } = useColorScheme();
  const { t } = useTranslation();
  const { data, isPending, isError } = useStoreTrader(storeId);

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
      <Screen title={t('settings.trader.title')} action={back}>
        <ScreenLoading />
      </Screen>
    );
  }
  // `data === undefined` with no error cannot happen once loaded (`null` is the
  // answer for "not started"), so it is treated as a failed load.
  if (isError || data === undefined) {
    return (
      <Screen title={t('settings.trader.title')} action={back}>
        <ScreenMessage title={t('settings.trader.loadFailed')} body={t('common.pleaseTryAgain')} />
      </Screen>
    );
  }

  return (
    <Screen
      title={t('settings.trader.title')}
      subtitle={t('settings.trader.subtitle')}
      action={back}
    >
      <View className="gap-5">
        {data ? <StatusPanel profile={data} /> : <UnsubmittedNotice />}
        <TraderForm storeId={storeId} profile={data} />
      </View>
    </Screen>
  );
}

function UnsubmittedNotice() {
  const { t } = useTranslation();
  return (
    <View className="rounded-2xl border border-border bg-surface p-4">
      <Text className="text-sm font-semibold text-foreground">
        {t('settings.trader.status.heading')}
      </Text>
      <Text className="mt-1 text-sm text-foreground">{t('settings.trader.status.draft')}</Text>
      <Text className="mt-1 text-xs text-muted-foreground">
        {t('settings.trader.status.unverifiedNotice')}
      </Text>
    </View>
  );
}

/** Where verification stands, and what the store must do about it. */
function StatusPanel({ profile }: { profile: TraderProfileDTO }) {
  const { t, locale } = useTranslation();
  const due = profile.correctionDueAt ? formatDate(profile.correctionDueAt, locale) : null;
  const checked = profile.verification ? formatDate(profile.verification.verifiedAt, locale) : null;
  const verified = profile.status === 'verified';

  return (
    <View
      className={`rounded-2xl border p-4 ${verified ? 'border-primary bg-surface' : 'border-border bg-surface'}`}
      accessibilityRole="summary"
    >
      <Text className="text-sm font-semibold text-foreground">
        {t('settings.trader.status.heading')}
      </Text>
      <Text className="mt-1 text-sm text-foreground">{t(TRADER_STATUS_KEYS[profile.status])}</Text>

      {profile.verification && checked !== null ? (
        <Text className="mt-1 text-xs text-muted-foreground">
          {t('settings.trader.verification.summary', {
            method: t(TRADER_METHOD_KEYS[profile.verification.method]),
            date: checked,
            result: t(TRADER_RESULT_KEYS[profile.verification.result]),
          })}
        </Text>
      ) : null}

      {profile.status === 'correction_requested' && due !== null ? (
        <Text className="mt-1 text-xs text-foreground">
          {t('settings.trader.status.correctionDue', { date: due })}
        </Text>
      ) : null}

      {profile.status === 'suspended' ? (
        <Text className="mt-1 text-xs text-foreground">
          {t('settings.trader.status.suspendedBody')}
        </Text>
      ) : null}

      {verified || profile.status === 'suspended' ? null : (
        <Text className="mt-1 text-xs text-muted-foreground">
          {t('settings.trader.status.unverifiedNotice')}
        </Text>
      )}

      {profile.missing.length > 0 ? (
        <View className="mt-2 gap-1">
          <Text className="text-xs font-medium text-foreground">
            {t('settings.trader.missing.heading')}
          </Text>
          {profile.missing.map((code) => (
            <Text key={code} className="text-xs text-muted-foreground">
              {`• ${t(TRADER_MISSING_KEYS[code] ?? 'settings.trader.missing.other')}`}
            </Text>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const FIELD_ERROR_KEYS: Readonly<Record<TraderFormField, string>> = {
  legalName: 'settings.trader.errors.required',
  line1: 'settings.trader.errors.required',
  city: 'settings.trader.errors.required',
  postalCode: 'settings.trader.errors.required',
  country: 'settings.trader.errors.country',
  phone: 'settings.trader.errors.required',
  email: 'settings.trader.errors.email',
  idDocumentRef: 'settings.trader.errors.required',
  registerName: 'settings.trader.errors.required',
  registerNumber: 'settings.trader.errors.required',
};

function TraderForm({ storeId, profile }: { storeId: string; profile: TraderProfileDTO | null }) {
  const { t } = useTranslation();
  const save = useSaveStoreTrader(storeId);
  const submit = useSubmitStoreTrader(storeId);
  const [state, setState] = useState<TraderFormState>(() => traderFormFromProfile(profile));
  const [showErrors, setShowErrors] = useState(false);

  const invalid = invalidTraderFields(state);
  const set = <K extends keyof TraderFormState>(key: K, value: TraderFormState[K]) =>
    setState((current) => ({ ...current, [key]: value }));
  const errorFor = (field: TraderFormField) =>
    showErrors && invalid.includes(field) ? t(FIELD_ERROR_KEYS[field]) : undefined;
  const busy = save.isPending || submit.isPending;

  async function onSave(): Promise<boolean> {
    setShowErrors(true);
    if (invalid.length > 0) return false;
    try {
      await save.mutateAsync(toTraderInput(state));
      toast.success(t('settings.trader.saved'));
      return true;
    } catch {
      toast.error(t('settings.trader.saveFailed'));
      return false;
    }
  }

  async function onSubmit(): Promise<void> {
    if (!(await onSave())) return;
    try {
      await submit.mutateAsync();
      toast.success(t('settings.trader.submitted'));
    } catch {
      toast.error(t('settings.trader.submitFailed'));
    }
  }

  const text = (
    field: TraderFormField | 'tradeName' | 'line2' | 'region',
    label: string,
    extra: { keyboardType?: 'email-address' | 'phone-pad'; help?: string } = {},
  ) => (
    <Field
      label={label}
      error={field in FIELD_ERROR_KEYS ? errorFor(field as TraderFormField) : undefined}
      description={extra.help}
    >
      <TextFieldInput
        label={label}
        value={state[field]}
        onValueChange={(value: string) => set(field, value)}
        keyboardType={extra.keyboardType}
        autoCapitalize={extra.keyboardType === 'email-address' ? 'none' : undefined}
        placeholder={null}
      />
    </Field>
  );

  return (
    <View className="gap-5">
      {text('legalName', t('settings.trader.legalNameLabel'))}
      {text('tradeName', t('settings.trader.tradeNameLabel'))}

      <View className="gap-4 rounded-2xl border border-border bg-surface p-4">
        <Text className="text-sm font-semibold text-foreground">
          {t('settings.trader.addressHeading')}
        </Text>
        {text('line1', t('settings.trader.line1Label'))}
        {text('line2', t('settings.trader.line2Label'))}
        {text('city', t('settings.trader.cityLabel'))}
        {text('region', t('settings.trader.regionLabel'))}
        {text('postalCode', t('settings.trader.postalCodeLabel'))}
        {text('country', t('settings.trader.countryLabel'))}
      </View>

      {text('phone', t('settings.trader.phoneLabel'), { keyboardType: 'phone-pad' })}
      {text('email', t('settings.trader.emailLabel'), { keyboardType: 'email-address' })}
      {text('idDocumentRef', t('settings.trader.idDocumentLabel'), {
        help: t('settings.trader.idDocumentHelp'),
      })}

      <View className="gap-4 rounded-2xl border border-border bg-surface p-4">
        <Text className="text-sm font-semibold text-foreground">
          {t('settings.trader.registerHeading')}
        </Text>
        <View className="flex-row items-center justify-between gap-3">
          <Text className="flex-1 text-sm text-foreground">
            {t('settings.trader.inRegisterLabel')}
          </Text>
          <Switch
            checked={state.inRegister}
            onCheckedChange={(checked: boolean) => set('inRegister', checked)}
            accessibilityLabel={t('settings.trader.inRegisterLabel')}
          />
        </View>
        {state.inRegister ? (
          <>
            {text('registerName', t('settings.trader.registerNameLabel'))}
            {text('registerNumber', t('settings.trader.registerNumberLabel'))}
          </>
        ) : (
          <Text className="text-xs text-muted-foreground">
            {t('settings.trader.noRegisterHelp')}
          </Text>
        )}
      </View>

      <Checkbox
        checked={state.certified}
        onCheckedChange={(checked: boolean) => set('certified', checked)}
        accessibilityLabel={t('settings.trader.certifyLabel')}
        labelContent={
          <Text className="text-sm text-foreground">{t('settings.trader.certifyLabel')}</Text>
        }
      />

      {profile?.status === 'verified' ? (
        <Text className="text-xs text-muted-foreground">
          {t('settings.trader.editAfterVerified')}
        </Text>
      ) : null}

      <View className="flex-row flex-wrap gap-3">
        <Button
          appearance="outline"
          tone="neutral"
          loading={save.isPending}
          disabled={busy}
          onPress={() => void onSave()}
        >
          {t('settings.trader.save')}
        </Button>
        {canSubmitTrader(profile?.status) ? (
          <Button
            tone="accent"
            loading={submit.isPending}
            disabled={busy}
            onPress={() => void onSubmit()}
          >
            {t('settings.trader.submit')}
          </Button>
        ) : null}
      </View>
    </View>
  );
}
