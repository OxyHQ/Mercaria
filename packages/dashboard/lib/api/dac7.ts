import type {
  ApiResponse,
  Dac7SellerStatus,
  Dac7TaxProfileDTO,
  Dac7TaxProfileInput,
  Dac7YearSummaryDTO,
} from '@mercaria/shared-types';
import apiClient from './client';
import { unwrap } from './unwrap';

const base = (storeId: string) => `/admin/stores/${storeId}/tax/dac7`;

/** The store's DAC7 standing: its masked profile, the open request and every year. */
export async function fetchDac7Status(storeId: string): Promise<Dac7SellerStatus> {
  const { data } = await apiClient.get<ApiResponse<Dac7SellerStatus>>(base(storeId));
  return unwrap(data);
}

/**
 * PUT the profile. The body carries a TIN and an account identifier, so this function
 * never logs it, and the response is the server's MASKED record — the unmasked values
 * are not echoed back and are not kept anywhere after the request.
 */
export async function saveDac7Profile(
  storeId: string,
  input: Dac7TaxProfileInput,
): Promise<Dac7TaxProfileDTO> {
  const { data } = await apiClient.put<ApiResponse<Dac7TaxProfileDTO>>(
    `${base(storeId)}/profile`,
    input,
  );
  return unwrap(data);
}

export async function fetchDac7Year(storeId: string, year: number): Promise<Dac7YearSummaryDTO> {
  const { data } = await apiClient.get<ApiResponse<Dac7YearSummaryDTO>>(
    `${base(storeId)}/years/${year}`,
  );
  return unwrap(data);
}
