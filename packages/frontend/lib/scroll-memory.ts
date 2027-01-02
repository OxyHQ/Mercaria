/**
 * Where a person was on each page, so going back lands them there.
 *
 * The storefront's one scroller is shared by every route (`StorefrontViewport`),
 * so a route change does not give the next page a fresh scroller at the top: the
 * viewport has to put it there (a page never seen) or put it back (a page that
 * was left). The offsets live here, by URL.
 *
 * Memory only: an offset belongs to what the person was looking at a moment ago,
 * and a reload starts at the top like every other website.
 */
export class ScrollMemory {
  private readonly offsets = new Map<string, number>();

  constructor(private readonly limit = 128) {}

  /** Remember `offset` for `key`; the least recently saved keys are dropped past the limit. */
  save(key: string, offset: number): void {
    if (!Number.isFinite(offset)) return;
    this.offsets.delete(key);
    this.offsets.set(key, Math.max(0, Math.round(offset)));
    if (this.offsets.size > this.limit) {
      const oldest = this.offsets.keys().next();
      if (!oldest.done) this.offsets.delete(oldest.value);
    }
  }

  /** The offset saved for `key`: 0, the top, for a page never seen. */
  read(key: string): number {
    return this.offsets.get(key) ?? 0;
  }
}

/** What {@link restoreScroll} needs of the scroller. */
export interface RestorableScroller {
  scrollTop: number;
  addEventListener(type: string, listener: () => void, options?: { passive: boolean }): void;
  removeEventListener(type: string, listener: () => void): void;
}

/** Events that mean the person has taken the scroller over: the restore must let go. */
const TAKEOVER_EVENTS = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;

/** How long (ms) a restore keeps trying while the page's content is still arriving. */
export const RESTORE_WINDOW_MS = 2000;

/** How close (px) to the target counts as arrived. */
const ARRIVED_WITHIN = 2;

/**
 * Put `scroller` at `target`, waiting for the page to be tall enough to hold it.
 *
 * A page that was just navigated to may still be drawing (a skeleton, a query
 * that has not answered), and the browser clamps an offset the content cannot
 * reach yet: writing once would land short and stay there. So the write is
 * repeated each frame until it sticks, the window closes, or the person scrolls
 * themselves — whichever is first, and never against the person's hand.
 *
 * `onSettled` fires once, when the scroller is where the restore wanted it or the
 * restore gave up; until then the caller must not record scroll events as the
 * person's position (they are the clamp's, not theirs).
 *
 * Returns a function that abandons the restore.
 */
export function restoreScroll(
  scroller: RestorableScroller,
  target: number,
  onSettled: () => void,
  scheduler: {
    now(): number;
    frame(callback: () => void): number;
    cancel(handle: number): void;
  } = {
    now: () => performance.now(),
    frame: (callback) => requestAnimationFrame(callback),
    cancel: (handle) => cancelAnimationFrame(handle),
  },
): () => void {
  let settled = false;
  let handle: number | null = null;
  const settle = () => {
    if (settled) return;
    settled = true;
    if (handle !== null) scheduler.cancel(handle);
    for (const type of TAKEOVER_EVENTS) scroller.removeEventListener(type, takeover);
    onSettled();
  };
  const takeover = () => settle();
  for (const type of TAKEOVER_EVENTS) scroller.addEventListener(type, takeover, { passive: true });

  const started = scheduler.now();
  const step = () => {
    handle = null;
    if (settled) return;
    scroller.scrollTop = target;
    if (
      Math.abs(scroller.scrollTop - target) <= ARRIVED_WITHIN ||
      scheduler.now() - started > RESTORE_WINDOW_MS
    ) {
      settle();
      return;
    }
    handle = scheduler.frame(step);
  };
  step();
  return settle;
}
