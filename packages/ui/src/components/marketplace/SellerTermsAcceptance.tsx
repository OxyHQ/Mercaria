import { Linking, Pressable, View } from 'react-native';
import { Checkbox } from '@oxy.so/bloom/checkbox';
import type { SellerTermsStatus } from '@mercaria/shared-types';
import { Text } from '../ui/text';
import { useSharedUiTranslation } from '../../i18n/ui-translation';

export interface SellerTermsAcceptanceProps {
  terms: SellerTermsStatus;
  /** Whether the seller has ticked the box on THIS screen. Never pre-ticked. */
  accepted: boolean;
  onAcceptedChange: (accepted: boolean) => void;
  /**
   * The seller already has a card account — they are being asked AGAIN, because the
   * terms changed or were never recorded (every seller who sold before ADR 0022).
   * Their card payments are paused until they accept, and the component says so.
   */
  reaccepting?: boolean;
}

/**
 * The seller's acceptance of the payment terms behind direct card charges (ADR
 * 0022 D6, Peable ADR 0015 §1): an UNTICKED box beside the three agreements it
 * covers, each one a link. The ONE rendering of this consent, for a store on the
 * dashboard and a private seller on the storefront — two copies would be two
 * descriptions of one acceptance that could drift apart.
 *
 * It renders nothing once the seller has accepted the current version, and the
 * caller sends `acceptTerms` only when the box is ticked. The version, the time
 * and the evidence are the server's, never this component's.
 */
export function SellerTermsAcceptance({
  terms,
  accepted,
  onAcceptedChange,
  reaccepting = false,
}: SellerTermsAcceptanceProps) {
  const t = useSharedUiTranslation();
  if (terms.accepted) return null;

  const links = [
    {
      key: 'merchantTerms',
      label: t('ui.sellerTerms.merchantTerms'),
      url: terms.urls.merchantTerms,
    },
    {
      key: 'privacyNotice',
      label: t('ui.sellerTerms.privacyNotice'),
      url: terms.urls.privacyNotice,
    },
    {
      key: 'connectedAccountAgreement',
      label: t('ui.sellerTerms.connectedAccountAgreement'),
      url: terms.urls.connectedAccountAgreement,
    },
  ] as const;

  return (
    <View className="mt-4 gap-2">
      {reaccepting ? (
        <Text className="text-xs text-muted-foreground">{t('ui.sellerTerms.reaccept')}</Text>
      ) : null}
      <Checkbox
        checked={accepted}
        tone="neutral"
        label={t('ui.sellerTerms.accept')}
        onCheckedChange={(checked) => onAcceptedChange(checked === true)}
      />
      <View className="flex-row flex-wrap gap-x-4 gap-y-1">
        {links.map((link) => (
          <Pressable
            key={link.key}
            accessibilityRole="link"
            onPress={() => {
              void Linking.openURL(link.url);
            }}
          >
            <Text className="text-xs text-primary underline">{link.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
