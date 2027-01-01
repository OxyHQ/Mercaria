import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  Dac7SellerStatus,
  Dac7TaxProfileDTO,
  Dac7TaxProfileInput,
} from '@mercaria/shared-types';
import { fetchDac7Status, saveDac7Profile } from '../api/dac7';
import { queryKeys } from '../queryKeys';

/** The store's DAC7 standing. Tax data: never persisted, refetched on focus. */
export function useDac7Status(storeId: string) {
  return useQuery<Dac7SellerStatus>({
    queryKey: queryKeys.dac7(storeId),
    queryFn: () => fetchDac7Status(storeId),
    enabled: Boolean(storeId),
    gcTime: 0,
  });
}

/**
 * Saving answers every open request and lifts a stop, so the whole status is
 * re-read rather than patched: the server, not this screen, knows what changed.
 */
export function useSaveDac7Profile(storeId: string) {
  const queryClient = useQueryClient();
  return useMutation<Dac7TaxProfileDTO, Error, Dac7TaxProfileInput>({
    mutationFn: (input) => saveDac7Profile(storeId, input),
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.dac7(storeId) }),
  });
}
