import { useState } from 'react';
import { View } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { Button } from '@oxy.so/bloom/button';
import { Field } from '@oxy.so/bloom/field';
import { Loading } from '@oxy.so/bloom/loading';
import { TextFieldInput } from '@oxy.so/bloom/text-field';
import { toast } from '@oxy.so/bloom/toast';
import type {
  ProviderOnboardingState,
  SellerFeeScheduleView,
  SellerPaymentSettings,
} from '@mercaria/shared-types';
import { useOxy } from '@oxy.so/services/ui/client';
import {
  FaircoinSellerPayments,
  SellerTermsAcceptance,
  Text,
  formatDate,
  formatRegionName,
  useRefreshOnReturn,
} from '@mercaria/ui';
import { useTranslation } from '@/lib/i18n';
import {
  useCreateSellerFaircoinLink,
  useCreateSellerOnboardingLink,
  useRefreshSellerPaymentSettings,
  useSellerFeeSchedule,
  useSellerPaymentSettings,
} from '@/lib/hooks/use-seller-payments';
import { SellerInformationLink, SellerTermsLink } from '@/components/legal/LegalLinks';
import { SellerFeeTermsCard, isFeeTermsPending } from './seller-fee-terms';

/**
 * Payments & payouts — a P2P seller's own Peable connected account (ADR 0001
 * D9, ADR 0009), the storefront twin of the dashboard's store screen.
 *
 * It says what is true and what changes it, and nothing more: the hosted flow
 * collects and holds the identity data (ADR 0001 D2), so it is the only party
 * that can say what is missing. The link opens in the SYSTEM browser (a hosted
 * provider flow does not run in a webview), and its closing proves nothing —
 * the page asks Peable to re-read the account and shows that.
 *
 * The country is the seller's choice, once: Mercaria stores none, and which
 * countries can be onboarded is Peable's answer.
 *
 * The marketplace fee terms (ADR 0018 D3) sit FIRST and are a step of payout
 * setup: while a schedule applies and is not accepted, starting setup waits on
 * acceptance, so a seller meets the fee before their first card sale rather than
 * learning of it from a refused one. A seller already set up is never stopped
 * from managing payouts by it — the card tells them card sales wait on it.
 *
 * FairCoin is its own card (ADR 0019): the seller's FairCoin half is opened for
 * their OWN Oxy account and turned on by confirming on Peable's page, opened the
 * way the card onboarding opens the hosted flow. It does not wait on the fee
 * terms — FairCoin sales carry no fee. On web the page opens in a new tab, so
 * the settings are re-read when this tab is active again as well.
 */
export function PaymentsSettingsPage() {
  const { t } = useTranslation();
  const { data, isPending, isError } = useSellerPaymentSettings();
  const fees = useSellerFeeSchedule();
  if (isPending) return <Loading />;
  if (isError || !data) {
    return (
      <Text className="text-sm text-muted-foreground">{t('settings.payments.loadFailed')}</Text>
    );
  }
  return (
    <View className="gap-4">
      {fees.isError ? (
        <Text className="text-xs text-muted-foreground">
          {t('settings.payments.fees.loadFailed')}
        </Text>
      ) : fees.data ? (
        <SellerFeeTermsCard view={fees.data} />
      ) : null}
      <SellerTermsLink />
      <SellerInformationLink />
      <FaircoinCard settings={data} />
      <PaymentsPanel settings={data} fees={fees.data} />
    </View>
  );
}

/**
 * Whether a state's action STARTS payout setup (and so waits on the fee terms),
 * rather than managing a running account. A Record, so a new state fails `tsc`
 * here instead of silently skipping the fee step.
 */
const STARTS_SETUP: Record<ProviderOnboardingState, boolean> = {
  not_connected: true,
  action_required: true,
  under_review: false,
  ready: false,
  restricted: false,
  disabled: false,
};

/**
 * Copy per state, as KEYS: this map is evaluated at import, before the locale
 * store has rehydrated. Whether a state offers an action is the fact it
 * carries — two of the six deliberately do not.
 */
const STATE_COPY: Record<
  ProviderOnboardingState,
  { headingKey: string; bodyKey: string; actionKey?: string }
