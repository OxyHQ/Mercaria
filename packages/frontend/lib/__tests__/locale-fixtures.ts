import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LOCALE_DIR = join(dirname(fileURLToPath(import.meta.url)), '../i18n/locales');

/** Every locale file the storefront ships, by tag (`en`, `pt-BR`, …). */
export const LOCALES = readdirSync(LOCALE_DIR)
  .filter((file) => file.endsWith('.json'))
  .map((file) => file.replace(/\.json$/, ''))
  .sort();

interface Messages {
  nav?: Record<string, string>;
}

/** One locale's parsed bundle, read from disk. */
export function messages(locale: string): Messages {
  return JSON.parse(readFileSync(join(LOCALE_DIR, `${locale}.json`), 'utf8')) as Messages;
}
