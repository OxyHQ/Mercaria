import { useState } from 'react';
import { View } from 'react-native';
import { Button } from '@oxy.so/bloom/button';
import { Field } from '@oxy.so/bloom/field';
import { TextFieldInput } from '@oxy.so/bloom/text-field';
import { Textarea } from '@oxy.so/bloom/textarea';
import { toast } from '@oxy.so/bloom/toast';
import { Text } from '@mercaria/ui';
import { useTranslation } from '@/lib/i18n';
import { useListingSafety, useSaveListingSafety } from '@/lib/hooks/use-compliance';
import {
  invalidSafetyFields,
  safetyFormFromDto,
  toSafetyInput,
  type SafetyFormField,
  type SafetyFormState,
} from '@/lib/trader-form';
import type { ListingTraderSafetyDTO } from '@mercaria/shared-types';

/**
 * A trader's product-safety facts for one listing (DSA Art. 31; Regulation (EU)
 * 2023/988): manufacturer, the EU responsible person, warnings, safety information
 * and product identifiers. Buyers see them on the listing.
 *
 * Loaded with a GET whose 404 is "nothing recorded yet" (the hook answers `null`),
 * and saved with a PUT. Reading needs `products:read` and writing `products:write`,
 * like the rest of the product screen; a member who cannot write sees the values
 * read-only.
 */
export function ProductSafety({
  storeId,
  listingId,
  canWrite,
}: {
  storeId: string;
  listingId: string;
  canWrite: boolean;
}) {
  const { t } = useTranslation();
  const { data, isPending, isError } = useListingSafety(storeId, listingId);

  return (
    <View
      testID="merchant-product-safety"
      className="gap-4 rounded-xl border border-border bg-white p-4 dark:bg-surface"
    >
      <Text className="text-sm font-semibold text-foreground">{t('products.safety.heading')}</Text>
      <Text className="text-xs text-muted-foreground">{t('products.safety.description')}</Text>
      {isPending ? (
        <Text className="text-sm text-muted-foreground">{t('common.loading')}</Text>
      ) : isError || data === undefined ? (
        <Text className="text-sm text-muted-foreground">{t('products.safety.loadFailed')}</Text>
      ) : (
        <SafetyForm
          // A different saved record is a different form: re-seed rather than patching state.
          key={data?.updatedAt ?? 'new'}
          storeId={storeId}
          listingId={listingId}
          saved={data}
          canWrite={canWrite}
        />
      )}
    </View>
  );
}

const ERROR_KEYS: Readonly<Record<SafetyFormField, string>> = {
  manufacturerName: 'settings.trader.errors.required',
  manufacturerContact: 'settings.trader.errors.required',
  identifiers: 'products.safety.identifiersRequired',
};

function SafetyForm({
  storeId,
  listingId,
  saved,
  canWrite,
}: {
  storeId: string;
  listingId: string;
  saved: ListingTraderSafetyDTO | null;
  canWrite: boolean;
}) {
  const { t } = useTranslation();
  const save = useSaveListingSafety(storeId, listingId);
  const [state, setState] = useState<SafetyFormState>(() => safetyFormFromDto(saved));
  const [showErrors, setShowErrors] = useState(false);
  const invalid = invalidSafetyFields(state);
  const set = <K extends keyof SafetyFormState>(key: K, value: string) =>
    setState((current) => ({ ...current, [key]: value }));
  const errorFor = (field: SafetyFormField) =>
    showErrors && invalid.includes(field) ? t(ERROR_KEYS[field]) : undefined;

  async function onSave(): Promise<void> {
    setShowErrors(true);
    if (invalid.length > 0) return;
    try {
      await save.mutateAsync(toSafetyInput(state));
      toast.success(t('products.safety.saved'));
    } catch {
      toast.error(t('products.safety.saveFailed'));
    }
  }

  return (
    <View className="gap-4">
      <Field
        label={t('products.safety.manufacturerNameLabel')}
        error={errorFor('manufacturerName')}
      >
        <TextFieldInput
          label={t('products.safety.manufacturerNameLabel')}
          value={state.manufacturerName}
          onValueChange={(value: string) => set('manufacturerName', value)}
          editable={canWrite}
          placeholder={null}
        />
      </Field>
      <Field
        label={t('products.safety.manufacturerContactLabel')}
        error={errorFor('manufacturerContact')}
      >
        <TextFieldInput
          label={t('products.safety.manufacturerContactLabel')}
          value={state.manufacturerContact}
          onValueChange={(value: string) => set('manufacturerContact', value)}
          editable={canWrite}
          placeholder={null}
        />
      </Field>
      <Field label={t('products.safety.euResponsiblePersonLabel')}>
        <TextFieldInput
          label={t('products.safety.euResponsiblePersonLabel')}
          value={state.euResponsiblePerson}
          onValueChange={(value: string) => set('euResponsiblePerson', value)}
          editable={canWrite}
          placeholder={null}
        />
      </Field>
      <Field label={t('products.safety.warningsLabel')}>
        <Textarea
          autoResize
          value={state.warnings}
          onValueChange={(value: string) => set('warnings', value)}
          editable={canWrite}
        />
      </Field>
      <Field label={t('products.safety.safetyInformationLabel')}>
        <Textarea
          autoResize
          value={state.safetyInformation}
          onValueChange={(value: string) => set('safetyInformation', value)}
          editable={canWrite}
        />
      </Field>
      <Field label={t('products.safety.identifiersLabel')} error={errorFor('identifiers')}>
        <Textarea
          autoResize
          value={state.identifiers}
          onValueChange={(value: string) => set('identifiers', value)}
          editable={canWrite}
        />
      </Field>
      {canWrite ? (
        <Button
          tone="accent"
          loading={save.isPending}
          disabled={save.isPending}
          onPress={() => void onSave()}
          style={{ alignSelf: 'flex-start' }}
        >
          {t('products.safety.save')}
        </Button>
      ) : null}
    </View>
  );
}