> = {
  not_connected: {
    headingKey: 'settings.payments.states.notConnected.heading',
    bodyKey: 'settings.payments.states.notConnected.body',
    actionKey: 'settings.payments.states.notConnected.action',
  },
  action_required: {
    headingKey: 'settings.payments.states.actionRequired.heading',
    bodyKey: 'settings.payments.states.actionRequired.body',
    actionKey: 'settings.payments.states.actionRequired.action',
  },
  under_review: {
    headingKey: 'settings.payments.states.underReview.heading',
    bodyKey: 'settings.payments.states.underReview.body',
  },
  ready: {
    headingKey: 'settings.payments.states.ready.heading',
    bodyKey: 'settings.payments.states.ready.body',
    actionKey: 'settings.payments.states.ready.action',
  },
  restricted: {
    headingKey: 'settings.payments.states.restricted.heading',
    bodyKey: 'settings.payments.states.restricted.body',
    actionKey: 'settings.payments.states.restricted.action',
  },
  disabled: {
    headingKey: 'settings.payments.states.disabled.heading',
    bodyKey: 'settings.payments.states.disabled.body',
  },
};

/** The seller's FairCoin half; the receiving account is the signed-in seller themself. */
function FaircoinCard({ settings }: { settings: SellerPaymentSettings }) {
  const { t } = useTranslation();
  const { user } = useOxy();
  const [opening, setOpening] = useState(false);
  const createLink = useCreateSellerFaircoinLink();
  const refresh = useRefreshSellerPaymentSettings();
  const armReturn = useRefreshOnReturn(refresh);
  const { faircoin } = settings;
  const ownName =
    user?.name?.displayName?.trim() || (user?.username ? `@${user.username}` : undefined);

  async function confirmInPeable(): Promise<void> {
    try {
      setOpening(true);
      const link = await createLink.mutateAsync();
      // The card onboarding's pattern: the SYSTEM browser on native, a new tab
      // on web — where the open returns at once, so the re-read is also armed
      // for the moment this tab is active again.
      armReturn();
      await WebBrowser.openBrowserAsync(link.url);
      await refresh();
    } catch {
      toast.error(t('settings.payments.confirmOpenFailed'));
    } finally {
      setOpening(false);
    }
  }

  return (
    <View
      className={`rounded-2xl border p-4 ${faircoin.payable ? 'border-primary' : 'border-border'} bg-card`}
    >
      <FaircoinSellerPayments
        faircoin={faircoin}
        audience="self"
        receivingAccountName={ownName}
        onboardingAvailable={settings.onboardingAvailable}
        onConfirm={confirmInPeable}
        busy={createLink.isPending || opening}
      />
    </View>
  );
}

