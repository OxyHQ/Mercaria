import type {
  ApiResponse,
  DeclareSellerTypeInput,
  Listing,
  ListingTraderSafetyDTO,
  ListingTraderSafetyInput,
  SellerComplianceStatus,
  SellerPublishBlock,
  SellerTypeDeclarationDTO,
  TraderProfileDTO,
  TraderProfileInput,
} from '@mercaria/shared-types';
import apiClient from './client';

/**
 * The signed-in seller's own legal standing — `/seller/compliance`: whether they are
 * a trader or a private seller, their trader profile and verification, and the
 * product-safety facts of their listings (DSA Art. 30-31; Omnibus Directive).
 *
 * The owner is the caller on every route; nothing here names an account.
 */

/** `GET /seller/compliance`: the status plus whether the seller may publish right now. */
export interface SellerComplianceView extends SellerComplianceStatus {
  mayPublish: boolean;
  blockedBy?: SellerPublishBlock;
}

function unwrap<T>(data: ApiResponse<T>, fallback: string): T {
  if (!data.success || data.data === undefined) {
    throw new Error(data.error ?? data.message ?? fallback);
  }
  return data.data;
}

export async function fetchSellerCompliance(): Promise<SellerComplianceView> {
  const { data } = await apiClient.get<ApiResponse<SellerComplianceView>>('/seller/compliance');
  return unwrap(data, 'Failed to load your seller information');
}

export async function declareSellerType(
  input: DeclareSellerTypeInput,
): Promise<SellerComplianceStatus> {
  const { data } = await apiClient.post<ApiResponse<SellerComplianceStatus>>(
    '/seller/compliance/declaration',
    input,
  );
  return unwrap(data, 'Failed to save your declaration');
}

export async function fetchSellerDeclarations(): Promise<SellerTypeDeclarationDTO[]> {
  const { data } = await apiClient.get<ApiResponse<SellerTypeDeclarationDTO[]>>(
    '/seller/compliance/declarations',
  );
  return unwrap(data, 'Failed to load your declarations');
}

export async function saveSellerTraderProfile(
  input: TraderProfileInput,
): Promise<TraderProfileDTO> {
  const { data } = await apiClient.put<ApiResponse<TraderProfileDTO>>(
    '/seller/compliance/trader',
    input,
  );
  return unwrap(data, 'Failed to save your trader information');
}

export async function submitSellerTraderProfile(): Promise<TraderProfileDTO> {
  const { data } = await apiClient.post<ApiResponse<TraderProfileDTO>>(
    '/seller/compliance/trader/submit',
    {},
  );
  return unwrap(data, 'Failed to submit your trader information');
}

/** The seller's own listings, for choosing which one a safety form is for. */
export async function fetchMyListingsForSafety(): Promise<Pick<Listing, 'id' | 'title'>[]> {
  const { data } = await apiClient.get<ApiResponse<Listing[]>>('/seller/listings', {
    params: { limit: 50 },
  });
  return unwrap(data, 'Failed to load your listings').map(({ id, title }) => ({ id, title }));
}

/** `null` when nothing is recorded yet (the server answers 404). */
export async function fetchListingSafety(
  listingId: string,
): Promise<ListingTraderSafetyDTO | null> {
  try {
    const { data } = await apiClient.get<ApiResponse<ListingTraderSafetyDTO>>(
      `/seller/compliance/listings/${listingId}/safety`,
    );
    return unwrap(data, 'Failed to load the product safety information');
  } catch (error) {
    if ((error as { response?: { status?: number } }).response?.status === 404) return null;
    throw error;
  }
}

export async function saveListingSafety(
  listingId: string,
  input: ListingTraderSafetyInput,
): Promise<ListingTraderSafetyDTO> {
  const { data } = await apiClient.put<ApiResponse<ListingTraderSafetyDTO>>(
    `/seller/compliance/listings/${listingId}/safety`,
    input,
  );
  return unwrap(data, 'Failed to save the product safety information');
}
