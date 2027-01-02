import { expect, it } from 'vitest';
import { nextQueryScope, type QueryScope } from '../query-scope';

const start = (accountId: string | null): QueryScope<object> => ({
  client: {},
  accountId,
  epoch: 0,
});

it('keeps the same scope while the account does not change', () => {
  const scope = start('a');
  expect(nextQueryScope(scope, 'a', () => ({}))).toBe(scope);
});

it('keeps the cache and the mounted tree when a signed-out viewer signs in', () => {
  const scope = start(null);
  const next = nextQueryScope(scope, 'a', () => ({}));
  expect(next.client).toBe(scope.client);
  expect(next.epoch).toBe(0);
  expect(next.accountId).toBe('a');
});

it('starts a fresh cache and remounts when the viewer signs out', () => {
  const scope = start('a');
  const next = nextQueryScope(scope, null, () => ({}));
  expect(next.client).not.toBe(scope.client);
  expect(next.epoch).toBe(1);
  expect(next.accountId).toBeNull();
});

it('starts a fresh cache and remounts when the viewer switches accounts', () => {
  const scope = start('a');
  const next = nextQueryScope(scope, 'b', () => ({}));
  expect(next.client).not.toBe(scope.client);
  expect(next.epoch).toBe(1);
  expect(next.accountId).toBe('b');
});
