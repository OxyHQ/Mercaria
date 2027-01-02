/**
 * The routes that carry the shopping composer: the catalogue's browsing and
 * product surfaces, where "find me a jacket" is the next thing a person does.
 * Account, cart, checkout, orders, settings and selling screens do not.
 *
 * Pure so the layout (web's docked composer) and `ScreenShell` (native's floating
 * one) read the SAME answer, and a test can hold the list.
 */
export function isShoppingPath(pathname: string): boolean {
  return (
    pathname === '/' ||
    pathname === '/explore' ||
    pathname === '/search' ||
    pathname === '/deals' ||
    /^\/(categories|curations|brands|families|merchants|stores|products|p|3d)(\/|$)/.test(pathname)
  );
}
