import { useState } from 'react';
import { View } from 'react-native';
import { Button } from '@oxy.so/bloom/button';
import { Checkbox } from '@oxy.so/bloom/checkbox';
import { Field } from '@oxy.so/bloom/field';
import { TextFieldInput } from '@oxy.so/bloom/text-field';
import type {
  TraderProfileDTO,
  TraderProfileInput,
  TraderVerificationStatus,
} from '@mercaria/shared-types';
import { Text, formatDate } from '@mercaria/ui';
import { useTranslation } from '@/lib/i18n';
import { useSaveTraderProfile, useSubmitTraderProfile } from '@/lib/hooks/use-seller-compliance';

/** The words for each verification status, as KEYS in a `Record` over the closed set. */
const STATUS_KEYS: Readonly<Record<TraderVerificationStatus, string>> = {
  draft: 'sellerCompliance.trader.status.draft',
  pending: 'sellerCompliance.trader.status.pending',
  verified: 'sellerCompliance.trader.status.verified',
  correction_requested: 'sellerCompliance.trader.status.correctionRequested',
  suspended: 'sellerCompliance.trader.status.suspended',
};

/** What the server can report as still missing. A `Record` over the closed set, as KEYS. */
type MissingField = 'productComplianceCertified' | 'register';
const MISSING_KEYS: Readonly<Record<MissingField, string>> = {
  productComplianceCertified: 'sellerCompliance.trader.missing.productComplianceCertified',
  register: 'sellerCompliance.trader.missing.register',
};

/** The server's list is `string[]`; only the two members it can produce are named to the seller. */
function isMissingField(field: string): field is MissingField {
  return field in MISSING_KEYS;
}

interface FormState {
  legalName: string;
  tradeName: string;
  line1: string;
  line2: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
  phone: string;
  email: string;
  idDocumentRef: string;
  noRegister: boolean;
  registerName: string;
  registerNumber: string;
  certified: boolean;
}

function initialState(trader: TraderProfileDTO | undefined): FormState {
  return {
    legalName: trader?.legalName ?? '',
    tradeName: trader?.tradeName ?? '',
    line1: trader?.address.line1 ?? '',
    line2: trader?.address.line2 ?? '',
    city: trader?.address.city ?? '',
    region: trader?.address.region ?? '',
    postalCode: trader?.address.postalCode ?? '',
    country: trader?.address.country ?? '',
    phone: trader?.phone ?? '',
    email: trader?.email ?? '',
    idDocumentRef: trader?.idDocumentRef ?? '',
    noRegister: trader ? trader.register.none : false,
    registerName: trader && !trader.register.none ? trader.register.name : '',
    registerNumber: trader && !trader.register.none ? trader.register.number : '',
    certified: trader?.productComplianceCertifiedAt !== undefined,
  };
}

function toInput(form: FormState): TraderProfileInput | null {
  const required = [
    form.legalName,
    form.line1,
    form.city,
    form.postalCode,
    form.phone,
    form.email,
    form.idDocumentRef,
  ];
  if (required.some((value) => value.trim().length === 0) || form.country.trim().length !== 2) {
    return null;
  }
  const register = form.noRegister
    ? ({ none: true } as const)
    : form.registerName.trim() && form.registerNumber.trim()
      ? ({
          none: false,
          name: form.registerName.trim(),
          number: form.registerNumber.trim(),
        } as const)
      : null;
  if (register === null) return null;
  return {
    legalName: form.legalName.trim(),
    ...(form.tradeName.trim() ? { tradeName: form.tradeName.trim() } : {}),
    address: {
      line1: form.line1.trim(),
      ...(form.line2.trim() ? { line2: form.line2.trim() } : {}),
      city: form.city.trim(),
      ...(form.region.trim() ? { region: form.region.trim() } : {}),
      postalCode: form.postalCode.trim(),
      country: form.country.trim().toUpperCase(),
    },
    phone: form.phone.trim(),
    email: form.email.trim(),
    idDocumentRef: form.idDocumentRef.trim(),
    register,
    productComplianceCertified: form.certified,
  };
}

/**
 * The trader's own details (DSA Art. 30(1)): what Mercaria collects and verifies before
 * a trader may sell to consumers, and what buyers are then shown on the listing.
 *
 * The identification document is a REFERENCE (an Oxy file id or an eID reference), never
 * an upload: Mercaria records that one exists and what verification concluded.
 */
