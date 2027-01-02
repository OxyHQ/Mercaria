/**
 * The rollout lever has two spellings — the per-row answer (`indexingPermittedFor`)
 * a document and the policy use, and the SQL-side scope (`indexingCategoryScope`) the
 * packed product sitemap filters with. They are one decision, so they must agree in
 * every mode for every category.
 */

import { describe, expect, it } from 'vitest';
import { indexingCategoryScope, indexingPermittedFor, type IndexingLever } from '../rollout.js';

/** Would the scope admit this category? (What the SQL filter does.) */
function scopeAdmits(lever: IndexingLever, categoryId: string | null): boolean {
  const scope = indexingCategoryScope(lever);
  if (scope.kind === 'all') return true;
  if (scope.kind === 'none') return false;
  return categoryId !== null && scope.ids.includes(categoryId);
}

describe('the sitemap scope agrees with the per-row lever', () => {
  const CASES: readonly [string, IndexingLever['mode'], readonly string[]][] = [
    ['on', 'on', []],
    ['off', 'off', []],
    ['canary with a cohort', 'canary', ['cat-a', 'cat-b']],
    ['canary with none named', 'canary', []],
  ];

  it.each(CASES)('%s', (_label, mode, ids) => {
    const lever: IndexingLever = { mode, canaryCategoryIds: ids };
    for (const category of ['cat-a', 'cat-b', 'cat-c', null]) {
      expect(scopeAdmits(lever, category), String(category)).toBe(
        indexingPermittedFor(category, lever),
      );
    }
  });
});
