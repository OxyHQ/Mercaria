import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

/**
 * Which screen's clearance is currently on the document. Screens overlap for a
 * moment while one navigates to another (the next mounts before the previous
 * cleans up), so a cleanup may only clear what its own screen set.
 */
let owner: symbol | null = null;

/**
 * Keeps the floating bottom surfaces (the phone's tab bar, the shopping composer)
 * from hiding what the browser scrolls to.
 *
 * The page reserves room for them at its END (`ScreenShell`), which keeps the
 * last line readable, but everything else that moves the page — keyboard focus
 * reaching a link, an anchor, `scrollIntoView` — parks its target against the
 * window's bottom edge, which is exactly where those surfaces are drawn. Setting
 * `scroll-padding-bottom` on the document tells the browser the bottom edge is
 * `clearance` px higher for all of them: a focused control is never left behind
 * the bar (WCAG 2.2, 2.4.11 Focus Not Obscured).
 *
 * Web only: native pages own their scroller and pad it themselves.
 */
export function useDocumentScrollClearance(clearance: number): void {
  const token = useRef(Symbol('scroll-clearance'));
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return;
    const mine = token.current;
    const root = document.documentElement;
    owner = mine;
    root.style.setProperty('scroll-padding-bottom', `${Math.max(0, Math.round(clearance))}px`);
    return () => {
      if (owner !== mine) return;
      owner = null;
      root.style.removeProperty('scroll-padding-bottom');
    };
  }, [clearance]);
}
