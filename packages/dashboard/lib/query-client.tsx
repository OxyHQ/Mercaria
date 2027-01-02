import { Fragment, type ReactNode, useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useOxy } from '@oxy.so/services/ui/client';
import { nextQueryScope, type QueryScope } from './query-scope';

/**
 * The dashboard's one React Query client. The Oxy provider does not supply one,
 * and `AppFxProvider` reads FX rates through it above the auth gate, so it must
 * wrap everything that calls `useQuery`, the signed-out sign-in screen included.
 * Mount it INSIDE `OxyProvider`: the cache is scoped to the signed-in account.
 */
export function DashboardQueryProvider({ children }: { children: ReactNode }) {
  const { user } = useOxy();
  const accountId = user?.id ?? null;
  const [scope, setScope] = useState<QueryScope<QueryClient>>(() => ({
    client: new QueryClient(),
    accountId,
    epoch: 0,
  }));

  // Derived during render, not in an effect, so the next account's first render
  // never reads the previous account's cache.
  const next = nextQueryScope(scope, accountId, () => new QueryClient());
  if (next !== scope) setScope(next);

  useEffect(() => () => scope.client.clear(), [scope.client]);

  return (
    <QueryClientProvider client={next.client}>
      <Fragment key={next.epoch}>{children}</Fragment>
    </QueryClientProvider>
  );
}
