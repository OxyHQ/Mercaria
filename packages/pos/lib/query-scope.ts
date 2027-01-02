/**
 * The register's query cache belongs to ONE signed-in account. Query keys are
 * not user-scoped (`queryKeys.stores.all`, `queryKeys.categories`), so a cache
 * that outlived its account would show the next person on a shared till the
 * previous person's stores, orders and customers.
 *
 * The scope therefore starts a fresh cache (and a new `epoch`, which remounts the
 * subtree so every observer binds to it) when the viewer LEAVES an account: a
 * sign-out or a switch to another account. The signed-out to signed-in step keeps
 * the cache, because nothing private was in it; that is why a cold boot does not
 * remount the app when the restored session resolves.
 */
export interface QueryScope<Client> {
  client: Client;
  accountId: string | null;
  epoch: number;
}

export function nextQueryScope<Client>(
  scope: QueryScope<Client>,
  accountId: string | null,
  createClient: () => Client,
): QueryScope<Client> {
  if (scope.accountId === accountId) return scope;
  const leftAnAccount = scope.accountId !== null;
  return {
    client: leftAnAccount ? createClient() : scope.client,
    accountId,
    epoch: leftAnAccount ? scope.epoch + 1 : scope.epoch,
  };
}
