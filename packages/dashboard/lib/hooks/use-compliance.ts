import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ListingTraderSafetyDTO,
  ListingTraderSafetyInput,
  TraderProfileDTO,
  TraderProfileInput,
} from '@mercaria/shared-types';
import {
  fetchListingSafety,
  fetchStoreTrader,
  saveListingSafety,
  saveStoreTrader,
  submitStoreTrader,
} from '../api/compliance';
import { queryKeys } from '../queryKeys';

/** The store's trader profile; `null` until it has started one. */
export function useStoreTrader(storeId: string) {
  return useQuery<TraderProfileDTO | null>({
    queryKey: queryKeys.storeTrader(storeId),
    queryFn: () => fetchStoreTrader(storeId),
    enabled: Boolean(storeId),
  });
}

/**
 * Write the answer straight into the cache: the response IS the server's record of
 * the profile (status included), so a refetch would only re-read what this holds.
 */
export function useSaveStoreTrader(storeId: string) {
  const queryClient = useQueryClient();
  return useMutation<TraderProfileDTO, Error, TraderProfileInput>({
    mutationFn: (input) => saveStoreTrader(storeId, input),
    onSuccess: (profile) => queryClient.setQueryData(queryKeys.storeTrader(storeId), profile),
  });
}

export function useSubmitStoreTrader(storeId: string) {
  const queryClient = useQueryClient();
  return useMutation<TraderProfileDTO, Error, void>({
    mutationFn: () => submitStoreTrader(storeId),
    // A refused submit (incomplete profile) leaves the server record as it was, so
    // settle by re-reading rather than trusting what the screen assumed.
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.storeTrader(storeId) }),
  });
}

/** One listing's product-safety facts; `null` when none are recorded. */
export function useListingSafety(storeId: string, listingId: string) {
  return useQuery<ListingTraderSafetyDTO | null>({
    queryKey: queryKeys.listingSafety(storeId, listingId),
    queryFn: () => fetchListingSafety(storeId, listingId),
    enabled: Boolean(storeId) && Boolean(listingId),
  });
}

export function useSaveListingSafety(storeId: string, listingId: string) {
  const queryClient = useQueryClient();
  return useMutation<ListingTraderSafetyDTO, Error, ListingTraderSafetyInput>({
    mutationFn: (input) => saveListingSafety(storeId, listingId, input),
    onSuccess: (saved) =>
      queryClient.setQueryData(queryKeys.listingSafety(storeId, listingId), saved),
  });
}
