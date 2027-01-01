import { useMutation, useQuery } from '@tanstack/react-query';
import { useOxy } from '@oxy.so/services/ui/client';
import type { SubmitDsaComplaintInput, SubmitDsaNoticeInput } from '@mercaria/shared-types';
import {
  fetchMyStatements,
  fetchNoticeStatus,
  submitComplaint,
  submitNotice,
} from '../api/notices';
import { queryKeys } from './query-keys';

/** File a notice. No account needed, so nothing here is gated on auth. */
export function useSubmitNotice() {
  return useMutation({ mutationFn: (input: SubmitDsaNoticeInput) => submitNotice(input) });
}

/** A notifier's view of their own notice by reference: public, and never cached as fresh for long. */
export function useNoticeStatus(reference: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.notices.status(reference),
    queryFn: () => fetchNoticeStatus(reference),
    enabled,
    staleTime: 30_000,
  });
}

export function useSubmitComplaint() {
  return useMutation({ mutationFn: (input: SubmitDsaComplaintInput) => submitComplaint(input) });
}

/** The statements of reasons addressed to the signed-in seller. Gated on auth. */
export function useMyStatements() {
  const { isAuthenticated } = useOxy();
  return useQuery({
    queryKey: queryKeys.notices.statements,
    queryFn: fetchMyStatements,
    enabled: isAuthenticated,
  });
}