export function TraderProfileForm({ trader }: { trader: TraderProfileDTO | undefined }) {
  const { t, locale } = useTranslation();
  const save = useSaveTraderProfile();
  const submit = useSubmitTraderProfile();
  const [form, setForm] = useState<FormState>(() => initialState(trader));
  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));
  const input = toInput(form);
  const status = trader?.status ?? 'draft';
  const due = trader?.correctionDueAt ? formatDate(trader.correctionDueAt, locale) : null;

  const text = (key: keyof FormState, labelKey: string) => (
    <Field label={t(labelKey)}>
      <TextFieldInput
        label={t(labelKey)}
        placeholder={null}
        value={String(form[key])}
        onValueChange={(next) => set(key, next as never)}
      />
    </Field>
  );

  return (
    <View className="gap-4 rounded-2xl border border-border p-4">
      <Text accessibilityRole="header" className="text-lg font-semibold">
        {t('sellerCompliance.trader.heading')}
      </Text>
      <Text className="text-sm text-muted-foreground">{t('sellerCompliance.trader.intro')}</Text>
      <Text className="text-sm font-medium">
        {t('sellerCompliance.trader.statusLabel', { status: t(STATUS_KEYS[status]) })}
      </Text>
      {status === 'correction_requested' && due ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t('sellerCompliance.trader.correctionDue', { date: due })}
        </Text>
      ) : null}
      {status === 'suspended' ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t('sellerCompliance.trader.suspendedNotice')}
        </Text>
      ) : null}

      {text('legalName', 'sellerCompliance.trader.field.legalName')}
      {text('tradeName', 'sellerCompliance.trader.field.tradeName')}
      {text('line1', 'sellerCompliance.trader.field.addressLine1')}
      {text('line2', 'sellerCompliance.trader.field.addressLine2')}
      {text('city', 'sellerCompliance.trader.field.city')}
      {text('region', 'sellerCompliance.trader.field.region')}
      {text('postalCode', 'sellerCompliance.trader.field.postalCode')}
      {text('country', 'sellerCompliance.trader.field.country')}
      {text('phone', 'sellerCompliance.trader.field.phone')}
      {text('email', 'sellerCompliance.trader.field.email')}
      {text('idDocumentRef', 'sellerCompliance.trader.field.idDocumentRef')}

      <Checkbox
        checked={form.noRegister}
        label={t('sellerCompliance.trader.noRegister')}
        onCheckedChange={(checked) => set('noRegister', checked)}
      />
      {form.noRegister ? null : (
        <>
          {text('registerName', 'sellerCompliance.trader.field.registerName')}
          {text('registerNumber', 'sellerCompliance.trader.field.registerNumber')}
        </>
      )}

      <Checkbox
        checked={form.certified}
        label={t('sellerCompliance.trader.certify')}
        onCheckedChange={(checked) => set('certified', checked)}
      />

      {trader && trader.missing.length > 0 ? (
        <View className="gap-1">
          <Text className="text-sm font-medium">{t('sellerCompliance.trader.missingHeading')}</Text>
          {trader.missing.filter(isMissingField).map((field) => (
            <Text key={field} className="text-sm text-muted-foreground">
              {t(MISSING_KEYS[field])}
            </Text>
          ))}
        </View>
      ) : null}

      {save.isError ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t('sellerCompliance.trader.saveFailed')}
        </Text>
      ) : null}
      {submit.isError ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t('sellerCompliance.trader.submitFailed')}
        </Text>
      ) : null}
      {save.isSuccess ? (
        <Text accessibilityRole="text" className="text-sm text-muted-foreground">
          {t('sellerCompliance.trader.saved')}
        </Text>
      ) : null}

      <View className="flex-row flex-wrap gap-3">
        <Button
          appearance="subtle"
          tone="neutral"
          disabled={input === null}
          loading={save.isPending}
          onPress={() => input && save.mutate(input)}
        >
          {t('sellerCompliance.trader.save')}
        </Button>
        <Button
          tone="accent"
          disabled={
            input === null ||
            !form.certified ||
            status === 'suspended' ||
            status === 'pending' ||
            status === 'verified'
          }
          loading={submit.isPending}
          onPress={() => {
            if (!input) return;
            // Save what is on screen first, so a submit never verifies yesterday's details.
            save.mutate(input, { onSuccess: () => submit.mutate() });
          }}
        >
          {t('sellerCompliance.trader.submit')}
        </Button>
      </View>
    </View>
  );
}
