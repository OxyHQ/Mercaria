import { useState } from 'react';
import { View } from 'react-native';
import { Button } from '@oxy.so/bloom/button';
import { Field } from '@oxy.so/bloom/field';
import { TextFieldInput } from '@oxy.so/bloom/text-field';
import { Textarea } from '@oxy.so/bloom/textarea';
import { Loading } from '@oxy.so/bloom/loading';
import type { ListingTraderSafetyDTO, ListingTraderSafetyInput } from '@mercaria/shared-types';
import { Text } from '@mercaria/ui';
import { useTranslation } from '@/lib/i18n';
import { useListingSafety, useSaveListingSafety } from '@/lib/hooks/use-seller-compliance';

/** Product-safety facts for ONE listing (DSA Art. 31(1)(b); GPSR), shown to buyers on the listing. */
export function ListingSafetyForm({ listingId }: { listingId: string }) {
  const { data, isPending } = useListingSafety(listingId);
  if (isPending) return <Loading variant="inline" size="sm" />;
  // Keyed on the saved row so the fields reset to what the server now holds.
  return (
    <SafetyFields
      key={`${listingId}:${data?.updatedAt ?? 'new'}`}
      listingId={listingId}
      saved={data}
    />
  );
}

function SafetyFields({
  listingId,
  saved,
}: {
  listingId: string;
  saved: ListingTraderSafetyDTO | null | undefined;
}) {
  const { t } = useTranslation();
  const save = useSaveListingSafety(listingId);
  const [manufacturerName, setManufacturerName] = useState(saved?.manufacturerName ?? '');
  const [manufacturerContact, setManufacturerContact] = useState(saved?.manufacturerContact ?? '');
  const [euResponsiblePerson, setEuResponsiblePerson] = useState(saved?.euResponsiblePerson ?? '');
  const [warnings, setWarnings] = useState(saved?.warnings ?? '');
  const [safetyInformation, setSafetyInformation] = useState(saved?.safetyInformation ?? '');
  const [identifiers, setIdentifiers] = useState(saved?.productIdentifiers.join(', ') ?? '');

  const productIdentifiers = identifiers
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
  const valid =
    manufacturerName.trim().length > 0 &&
    manufacturerContact.trim().length > 0 &&
    productIdentifiers.length > 0;

  const submit = () => {
    const body: ListingTraderSafetyInput = {
      manufacturerName: manufacturerName.trim(),
      manufacturerContact: manufacturerContact.trim(),
      ...(euResponsiblePerson.trim() ? { euResponsiblePerson: euResponsiblePerson.trim() } : {}),
      ...(warnings.trim() ? { warnings: warnings.trim() } : {}),
      ...(safetyInformation.trim() ? { safetyInformation: safetyInformation.trim() } : {}),
      productIdentifiers,
    };
    save.mutate(body);
  };

  return (
    <View className="gap-4">
      <Field label={t('sellerCompliance.safety.field.manufacturerName')}>
        <TextFieldInput
          label={t('sellerCompliance.safety.field.manufacturerName')}
          placeholder={null}
          value={manufacturerName}
          onValueChange={setManufacturerName}
        />
      </Field>
      <Field label={t('sellerCompliance.safety.field.manufacturerContact')}>
        <TextFieldInput
          label={t('sellerCompliance.safety.field.manufacturerContact')}
          placeholder={null}
          value={manufacturerContact}
          onValueChange={setManufacturerContact}
        />
      </Field>
      <Field label={t('sellerCompliance.safety.field.euResponsiblePerson')}>
        <TextFieldInput
          label={t('sellerCompliance.safety.field.euResponsiblePerson')}
          placeholder={null}
          value={euResponsiblePerson}
          onValueChange={setEuResponsiblePerson}
        />
      </Field>
      <Field label={t('sellerCompliance.safety.field.warnings')}>
        <Textarea rows={3} autoResize value={warnings} onValueChange={setWarnings} />
      </Field>
      <Field label={t('sellerCompliance.safety.field.safetyInformation')}>
        <Textarea
          rows={3}
          autoResize
          value={safetyInformation}
          onValueChange={setSafetyInformation}
        />
      </Field>
      <Field label={t('sellerCompliance.safety.field.identifiers')}>
        <TextFieldInput
          label={t('sellerCompliance.safety.field.identifiers')}
          placeholder={null}
          value={identifiers}
          onValueChange={setIdentifiers}
        />
      </Field>
      {save.isError ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t('sellerCompliance.safety.saveFailed')}
        </Text>
      ) : null}
      {save.isSuccess ? (
        <Text accessibilityRole="text" className="text-sm text-muted-foreground">
          {t('sellerCompliance.safety.saved')}
        </Text>
      ) : null}
      <Button
        tone="accent"
        disabled={!valid}
        loading={save.isPending}
        onPress={submit}
        style={{ alignSelf: 'flex-start' }}
      >
        {t('sellerCompliance.safety.save')}
      </Button>
    </View>
  );
}
