import axios from 'axios';
import type {
  ApiResponse,
  ListingTraderSafetyDTO,
  ListingTraderSafetyInput,
  TraderProfileDTO,
  TraderProfileInput,
} from '@mercaria/shared-types';
import apiClient from './client';
import { unwrap } from './unwrap';

const base = (storeId: string) => `/admin/stores/${storeId}/compliance`;

/**
 * GET the store's trader profile, or `null` when it has not started one. The server
 * answers `{ success: true, data: null }` for that, which `unwrap` would refuse as a
 * missing payload, so it is read directly.
 */
export async function fetchStoreTrader(storeId: string): Promise<TraderProfileDTO | null> {
  const { data } = await apiClient.get<ApiResponse<TraderProfileDTO | null>>(
    `${base(storeId)}/trader`,
  );
  if (!data.success) throw new Error(data.message ?? data.error ?? 'Request failed');
  return data.data ?? null;
}

/** PUT the seller-editable columns. A verified trader who changes identity goes back to `pending`. */
export async function saveStoreTrader(
  storeId: string,
  input: TraderProfileInput,
): Promise<TraderProfileDTO> {
  const { data } = await apiClient.put<ApiResponse<TraderProfileDTO>>(
    `${base(storeId)}/trader`,
    input,
  );
  return unwrap(data);
}

/** POST — send the saved profile for verification. The server refuses an incomplete one. */
export async function submitStoreTrader(storeId: string): Promise<TraderProfileDTO> {
  const { data } = await apiClient.post<ApiResponse<TraderProfileDTO>>(
    `${base(storeId)}/trader/submit`,
  );
  return unwrap(data);
}

/** GET a listing's product-safety facts, or `null` when none are recorded (the server's 404). */
export async function fetchListingSafety(
  storeId: string,
  listingId: string,
): Promise<ListingTraderSafetyDTO | null> {
  try {
    const { data } = await apiClient.get<ApiResponse<ListingTraderSafetyDTO>>(
      `${base(storeId)}/listings/${listingId}/safety`,
    );
    return unwrap(data);
  } catch (error) {
    if (axios.isAxiosError(error) && error.response?.status === 404) return null;
    throw error;
  }
}

export async function saveListingSafety(
  storeId: string,
  listingId: string,
  input: ListingTraderSafetyInput,
): Promise<ListingTraderSafetyDTO> {
  const { data } = await apiClient.put<ApiResponse<ListingTraderSafetyDTO>>(
    `${base(storeId)}/listings/${listingId}/safety`,
    input,
  );
  return unwrap(data);
}
