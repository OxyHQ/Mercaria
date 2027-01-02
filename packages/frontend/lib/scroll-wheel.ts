/**
 * Whether a wheel turn that landed OUTSIDE the page's scroller should scroll it.
 *
 * With the document scrolling, a wheel over the navigation rail or the frame's
 * gutter scrolled the page (the window takes a wheel from anywhere). The page now
 * scrolls in its own region, and a browser gives a wheel only to the scrollable
 * box under the pointer, so a turn over the rail would do nothing at all. The
 * viewport forwards it — but only where nothing else has a claim on it:
 *
 * - the turn is a scroll, not a pinch-zoom (`ctrlKey`) and nothing has already
 *   handled it (`defaultPrevented`);
 * - it is on the app's own frame, not on a dialog or menu portaled above it;
 * - nothing between the pointer and the frame scrolls vertically by itself (a long
 *   rail, a listbox): that element takes the turn first, as the browser gives it.
 */
export interface WheelContext {
  readonly ctrlKey: boolean;
  readonly defaultPrevented: boolean;
  /** The deepest element under the pointer, as its ancestors up to the frame, inclusive. */
  readonly path: readonly {
    readonly scrollsVertically: boolean;
    readonly isPageScroller: boolean;
    readonly isFrame: boolean;
    readonly isInert: boolean;
  }[];
}

export function shouldForwardWheel(context: WheelContext): boolean {
  if (context.ctrlKey || context.defaultPrevented) return false;
  // The event must have reached the app's frame at all (not a portaled dialog).
  if (!context.path.some((node) => node.isFrame)) return false;
  for (const node of context.path) {
    // The scroller takes its own wheel; an inert frame is behind a modal.
    if (node.isPageScroller || node.isInert) return false;
    if (node.scrollsVertically) return false;
    if (node.isFrame) return true;
  }
  return false;
}
