/**
 * `/search?q=iphone` said "Searching for “iphone”" for as long as the page was
 * open, including after it was showing its one result: the line came from the
 * server's paraphrase, composed when the interpretation landed and never revised.
 * The heading now follows the results request and settles on every way it ends.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  SEARCH_HEADING_KEYS,
  SEARCH_TEXT_SUBJECT_ID,
  headingQuery,
  searchPhase,
} from '../search-status';

const HERE = dirname(fileURLToPath(import.meta.url));
const LOCALES = join(HERE, '../i18n/locales');

type Tree = { [key: string]: string | Tree };
function lookup(tree: Tree, path: string): string | undefined {
  let node: string | Tree | undefined = tree;
  for (const part of path.split('.')) {
    if (node === undefined || typeof node === 'string') return undefined;
    node = node[part];
  }
  return typeof node === 'string' ? node : undefined;
}

describe('searchPhase', () => {
  it('is idle with no query in the URL', () => {
    expect(searchPhase({ term: '', isError: false, resultCount: undefined })).toBe('idle');
    expect(searchPhase({ term: '   ', isError: true, resultCount: 3 })).toBe('idle');
  });

  it('is searching until the request has answered', () => {
    expect(searchPhase({ term: 'iphone', isError: false, resultCount: undefined })).toBe(
      'searching',
    );
  });

  it('settles on results as soon as there is one, however the rest of the page is doing', () => {
    expect(searchPhase({ term: 'iphone', isError: false, resultCount: 1 })).toBe('results');
  });

  it('settles on empty when the search answered and nothing matched', () => {
    expect(searchPhase({ term: 'zzzz', isError: false, resultCount: 0 })).toBe('empty');
  });

  it('settles on failed when the request errored, instead of staying on searching', () => {
    expect(searchPhase({ term: 'iphone', isError: true, resultCount: undefined })).toBe('failed');
  });

  it('never reports a finished search as still searching', () => {
    for (const isError of [false, true]) {
      for (const resultCount of [0, 1, 20]) {
        expect(searchPhase({ term: 'iphone', isError, resultCount })).not.toBe('searching');
      }
    }
  });
});

describe('search headings', () => {
  const locales = readdirSync(LOCALES)
    .filter((file) => file.endsWith('.json'))
    .map((file) => file.replace('.json', ''));

  it('ships in all twelve locales', () => {
    expect(locales.sort()).toEqual(
      ['ar', 'bn', 'ca', 'de', 'en', 'es', 'fr', 'hi', 'ja', 'pt-BR', 'ru', 'zh-Hans'].sort(),
    );
  });

  it('has every phase heading in every locale, each carrying the query', () => {
    for (const locale of locales) {
      const tree = JSON.parse(readFileSync(join(LOCALES, `${locale}.json`), 'utf8')) as Tree;
      for (const [phase, key] of Object.entries(SEARCH_HEADING_KEYS)) {
        const text = lookup(tree, key);
        expect(text, `${locale} ${key}`).toBeTypeOf('string');
        expect(text, `${locale} ${phase}`).toContain('%{query}');
      }
    }
  });

  it('says the three outcomes differently from "searching", in English', () => {
    const tree = JSON.parse(readFileSync(join(LOCALES, 'en.json'), 'utf8')) as Tree;
    const say = (phase: keyof typeof SEARCH_HEADING_KEYS) =>
      lookup(tree, SEARCH_HEADING_KEYS[phase])?.replace('%{query}', 'iphone');
    expect(say('searching')).toBe('Searching for “iphone”');
    expect(say('results')).toBe('Results for “iphone”');
    expect(say('empty')).toBe('No results for “iphone”');
    expect(say('failed')).toBe('We couldn’t search for “iphone”');
  });

  it('isolates the query so another script cannot reorder the sentence around it', () => {
    const isolated = headingQuery('  جاكيت  ');
    expect(isolated).toContain('جاكيت');
    expect(isolated.trim()).not.toBe('جاكيت');
    expect(isolated.replace(/[\u2066-\u2069]/g, '')).toBe('جاكيت');
  });
});

describe("the server's own search-text line", () => {
  it('is still composed under the subject id the page drops', () => {
    const source = readFileSync(
      join(HERE, '../../../backend/src/services/search-intent/paraphrase.ts'),
      'utf8',
    );
    expect(source).toContain(`subjectId: '${SEARCH_TEXT_SUBJECT_ID}'`);
  });
});
