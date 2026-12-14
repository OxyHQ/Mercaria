import { Platform, View } from 'react-native';
import { Text } from '@mercaria/ui';
import { useTranslation } from '@/lib/i18n';

/**
 * The questions the home page answers about Mercaria, in reading order. KEYS,
 * not sentences, for the reason `Footer`'s link list gives.
 *
 * The English copy is also what the Worker serves before this app mounts
 * (`public/_seo.js`), so a reader without JavaScript and a reader with it get the
 * same text; `lib/__tests__/web-routes.test.ts` fails when the two differ.
 */
const ABOUT_SECTIONS = [
  { questionKey: 'home.about.what.question', answerKey: 'home.about.what.answer' },
  { questionKey: 'home.about.who.question', answerKey: 'home.about.who.answer' },
  { questionKey: 'home.about.buying.question', answerKey: 'home.about.buying.answer' },
  { questionKey: 'home.about.selling.question', answerKey: 'home.about.selling.answer' },
  { questionKey: 'home.about.merchants.question', answerKey: 'home.about.merchants.answer' },
  { questionKey: 'home.about.platforms.question', answerKey: 'home.about.platforms.answer' },
  { questionKey: 'home.about.account.question', answerKey: 'home.about.account.answer' },
  { questionKey: 'home.about.source.question', answerKey: 'home.about.source.answer' },
] as const;

/** The "What is Mercaria?" section under the home feed. Web only. */
export function AboutMercaria() {
  const { t } = useTranslation();
  if (Platform.OS !== 'web') return null;

  return (
    <View className="mt-8 gap-6 px-6">
      {ABOUT_SECTIONS.map((section) => (
        <View key={section.questionKey} className="max-w-3xl gap-2">
          <Text role="heading" aria-level={2} className="text-base font-semibold text-foreground">
            {t(section.questionKey)}
          </Text>
          <Text className="text-sm text-muted-foreground">{t(section.answerKey)}</Text>
        </View>
      ))}
    </View>
  );
}
