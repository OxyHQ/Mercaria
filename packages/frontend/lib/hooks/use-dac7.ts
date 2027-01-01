import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useOxy } from '@oxy.so/services/ui/client';
import type { Dac7TaxProfileInput } from '@mercaria/shared-types';
import { fetchDac7Status, fetchDac7Year, saveDac7Profile } from '../api/dac7';
import { queryKeys } from './query-keys';

/** The seller's DAC7 profile (masked), open request and yearly totals. Gated on auth. */
export function useDac7Status() {
  const { isAuthenticated } = useOxy();
  return useQuery({
    queryKey: queryKeys.dac7.status,
    queryFn: fetchDac7Status,
    enabled: isAuthenticated,
  });
}

/** One year's summary, loaded only when the seller opens their copy of it. */
export function useDac7Year(year: number, enabled: boolean) {
  const { isAuthenticated } = useOxy();
  return useQuery({
    queryKey: queryKeys.dac7.year(year),
    queryFn: () => fetchDac7Year(year),
    enabled: isAuthenticated && enabled,
  });
}

/**
 * Save the tax profile. The mutation's variables hold the TIN and the account, so they
 * are never put in a query key and never cached: only the masked answer is invalidated.
 */
export function useSaveDac7Profile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: Dac7TaxProfileInput) => saveDac7Profile(input),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.dac7.status });
      void client.invalidateQueries({ queryKey: ['seller', 'compliance'] });
    },
  });
}
