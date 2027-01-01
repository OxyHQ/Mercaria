import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Link } from 'expo-router';
import { Button } from '@oxy.so/bloom/button';
import { SELLER_LEGAL_TYPES, type SellerLegalType } from '@mercaria/shared-types';
import { Text } from '@mercaria/ui';
import { useTranslation } from '@/lib/i18n';
import { useDeclareSellerType } from '@/lib/hooks/use-seller-compliance';

/** The version of the Seller Terms the seller is shown when they declare (`/terms/sellers`). */
export const SELLER_TERMS_VERSION = '0.1';

/** Copy per choice, as KEYS: this map is evaluated at import, before the locale store rehydrates. */
const CHOICE_KEYS: Readonly<Record<SellerLegalType, { title: string; body: string }>> = {
  trader: {
    title: 'sellerCompliance.declaration.trader.title',
    body: 'sellerCompliance.declaration.trader.body',
  },
  private: {
    title: 'sellerCompliance.declaration.private.title',
    body: 'sellerCompliance.declaration.private.body',
  },
};

/**
 * "Are you a trader or a private seller?" (Omnibus Directive; DSA Art. 30).
 *
 * Shown before a seller's first listing, when their activity suggests they trade, and
 * from the seller's own information screen. The choice is explained in a sentence each
 * and is never pre-selected: a default would be a declaration the seller did not make.
 */
export function SellerDeclarationForm({
  current,
  reprompt = false,
  onDone,
}: {
  /** What the seller declared last, shown as context, never as the selection. */
  current?: SellerLegalType | null;
  reprompt?: boolean;
  onDone?: () => void;
}) {
  const { t } = useTranslation();
  const declare = useDeclareSellerType();
  const [choice, setChoice] = useState<SellerLegalType | null>(null);

  return (
    <View className="gap-4 rounded-2xl border border-border p-4">
      <Text accessibilityRole="header" className="text-lg font-semibold">
        {t('sellerCompliance.declaration.heading')}
      </Text>
      <Text className="text-sm text-muted-foreground">
        {reprompt
          ? t('sellerCompliance.declaration.reprompt')
          : t('sellerCompliance.declaration.intro')}
      </Text>
      {current ? (
        <Text className="text-sm text-muted-foreground">
          {t('sellerCompliance.declaration.current', {
            type: t(
              current === 'trader'
                ? 'sellerCompliance.type.trader'
                : 'sellerCompliance.type.private',
            ),
          })}
        </Text>
      ) : null}

      {SELLER_LEGAL_TYPES.map((type) => {
        const selected = choice === type;
        return (
          <Pressable
            key={type}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            onPress={() => setChoice(type)}
            className={`gap-1 rounded-xl border p-4 ${selected ? 'border-primary' : 'border-border'}`}
          >
            <Text className="text-base font-medium">{t(CHOICE_KEYS[type].title)}</Text>
            <Text className="text-sm text-muted-foreground">{t(CHOICE_KEYS[type].body)}</Text>
          </Pressable>
        );
      })}

      <Text className="text-xs text-muted-foreground">
        {t('sellerCompliance.declaration.regularNote')}
      </Text>
      <Link href="/terms/sellers" accessibilityRole="link" className="self-start underline">
        <Text className="text-sm text-muted-foreground">
          {t('sellerCompliance.declaration.termsLink')}
        </Text>
      </Link>

      {declare.isError ? (
        <Text accessibilityRole="alert" className="text-sm text-destructive">
          {t('sellerCompliance.declaration.saveFailed')}
        </Text>
      ) : null}
      <Button
        tone="accent"
        disabled={choice === null}
        loading={declare.isPending}
        onPress={() => {
          if (choice === null) return;
          declare.mutate(
            { sellerType: choice, termsVersion: SELLER_TERMS_VERSION },
            { onSuccess: () => onDone?.() },
          );
        }}
        style={{ alignSelf: 'flex-start' }}
      >
        {t('sellerCompliance.declaration.confirm')}
      </Button>
    </View>
  );
}
