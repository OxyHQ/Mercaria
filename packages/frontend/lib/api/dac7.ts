import type {
  ApiResponse,
  Dac7SellerStatus,
  Dac7TaxProfileDTO,
  Dac7TaxProfileInput,
  Dac7YearSummaryDTO,
} from '@mercaria/shared-types';
import apiClient from './client';

/**
 * The signed-in seller's own DAC7 information — `/seller/tax/dac7` (Council Directive
 * (EU) 2021/514). The owner is the caller on every route.
 *
 * What comes back is MASKED: the TIN and the financial account are never returned in
 * full, and nothing here logs a request body (it carries both).
 */

function unwrap<T>(data: ApiResponse<T>, fallback: string): T {
  if (!data.success || data.data === undefined) {
    throw new Error(data.error ?? data.message ?? fallback);
  }
  return data.data;
}

export async function fetchDac7Status(): Promise<Dac7SellerStatus> {
  const { data } = await apiClient.get<ApiResponse<Dac7SellerStatus>>('/seller/tax/dac7');
  return unwrap(data, 'Failed to load your tax information');
}

export async function saveDac7Profile(input: Dac7TaxProfileInput): Promise<Dac7TaxProfileDTO> {
  const { data } = await apiClient.put<ApiResponse<Dac7TaxProfileDTO>>(
    '/seller/tax/dac7/profile',
    input,
  );
  return unwrap(data, 'Failed to save your tax information');
}

export async function fetchDac7Year(year: number): Promise<Dac7YearSummaryDTO> {
  const { data } = await apiClient.get<ApiResponse<Dac7YearSummaryDTO>>(
    `/seller/tax/dac7/years/${year}`,
  );
  return unwrap(data, 'Failed to load your yearly summary');
}
