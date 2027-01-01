import { View } from 'react-native';
import type { Dac7TaxProfileDTO } from '@mercaria/shared-types';
import { Text } from '@mercaria/ui';
import { useTranslation } from '@/lib/i18n';

/**
 * What Mercaria has on file, as the seller sees it: the TIN and the financial account
 * MASKED (the server never returns them in full), and a date of birth as a yes, not
 * a date. This is also the identity half of "your copy of what we report".
 */
export function ProfileSummary({ profile }: { profile: Dac7TaxProfileDTO }) {
  const { t } = useTranslation();
  const lines = [
    t(profile.sellerKind === 'individual' ? 'dac7.form.kind.individual' : 'dac7.form.kind.entity'),
    t('dac7.profile.tin', { masked: profile.tinMasked, country: profile.tinCountry }),
    ...(profile.vatNumber ? [t('dac7.profile.vat', { value: profile.vatNumber })] : []),
    ...(profile.dateOfBirthProvided ? [t('dac7.profile.dateOfBirthProvided')] : []),
    ...(profile.businessRegistrationNumber
      ? [t('dac7.profile.registration', { value: profile.businessRegistrationNumber })]
      : []),
    t('dac7.profile.address', {
      line1: profile.address.line1,
      city: profile.address.city,
      postalCode: profile.address.postalCode,
      country: profile.address.country,
    }),
    t('dac7.profile.account', { masked: profile.financialAccountMasked }),
  ];
  return (
    <View className="gap-1">
      {lines.map((line) => (
        <Text key={line} className="text-sm">
          {line}
        </Text>
      ))}
    </View>
  );
}
