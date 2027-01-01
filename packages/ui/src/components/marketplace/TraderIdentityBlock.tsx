import { View } from 'react-native';
import type { ListingTraderSafetyInput, PublicTraderIdentity } from '@mercaria/shared-types';
import { Text } from '../ui/text';
import { useSharedUiTranslation } from '../../i18n/ui-translation';
import { TRADER_IDENTITY_KEYS } from '../../lib/seller-type-labels';

export interface TraderIdentityBlockProps {
  trader: PublicTraderIdentity;
  /** The trader's product-safety facts for this listing, when they supplied them. */
  safety?: ListingTraderSafetyInput;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View className="gap-space-2">
      <Text className="text-shop-captionMedium text-text-secondary">{label}</Text>
      <Text className="text-shop-bodySmall text-text">{value}</Text>
    </View>
  );
}

/**
 * Who the trader is, and what they say about the product's safety (DSA Art. 31;
 * GPSR): on the listing, so a buyer needs no second click.
 *
 * Renders only what exists: an absent trade name, responsible person or warning
 * leaves no empty row. A trader with no register shows that explicitly — "not
 * entered in a trade register" is a declaration Art. 30 asks for, not a gap.
 */
export function TraderIdentityBlock({ trader, safety }: TraderIdentityBlockProps) {
  const t = useSharedUiTranslation();
  const address = [
    trader.address.line1,
    trader.address.line2,
    `${trader.address.postalCode} ${trader.address.city}`,
    trader.address.region,
    trader.address.country,
  ]
    .filter((part): part is string => part !== undefined && part.trim().length > 0)
    .join(', ');

  return (
    <View testID="trader-identity" className="gap-space-12">
      <Text accessibilityRole="header" className="text-shop-sectionTitle text-text">
        {t(TRADER_IDENTITY_KEYS.heading)}
      </Text>
      <Row label={t(TRADER_IDENTITY_KEYS.legalName)} value={trader.legalName} />
      {trader.tradeName ? (
        <Row label={t(TRADER_IDENTITY_KEYS.tradeName)} value={trader.tradeName} />
      ) : null}
      <Row label={t(TRADER_IDENTITY_KEYS.address)} value={address} />
      <Row label={t(TRADER_IDENTITY_KEYS.phone)} value={trader.phone} />
      <Row label={t(TRADER_IDENTITY_KEYS.email)} value={trader.email} />
      <Row
        label={t(TRADER_IDENTITY_KEYS.register)}
        value={
          trader.register.none
            ? t(TRADER_IDENTITY_KEYS.noRegister)
            : t(TRADER_IDENTITY_KEYS.registerEntry, {
                registerName: trader.register.name,
                registerNumber: trader.register.number,
              })
        }
      />
      {safety ? (
        <View className="gap-space-12">
          <Text accessibilityRole="header" className="text-shop-bodyTitle text-text">
            {t(TRADER_IDENTITY_KEYS.safetyHeading)}
          </Text>
          <Row label={t(TRADER_IDENTITY_KEYS.manufacturer)} value={safety.manufacturerName} />
          <Row
            label={t(TRADER_IDENTITY_KEYS.manufacturerContact)}
            value={safety.manufacturerContact}
          />
          {safety.euResponsiblePerson ? (
            <Row
              label={t(TRADER_IDENTITY_KEYS.euResponsiblePerson)}
              value={safety.euResponsiblePerson}
            />
          ) : null}
          {safety.warnings ? (
            <Row label={t(TRADER_IDENTITY_KEYS.warnings)} value={safety.warnings} />
          ) : null}
          {safety.safetyInformation ? (
            <Row
              label={t(TRADER_IDENTITY_KEYS.safetyInformation)}
              value={safety.safetyInformation}
            />
          ) : null}
          <Row
            label={t(TRADER_IDENTITY_KEYS.identifiers)}
            value={safety.productIdentifiers.join(', ')}
          />
        </View>
      ) : null}
    </View>
  );
}
