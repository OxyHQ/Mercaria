/**
 * The composer and the phone's tab bar covered content WHILE SCROLLING (the
 * "Sort offers by" buttons at 360x780, the "Go to www.gog.com" button at 768x1024):
 * both were `position: fixed` over a scrolling DOCUMENT, and clearance at the end
 * of the page cannot help content that is in the middle of it.
 *
 * The fix is structural — the web shell is a fixed frame, its page region is ONE
 * scroller, and the bars are docked below that scroller — so these guards hold the
 * structure rather than a number. They read source because a renderer cannot mount
 * these components here (#469, `vitest.config.ts`); the real geometry is measured
 * in a browser by `scripts/e2e/storefront/docked-bars.spec.ts`.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

function sources(directory: string): string[] {
  return readdirSync(join(ROOT, directory)).flatMap((name) => {
    const path = join(directory, name);
    if (name === '__tests__' || name === 'node_modules') return [];
    if (statSync(join(ROOT, path)).isDirectory()) return sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('the storefront page region', () => {
  it('does not put the document back in charge of scrolling', () => {
    const css = read('global.css');
    // The overrides that once made `html`, `body` and `#root` grow with the page,
    // which let the document scroll under the fixed bars.
    expect(css).not.toMatch(/height:\s*auto\s*!important/);
    expect(css).not.toMatch(/overflow:\s*visible\s*!important/);
    expect(css).not.toMatch(/min-height:\s*100(vh|%)\s*!important/);
  });

  it('is a fixed shell frame on web, with the routed pages inside the one scroller', () => {
    const layout = read('app/(app)/_layout.tsx');
    expect(layout).toMatch(/scroll=\{IS_WEB \? 'fixed' : 'page'\}/);
    expect(layout).toMatch(
      /<StorefrontViewport>[\s\S]*<CartPaymentProvider>[\s\S]*<\/StorefrontViewport>/,
    );
    const gate = read('components/shell/SupervisedStorefrontGate.tsx');
    expect(gate).not.toMatch(/scroll=\{Platform\.OS === 'web' \? 'document'/);
    expect(gate).toMatch(/<StorefrontViewport>\s*<Slot \/>\s*<\/StorefrontViewport>/);
  });

  it('docks the composer under the scroller, in flow, and reserves the tab bar under both', () => {
    const viewport = read('components/shell/StorefrontViewport.tsx');
    expect(viewport).toMatch(
      /<ScrollArea[\s\S]*<\/ScrollArea>\s*\{[^}]*<ShoppingComposer docked \/>/,
    );
    expect(viewport).toMatch(/paddingBottom: bottomBar/);
    expect(viewport).toContain('useBottomEdgeInset');
    expect(viewport).toContain('restoreScroll');

    const composer = read('components/shell/ShoppingComposer.tsx');
    expect(composer).toMatch(/if \(docked\) \{[\s\S]*position="inline"/);
    // The floating `document` footer is what covered content: native only now.
    const floating = composer.slice(composer.indexOf('if (docked)'));
    expect(floating.match(/position="document"/g)).toHaveLength(1);
  });

  it('draws no composer from a web page, only from native ones', () => {
    const shell = read('components/shell/ScreenShell.tsx');
    const web = shell.slice(
      shell.indexOf('function WebScreenShell'),
      shell.indexOf('function ComposerClearance'),
    );
    expect(web).not.toContain('<ShoppingComposer');
    expect(web).not.toContain('PageFooterProvider');
    expect(web).toContain('useHideShoppingComposer(hideComposer)');
  });

  it('never reads the window for the page scroll offset: the window does not scroll', () => {
    const offenders = [...sources('app'), ...sources('components'), ...sources('lib')]
      .filter((path) =>
        /window\.(scrollY|pageYOffset|scrollTo|scroll)\b|scrollingElement/.test(read(path)),
      )
      .map((path) => relative(ROOT, join(ROOT, path)));
    expect(offenders).toEqual([]);
  });
});
