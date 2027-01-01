import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useOxy } from '@oxy.so/services/ui/client';
import type {
  DeclareSellerTypeInput,
  ListingTraderSafetyInput,
  TraderProfileInput,
} from '@mercaria/shared-types';
import {
  declareSellerType,
  fetchListingSafety,
  fetchMyListingsForSafety,
  fetchSellerCompliance,
  fetchSellerDeclarations,
  saveListingSafety,
  saveSellerTraderProfile,
  submitSellerTraderProfile,
} from '../api/seller-compliance';
import { queryKeys } from './query-keys';

/** The signed-in seller's declaration, trader profile and whether they may publish. Gated on auth. */
export function useSellerCompliance() {
  const { isAuthenticated } = useOxy();
  return useQuery({
    queryKey: queryKeys.sellerCompliance.all,
    queryFn: fetchSellerCompliance,
    enabled: isAuthenticated,
  });
}

export function useSellerDeclarations() {
  const { isAuthenticated } = useOxy();
  return useQuery({
    queryKey: queryKeys.sellerCompliance.declarations,
    queryFn: fetchSellerDeclarations,
    enabled: isAuthenticated,
  });
}

/** Declare trader or private. Refreshes the status and the audit log. */
export function useDeclareSellerType() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: DeclareSellerTypeInput) => declareSellerType(input),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.sellerCompliance.all });
    },
  });
}

export function useSaveTraderProfile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: TraderProfileInput) => saveSellerTraderProfile(input),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.sellerCompliance.all });
    },
  });
}

export function useSubmitTraderProfile() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => submitSellerTraderProfile(),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.sellerCompliance.all });
    },
  });
}

export function useMyListingsForSafety(enabled: boolean) {
  const { isAuthenticated } = useOxy();
  return useQuery({
    queryKey: queryKeys.sellerCompliance.listings,
    queryFn: fetchMyListingsForSafety,
    enabled: isAuthenticated && enabled,
  });
}

export function useListingSafety(listingId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.sellerCompliance.safety(listingId ?? ''),
    queryFn: () => fetchListingSafety(listingId as string),
    enabled: listingId !== undefined,
  });
}

export function useSaveListingSafety(listingId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: ListingTraderSafetyInput) => saveListingSafety(listingId, input),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: queryKeys.sellerCompliance.safety(listingId) });
    },
  });
}
