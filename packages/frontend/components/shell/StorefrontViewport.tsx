import { type ComponentRef, type ReactNode, useEffect, useLayoutEffect, useRef } from 'react';
import { Platform, View, type ViewStyle } from 'react-native';
import { useGlobalSearchParams, usePathname } from 'expo-router';
import { ScrollArea, useBottomEdgeInset } from '@oxy.so/bloom/layout';
import type { ScrollView } from 'react-native';
import { isShoppingPath } from '@/lib/shopping-paths';
import { publishStorefrontScroll } from '@/lib/hooks/use-storefront-scroll';
import { ScrollMemory, restoreScroll } from '@/lib/scroll-memory';
import { shouldForwardWheel } from '@/lib/scroll-wheel';
import {
  ShoppingComposer,
  ShoppingComposerProvider,
  useShoppingComposerHidden,
} from './ShoppingComposer';

/** Breathing room (px) a focus or anchor jump keeps from the scroller's edges. */
const SCROLL_EDGE_GAP = 16;

/** Where the person was on each page this session. */
const memory = new ScrollMemory();

const FRAME: ViewStyle = { flex: 1, minHeight: 0, minWidth: 0 };
const AREA: ViewStyle = { flex: 1 };
const CONTENT: ViewStyle = { flexGrow: 1 };

/**
 * `scroll-padding` is a CSS property React Native's style types do not know and
 * react-native-web passes through: it keeps a focused control, an anchor or
 * `scrollIntoView` off the scroller's own edges.
 */
const SCROLL_EDGES = {
  scrollPaddingTop: SCROLL_EDGE_GAP,
  scrollPaddingBottom: SCROLL_EDGE_GAP,
  // The scroller takes focus so PageUp, PageDown, Space and the arrows scroll the
  // page as soon as it opens (see below); it is not a control, so it draws no ring
  // (a ring drawn at its edge would be a line across the bottom of the page).
  outlineStyle: 'none',
} as unknown as ViewStyle;

/** The frame the whole app shell is drawn in (`AppContent`'s inert boundary). */
const FRAME_TEST_ID = 'app-content-boundary';

function scrollerElement(node: unknown): HTMLElement | null {
  const element: unknown =
    node instanceof HTMLElement
      ? node
      : (node as { getScrollableNode?: () => unknown } | null)?.getScrollableNode?.();
  return element instanceof HTMLElement ? element : null;
}

/**
 * Where the floating surfaces do NOT cover content: the storefront's page region.
 *
 * ## Why this exists
 *
 * The page used to scroll the DOCUMENT with the composer and the phone's tab bar
 * floating over it (`position: fixed`). Anything fixed over a scrolling page hides
 * whatever passes under it, at every scroll position; clearance at the END of the
 * page (and `scroll-padding` on the document) only keeps the last line readable
 * and the focused control reachable. The buy button, the "Sort offers by" group
 * and the text around them were under a bar for most of a normal scroll.
 *
 * So the bars get a region of their own, in flow, and the scroller is what is
 * left:
 *
 *     ┌──────────────┐
 *     │   scroller   │  flex: 1, min-height: 0 — the only thing that scrolls
 *     ├──────────────┤
 *     │   composer   │  in flow, only on shopping routes, sized by its own content
 *     ├──────────────┤
 *     │   tab bar    │  Bloom's bottom bar (phones): its measured height is reserved
 *     └──────────────┘
 *
 * The scroller ends where the composer begins because flexbox says so, and the
 * composer ends where the tab bar begins because this region reserves the bar's
 * MEASURED height (`useBottomEdgeInset`, which already holds the safe-area
 * inset). A bar that changes height (a wrapped prompt, a larger text size, a
 * different inset) moves the scroller's edge in the same frame.
 *
 * ## What the scroller is
 *
 * Bloom's `ScrollArea`, which the shell's `fixed` frame expects its page to own,
 * with its themed scrollbar. It is shared by every route, so the viewport moves it
 * on each navigation: a page never seen starts at the top, and a page that was
 * left is put back where it was left (`ScrollMemory`, keyed by URL), which the
 * document's own scroll restoration used to do.
 *
 * Web only. Native pages own their own `ScrollView` (`ScreenShell`).
 */
export function StorefrontViewport({ children }: { children: ReactNode }) {
  if (Platform.OS !== 'web') return <>{children}</>;
  return (
    <ShoppingComposerProvider>
      <Viewport>{children}</Viewport>
    </ShoppingComposerProvider>
  );
}