function PaymentsPanel({
  settings,
  fees,
}: {
  settings: SellerPaymentSettings;
  fees: SellerFeeScheduleView | undefined;
}) {
  const { account, onboardingAvailable } = settings;
  const { t, locale } = useTranslation();
  const [opening, setOpening] = useState(false);
  const [country, setCountry] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const createLink = useCreateSellerOnboardingLink();
  const refresh = useRefreshSellerPaymentSettings();

  const copy = STATE_COPY[account.onboardingState];
  const needsCountry = account.country === undefined;
  const chosenCountry = country.trim().toUpperCase();
  const countryValid = /^[A-Z]{2}$/.test(chosenCountry);
  const deadline =
    account.requirements.currentDeadline === undefined
      ? null
      : formatDate(account.requirements.currentDeadline, locale);
  const outstanding = account.requirements.currentlyDue + account.requirements.pastDue;
  const waitsOnFeeTerms = STARTS_SETUP[account.onboardingState] && isFeeTermsPending(fees);

  async function startOnboarding(): Promise<void> {
    try {
      setOpening(true);
      const link = await createLink.mutateAsync({
        ...(needsCountry ? { country: chosenCountry } : {}),
        ...(acceptedTerms ? { acceptTerms: true as const } : {}),
      });
      await WebBrowser.openBrowserAsync(link.url);
      await refresh();
    } catch {
      toast.error(t('settings.payments.openFailed'));
    } finally {
      setOpening(false);
    }
  }

  return (
    <View className="gap-4">
      <View className="rounded-2xl border border-border bg-card p-4">
        <Text className="text-sm font-semibold text-foreground">{t(copy.headingKey)}</Text>
        <Text className="mt-1 text-xs text-muted-foreground">{t(copy.bodyKey)}</Text>

        {copy.actionKey !== undefined && onboardingAvailable && needsCountry ? (
          <View className="mt-4">
            <Field label={t('settings.payments.countryLabel')}>
              <TextFieldInput
                label={t('settings.payments.countryLabel')}
                value={country}
                onValueChange={setCountry}
                autoCapitalize="characters"
                maxLength={2}
              />
            </Field>
            <Text className="mt-1 text-xs text-muted-foreground">
              {countryValid
                ? formatRegionName(chosenCountry, locale)
                : t('settings.payments.countryHint')}
            </Text>
          </View>
        ) : null}

        {copy.actionKey !== undefined && onboardingAvailable ? (
          <SellerTermsAcceptance
            terms={settings.terms}
            accepted={acceptedTerms}
            onAcceptedChange={setAcceptedTerms}
            reaccepting={!needsCountry}
          />
        ) : null}

        {copy.actionKey !== undefined && onboardingAvailable ? (
          <Button
            tone="accent"
            onPress={startOnboarding}
            loading={createLink.isPending || opening}
            disabled={
              (needsCountry && !countryValid) ||
              waitsOnFeeTerms ||
              (!settings.terms.accepted && !acceptedTerms)
            }
            style={{ marginTop: 16, alignSelf: 'flex-start' }}
          >
            {t(copy.actionKey)}
          </Button>
        ) : null}

        {copy.actionKey !== undefined && onboardingAvailable && waitsOnFeeTerms ? (
          <Text className="mt-2 text-xs text-muted-foreground">
            {t('settings.payments.fees.acceptBeforeSetup')}
          </Text>
        ) : null}

        {onboardingAvailable ? null : (
          <Text className="mt-3 text-xs text-muted-foreground">
            {t('settings.payments.onboardingUnavailable')}
          </Text>
        )}
      </View>

      {outstanding > 0 || account.requirements.pendingVerification > 0 ? (
        <View className="rounded-2xl border border-border bg-card p-4">
          <Text className="mb-2 text-sm font-semibold text-foreground">
            {t('settings.payments.outstandingTitle')}
          </Text>
          {outstanding > 0 ? (
            <Row
              label={t('settings.payments.neededNow')}
              value={t('settings.payments.itemCount', { count: outstanding })}
            />
          ) : null}
          {account.requirements.pendingVerification > 0 ? (
            <Row
              label={t('settings.payments.beingReviewed')}
              value={t('settings.payments.itemCount', {
                count: account.requirements.pendingVerification,
              })}
            />
          ) : null}
          {deadline === null ? null : <Row label={t('settings.payments.dueBy')} value={deadline} />}
          <Text className="mt-3 text-xs text-muted-foreground">
            {t('settings.payments.requirementsNote')}
          </Text>
        </View>
      ) : null}

      {account.payoutCurrency !== undefined || account.country !== undefined ? (
        <View className="rounded-2xl border border-border bg-card p-4">
          <Text className="mb-2 text-sm font-semibold text-foreground">
            {t('settings.payments.payoutsTitle')}
          </Text>
          {account.payoutCurrency === undefined ? null : (
            <Row label={t('settings.payments.paidOutIn')} value={account.payoutCurrency} />
          )}
          {account.country === undefined ? null : (
            <Row label={t('settings.payments.registeredIn')} value={account.country} />
          )}
        </View>
      ) : null}

      {account.disabledReasonCodes.length > 0 ? (
        <View className="rounded-2xl border border-border bg-card p-4">
          <Text className="mb-2 text-sm font-semibold text-foreground">
            {t('settings.payments.reportedByPeable')}
          </Text>
          {account.disabledReasonCodes.map((code) => (
            <Text key={code} className="text-xs text-muted-foreground">
              {code}
            </Text>
          ))}
          <Text className="mt-3 text-xs text-muted-foreground">
            {t('settings.payments.quoteToSupport')}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row items-center justify-between py-1.5">
      <Text className="text-sm text-muted-foreground">{label}</Text>
      <Text className="text-sm text-foreground">{value}</Text>
    </View>
  );
}
