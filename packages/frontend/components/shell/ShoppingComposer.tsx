import {
  type ComponentRef,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useWindowDimensions, type TextInput } from 'react-native';
import { useAskGemie } from '@gemies/sdk/ask';
import { useOxy } from '@oxy.so/services/ui/client';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ChatComposer } from '@oxy.so/bloom/chat-composer';
import { PageFooter } from '@oxy.so/bloom/page-footer';
import Animated, {
  Easing,
  FadeInDown,
  ReduceMotion,
  useAnimatedStyle,
  withTiming,
} from 'react-native-reanimated';
import { ArrowRight } from 'lucide-react-native';
import { toBloomIcon } from '@mercaria/ui';
import { useTranslation } from '@/lib/i18n';
import { useFeed } from '@/lib/hooks/use-feed';
import { usePrefersReducedMotion } from '@oxy.so/bloom/hooks';

/** The space (px) between the floating composer and the bottom edge it rests above. */
const FOOTER_GAP = 28;
/** Below this window width (px) the bar gives up padding and type size to the prompt. */
const COMPACT_BELOW = 420;

const ARRIVAL = FadeInDown.duration(200)
  .easing(Easing.bezier(0.2, 0, 0, 1))
  .reduceMotion(ReduceMotion.System);

const DraftContext = createContext<{
  query: string;
  setQuery: (value: string) => void;
} | null>(null);

/** The home field and its floating continuation edit the same draft. */
export function ShoppingComposerProvider({ children }: { children: ReactNode }) {
  const { q } = useLocalSearchParams<{ q?: string }>();
  const routeQuery = typeof q === 'string' ? q : '';
  const [query, setQuery] = useState(routeQuery);
  useEffect(() => {
    setQuery(routeQuery);
  }, [routeQuery]);
  const value = useMemo(() => ({ query, setQuery }), [query]);
  return <DraftContext.Provider value={value}>{children}</DraftContext.Provider>;
}

/**
 * Bloom owns the input, autosizing, keyboard suggestions, focus and send transitions.
 *
 * What sending does depends on who is sending:
 *
 * - Signed in, it asks Alia in her one sheet (`components/alia/MercariaAskProvider.tsx`)
 *   with the words as the first turn. That is a paid, per-person conversation, so it
 *   needs an account (Alia ADR 0020).
 * - Signed out, it runs the catalogue search: `/search?q=…`. Browsing and searching
 *   never require an account, and `ask` would answer a signed-out send by opening
 *   Oxy's sign-in, which is the wrong answer to "find me a jacket".
 */
export function ShoppingComposer({ inline = false }: { inline?: boolean }) {
  const { t } = useTranslation();
  const { ask } = useAskGemie();
  const router = useRouter();
  const { canUsePrivateApi } = useOxy();
  const draft = useContext(DraftContext);
  if (!draft) throw new Error('ShoppingComposer requires ShoppingComposerProvider');
  const { query, setQuery } = draft;
  const [focused, setFocused] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const feed = useFeed();
  const reducedMotion = usePrefersReducedMotion();
  // At 360px the prompt ("What are you shopping for today?") is a few pixels
  // wider than the field, so it wrapped onto a second line and doubled the bar.
  const compact = useWindowDimensions().width < COMPACT_BELOW;
  const expansion = useAnimatedStyle(
    () => ({
      maxWidth: reducedMotion
        ? inline
          ? 600
          : focused
            ? 600
            : 512
        : withTiming(inline ? 600 : focused ? 600 : 512, {
            duration: 320,
            easing: Easing.bezier(0.2, 0, 0, 1),
          }),
    }),
    [focused, reducedMotion, inline],
  );

  const suggestions = useMemo(() => {
    if (!focused) return [];
    const pills = feed.data?.sections.find((section) => section.kind === 'category-pills');
    if (pills?.kind !== 'category-pills') return [];
    return pills.pills
      .filter((pill) => pill.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
      .slice(0, 5)
      .map((pill) => ({ id: pill.id, label: pill.name }));
  }, [feed.data, focused, query]);

  const submit = useCallback(
    (value: string) => {
      const term = value.trim();
      if (!term) {
        inputRef.current?.focus();
        return;
      }
      setFocused(false);
      inputRef.current?.blur();
      if (!canUsePrivateApi) {
        // The route, not the field, carries the query from here: the draft
        // provider re-reads `q` when the search screen mounts.
        router.push({ pathname: '/search', params: { q: term } });
        return;
      }
      ask(undefined, { text: term });
      setQuery('');
    },
    [ask, canUsePrivateApi, router, setQuery],
  );

  const composer = (
    <Animated.View entering={ARRIVAL} className="w-full self-center" style={expansion}>
      <ChatComposer
        testID="shopping-composer"
        inputRef={inputRef}
        accessibilityLabel={t('search.box.label')}
        labels={{ input: t('search.box.label'), send: t('search.box.label') }}
        placeholder={t('search.box.placeholder')}
        value={query}
        onValueChange={(value) => {
          setQuery(value);
          setActiveIndex(-1);
        }}
        onSend={submit}
        canSend={Boolean(query.trim())}
        maxLines={4}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onEscape={() => {
          setFocused(false);
          inputRef.current?.blur();
        }}
        suggestions={suggestions}
        suggestionKind="command"
        activeIndex={activeIndex}
        onActiveIndexChange={setActiveIndex}
        onSelectSuggestion={(suggestion) => submit(suggestion.label)}
        sendIcon={toBloomIcon(ArrowRight)}
        inputStyle={{ fontSize: compact ? 15 : 16, lineHeight: 24 }}
        barStyle={{
          minHeight: 64,
          borderRadius: 32,
          paddingLeft: compact ? 16 : 20,
          paddingRight: compact ? 8 : 12,
          paddingTop: 12,
          paddingBottom: 12,
          boxShadow: '0 8px 40px rgba(0, 0, 0, 0.12)',
        }}
      />
    </Animated.View>
  );
  return inline ? (
    composer
  ) : (
    <PageFooter
      position="document"
      scrim="none"
      safeArea
      testID="shopping-composer-footer"
      // The gap under the bar is the ROW's padding, not the footer's own:
      // Bloom publishes the row's measured height as the clearance the page
      // reserves at its end (`ComposerClearance`). Padding set on the outer
      // `style` is not in that measurement, so the page reserved less room than
      // the bar occupies and the bar sat over the end of it.
      contentContainerStyle={{ paddingBottom: FOOTER_GAP }}
    >
      {composer}
    </PageFooter>
  );
}