function Viewport({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const params = useGlobalSearchParams();
  const hidden = useShoppingComposerHidden();
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  // The tab bar is Bloom's, drawn by the shell over the bottom of this region in
  // its own slot; the shell publishes its MEASURED height (which already holds
  // the bottom safe-area inset) and this region ends above it.
  const bottomBar = useBottomEdgeInset();
  // The route's identity for scroll memory: the path and its query (a search
  // for "iphone" and a search for "jacket" are different places on one path).
  const key = `${pathname}?${new URLSearchParams(
    Object.entries(params).flatMap(([name, value]) =>
      typeof value === 'string' ? [[name, value]] : [],
    ),
  ).toString()}`;
  // The key of the page on screen, read by the scroll handler. Set in render so a
  // scroll event caused by the new page can never be filed under the old one.
  const current = useRef(key);
  current.current = key;
  // While a restore is in flight the scroller's offset is the clamp's, not the
  // person's: it is not their position and must not overwrite the one being
  // restored.
  const restoring = useRef(false);
  // The content height at the last scroll event. When a navigation swaps the
  // page, the browser clamps the offset to the new, shorter content and reports
  // that as a scroll: it is the page changing under the person, not the person
  // scrolling, and must not become where they "were". An event that comes with
  // SHORTER content than the last one is the clamp's.
  const contentHeight = useRef(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new `key` IS the navigation
  useLayoutEffect(() => {
    const node: unknown = scroller.current;
    const element =
      node instanceof HTMLElement
        ? node
        : (node as { getScrollableNode?: () => unknown } | null)?.getScrollableNode?.();
    if (!(element instanceof HTMLElement)) return;
    restoring.current = true;
    return restoreScroll(element, memory.read(key), () => {
      restoring.current = false;
    });
  }, [key]);

  // Keyboard paging: a browser scrolls the element that has focus (or the window
  // when nothing does), so with the window no longer scrolling, PageDown and Space
  // would do nothing on a freshly opened page. The scroller takes focus when a page
  // opens, unless a person is already somewhere (a field they are typing in).
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new `key` IS the navigation
  useEffect(() => {
    const element = scrollerElement(scroller.current);
    const active = document.activeElement;
    if (element && (!active || active === document.body)) element.focus({ preventScroll: true });
  }, [key]);

  // Wheel from anywhere: over the rail or the frame's gutter too (the window used
  // to take a wheel from any point of the page).
  useEffect(() => {
    const element = scrollerElement(scroller.current);
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      const path: Parameters<typeof shouldForwardWheel>[0]['path'][number][] = [];
      for (let node = event.target as Node | null; node; node = node.parentNode) {
        if (!(node instanceof HTMLElement)) continue;
        const frame = node.dataset.testid === FRAME_TEST_ID;
        path.push({
          scrollsVertically:
            node !== element &&
            /auto|scroll/.test(getComputedStyle(node).overflowY) &&
            node.scrollHeight > node.clientHeight,
          isPageScroller: node === element,
          isFrame: frame,
          isInert: node.hasAttribute('inert'),
        });
        if (frame) break;
      }
      if (
        !shouldForwardWheel({
          ctrlKey: event.ctrlKey,
          defaultPrevented: event.defaultPrevented,
          path,
        })
      )
        return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1;
      element.scrollTop += event.deltaY * unit;
    };
    document.addEventListener('wheel', onWheel, { passive: true });
    return () => document.removeEventListener('wheel', onWheel);
  }, []);

  return (
    <View style={[FRAME, { paddingBottom: bottomBar }]}>
      <ScrollArea
        ref={scroller}
        testID="storefront-scroller"
        style={AREA}
        viewportStyle={SCROLL_EDGES}
        contentContainerStyle={CONTENT}
        onScroll={(event) => {
          const { contentOffset, contentSize } = event.nativeEvent;
          publishStorefrontScroll(contentOffset.y);
          const shrank = contentSize.height < contentHeight.current;
          contentHeight.current = contentSize.height;
          if (!restoring.current && !shrank) memory.save(current.current, contentOffset.y);
        }}
        scrollEventThrottle={16}
        keyboardShouldPersistTaps="handled"
        tabIndex={-1}
      >
        {children}
      </ScrollArea>
      {!hidden && isShoppingPath(pathname) ? <ShoppingComposer docked /> : null}
    </View>
  );
}
