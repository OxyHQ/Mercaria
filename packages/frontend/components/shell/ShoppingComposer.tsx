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
import { useGlobalSearchParams, useRouter } from 'expo-router';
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

/** The space (px) between the floating composer and the bottom edge it rests above (native). */
const FOOTER_GAP = 28;
/** The space (px) the docked composer keeps above and below itself in its own band. */
const DOCK_GAP_TOP = 8;
const DOCK_GAP_BOTTOM = 12;
/** Below this window width (px) the bar gives up padding and type size to the prompt. */
const COMPACT_BELOW = 420;

const ARRIVAL = FadeInDown.duration(200)
  .easing(Easing.bezier(0.2, 0, 0, 1))
  .reduceMotion(ReduceMotion.System);

const DraftContext = createContext<{
  query: string;
  setQuery: (value: string) => void;
  /** True while any mounted screen has asked for the composer to be out of the way. */
  hidden: boolean;
  /** Ask for the composer to be hidden until the returned function is called. */
  hide: () => () => void;
} | null>(null);

/**
 * The home field and its docked continuation edit the same draft, and a screen
 * that has its own search field in view (the home hero) asks the dock to step
 * aside through {@link useHideShoppingComposer}.
 *
 * Mounted ONCE, above every route (web: `StorefrontViewport`; native: each
 * `ScreenShell`), so the draft and the request to hide survive a navigation.
 */
export function ShoppingComposerProvider({ children }: { children: ReactNode }) {
  // The provider sits above the routed screen, so it reads the URL's query
  // through the global params (a layout's local params never hold a screen's).
  const { q } = useGlobalSearchParams<{ q?: string }>();
  const routeQuery = typeof q === 'string' ? q : '';
  const [query, setQuery] = useState(routeQuery);
  const [hiders, setHiders] = useState(0);
  useEffect(() => {
    setQuery(routeQuery);
  }, [routeQuery]);
  const hide = useCallback(() => {
    setHiders((count) => count + 1);
    return () => setHiders((count) => Math.max(0, count - 1));
  }, []);
  const value = useMemo(
    () => ({ query, setQuery, hidden: hiders > 0, hide }),
    [query, hiders, hide],
  );
  return <DraftContext.Provider value={value}>{children}</DraftContext.Provider>;
}

/** Whether a screen has asked the composer to step aside. */
export function useShoppingComposerHidden(): boolean {
  return useContext(DraftContext)?.hidden ?? false;
}

/** Hide the composer for as long as `hidden` is true and the caller is mounted. */
export function useHideShoppingComposer(hidden: boolean): void {
  const hide = useContext(DraftContext)?.hide;
  useEffect(() => {
    if (!hidden || !hide) return;
    return hide();
  }, [hidden, hide]);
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
export function ShoppingComposer({
  inline = false,
  docked = false,
}: {
  /** The home hero's own field: no footer, no arrival animation offset. */
  inline?: boolean;
  /**
   * Web: the composer in its own band of the layout, under the scroller and above
   * the tab bar (`StorefrontViewport`). Nothing scrolls under it, so it needs no
   * scrim and no clearance from the page.
   */
  docked?: boolean;
}) {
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
  if (inline) return composer;
  if (docked) {
    return (
      <PageFooter
        position="inline"
        scrim="none"
        // The tab bar below owns the bottom safe area; with no tab bar the
        // shell's frame does.
        safeArea={false}
        testID="shopping-composer-footer"
        style={{ paddingTop: DOCK_GAP_TOP }}
        contentContainerStyle={{ paddingBottom: DOCK_GAP_BOTTOM }}
      >
        {composer}
      </PageFooter>
    );
  }
  return (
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
