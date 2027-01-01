import Head from 'expo-router/head';
import { renderJsonLd } from '@/lib/catalog/structured-data';
import { useCatalogSeo } from '@/lib/catalog/use-catalog-seo';

/**
 * The server's own head tags for the page the shopper is ON (SEO M2).
 *
 * The Worker splices the registry's head into the HTML of the FIRST page load.
 * After that the app navigates without a document request, so without this the
 * canonical link, robots directive, sharing card and JSON-LD of the page that
 * was loaded first would stay in `<head>` on every page the shopper moves to —
 * a stale canonical and stale structured data are worse than none. This asks
 * the same `/seo/resolve` the Worker asked and renders the same tags through
 * `expo-router/head`, whose `data-rh` tags REPLACE the server's (which carry the
 * same attribute) and are REMOVED when a page without a `CatalogHead` mounts.
 *
 * It renders no `<title>`: each screen composes its own translated one, and the
 * title is not something a stale server tag can get wrong once a screen sets it.
 *
 * Nothing is composed here. The registry's document is the only input, and with
 * the SEO surface unmounted (`SEO_ROUTES_ENABLED=false`) there is no document
 * and this renders nothing, which leaves the address as its own canonical.
 */
export function CatalogHead({ path }: { readonly path: string | undefined }) {
  const seo = useCatalogSeo(path);
  const document = seo.data?.document;
  if (document === undefined) return null;

  const jsonLd = renderJsonLd(document.structuredData);
  const sharing = document.sharing;

  return (
    <Head>
      {document.description === undefined ? null : (
        <meta name="description" content={document.description} />
      )}
      <meta name="robots" content={document.robots} />
      <link rel="canonical" href={document.canonicalUrl} />
      {document.localeAlternates.map((alternate) => (
        <link
          key={alternate.hreflang}
          rel="alternate"
          hrefLang={alternate.hreflang}
          href={alternate.href}
        />
      ))}
      <meta property="og:type" content={sharing.type} />
      <meta property="og:site_name" content={sharing.siteName} />
      <meta property="og:title" content={sharing.title} />
      {sharing.description === undefined ? null : (
        <meta property="og:description" content={sharing.description} />
      )}
      <meta property="og:url" content={sharing.url} />
      {sharing.imageUrl === undefined ? null : (
        <meta property="og:image" content={sharing.imageUrl} />
      )}
      <meta name="twitter:title" content={sharing.title} />
      {sharing.description === undefined ? null : (
        <meta name="twitter:description" content={sharing.description} />
      )}
      {jsonLd === undefined ? null : (
        <script
          type="application/ld+json"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: a JSON-LD script body from the structured-data serialiser, not markup
          dangerouslySetInnerHTML={{ __html: jsonLd }}
        />
      )}
    </Head>
  );
}
