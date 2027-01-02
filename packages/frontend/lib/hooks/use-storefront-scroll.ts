import { useSyncExternalStore } from 'react';

/**
 * The storefront's page scroll offset (px), on web.
 *
 * The page scrolls inside `StorefrontViewport`'s scroller, not the window, so the
 * window's own offset is always 0 and a listener on it never fires. The viewport
 * publishes its offset here and scroll-linked effects read it.
 */
let offset = 0;
const listeners = new Set<() => void>();

/** Called by the viewport on every scroll; a no-op when the offset did not move. */
export function publishStorefrontScroll(next: number): void {
  if (next === offset) return;
  offset = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Live page scroll offset (px). 0 on native and during server rendering. */
export function useStorefrontScrollY(): number {
  return useSyncExternalStore(
    subscribe,
    () => offset,
    () => 0,
  );
}
