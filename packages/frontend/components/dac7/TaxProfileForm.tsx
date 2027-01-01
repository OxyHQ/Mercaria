import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Button } from '@oxy.so/bloom/button';
import { Field } from '@oxy.so/bloom/field';
import { TextFieldInput } from '@oxy.so/bloom/text-field';
import type { Dac7SellerKind, Dac7TaxProfileDTO } from '@mercaria/shared-types';
import { Text } from '@mercaria/ui';
import { useTranslation } from '@/lib/i18n';
import { useSaveDac7Profile } from '@/lib/hooks/use-dac7';
import {
  initialTaxForm,
  validateTaxForm,
  type TaxFormField,
  type TaxFormState,
} from '@/lib/dac7/tax-form';

/** The message for each field that can be wrong. KEYS in a `Record` over the closed set. */
const ERROR_KEYS: Readonly<Record<TaxFormField, string>> = {
  tin: 'dac7.error.tin',
  tinCountry: 'dac7.error.tinCountry',
  dateOfBirth: 'dac7.error.dateOfBirth',
  businessRegistrationNumber: 'dac7.error.businessRegistrationNumber',
  line1: 'dac7.error.line1',
  city: 'dac7.error.city',
  postalCode: 'dac7.error.postalCode',
  country: 'dac7.error.country',
  financialAccountIdentifier: 'dac7.error.financialAccount',
};

const KIND_KEYS: Readonly<Record<Dac7SellerKind, string>> = {
  individual: 'dac7.form.kind.individual',
  entity: 'dac7.form.kind.entity',
};

/**
 * The DAC7 tax details a seller gives Mercaria (Council Directive (EU) 2021/514).
 *
 * The TIN and the account identifier are retyped to change them: the server returns
 * them masked, so there is nothing to prefill and nothing here can leak. They live in
 * this component's state alone, and a saved form is cleared, not kept.
 */
export function TaxProfileForm({
  profile,
  onDone,
}: {
  profile: Dac7TaxProfileDTO | null;
  onDone: () => void;
}) {
  const { t } = useTranslation();
  const save = useSaveDac7Profile();
  const [form, setForm] = useState<TaxFormState>(() => ({
    ...initialTaxForm(),
    ...(profile
      ? {
          sellerKind: profile.sellerKind,
          tinCountry: profile.tinCountry,
          vatNumber: profile.vatNumber ?? '',
          businessRegistrationNumber: profile.businessRegistrationNumber ?? '',
          line1: profile.address.line1,
          line2: profile.address.line2 ?? '',
          city: profile.address.city,
          region: profile.address.region ?? '',
          postalCode: profile.address.postalCode,
          country: profile.address.country,
        }
      : {}),
  }));
  const [errors, setErrors] = useState<readonly TaxFormField[]>([]);
  const set = <K extends keyof TaxFormState>(key: K, value: TaxFormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const text = (key: keyof TaxFormState, labelKey: string, field?: TaxFormField) => (
    <Field label={t(labelKey)}>
      <TextFieldInput
        label={t(labelKey)}
        placeholder={null}
        value={String(form[key])}
        onValueChange={(next) => set(key, next as never)}
      />
      {field && errors.includes(field) ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t(ERROR_KEYS[field])}
        </Text>
      ) : null}
    </Field>
  );

  const submit = () => {
    const result = validateTaxForm(form);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors([]);
    save.mutate(result.input, {
      onSuccess: () => {
        // The secrets are cleared with the form, not kept in memory a moment longer.
        setForm(initialTaxForm());
        onDone();
      },
    });
  };

  return (
    <View className="gap-4 rounded-2xl border border-border p-4">
      <Text accessibilityRole="header" className="text-lg font-semibold">
        {t('dac7.form.heading')}
      </Text>

      <View className="gap-2" accessibilityRole="radiogroup">
        <Text className="text-sm font-medium">{t('dac7.form.kind.label')}</Text>
        <View className="flex-row flex-wrap gap-2">
          {(['individual', 'entity'] as const).map((kind) => (
            <Pressable
              key={kind}
              accessibilityRole="radio"
              accessibilityState={{ selected: form.sellerKind === kind }}
              onPress={() => set('sellerKind', kind)}
              className={`rounded-xl border px-4 py-2 ${
                form.sellerKind === kind ? 'border-primary' : 'border-border'
              }`}
            >
              <Text className="text-sm">{t(KIND_KEYS[kind])}</Text>
            </Pressable>
          ))}
        </View>
      </View>

      {text('tin', 'dac7.form.tin', 'tin')}
      {profile ? (
        <Text className="text-xs text-muted-foreground">
          {t('dac7.form.retype', { masked: profile.tinMasked })}
        </Text>
      ) : null}
      {text('tinCountry', 'dac7.form.tinCountry', 'tinCountry')}
      {text('vatNumber', 'dac7.form.vatNumber')}

      {form.sellerKind === 'individual'
        ? text('dateOfBirth', 'dac7.form.dateOfBirth', 'dateOfBirth')
        : text(
            'businessRegistrationNumber',
            'dac7.form.businessRegistrationNumber',
            'businessRegistrationNumber',
          )}

      {text('line1', 'dac7.form.addressLine1', 'line1')}
      {text('line2', 'dac7.form.addressLine2')}
      {text('city', 'dac7.form.city', 'city')}
      {text('region', 'dac7.form.region')}
      {text('postalCode', 'dac7.form.postalCode', 'postalCode')}
      {text('country', 'dac7.form.country', 'country')}

      {text(
        'financialAccountIdentifier',
        'dac7.form.financialAccount',
        'financialAccountIdentifier',
      )}
      {profile ? (
        <Text className="text-xs text-muted-foreground">
          {t('dac7.form.retype', { masked: profile.financialAccountMasked })}
        </Text>
      ) : null}

      {save.isError ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t('dac7.form.saveFailed')}
        </Text>
      ) : null}

      <View className="flex-row flex-wrap gap-3">
        <Button tone="accent" loading={save.isPending} onPress={submit}>
          {t('dac7.form.save')}
        </Button>
        {profile ? (
          <Button appearance="subtle" tone="neutral" onPress={onDone}>
            {t('dac7.form.cancel')}
          </Button>
        ) : null}
      </View>
    </View>
  );
}
