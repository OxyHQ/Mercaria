/**
 * What a buyer is shown about WHO is selling (DSA Art. 31; Omnibus Directive).
 *
 * `sellerType` on every listing, and for a trader the identity and product-safety
 * facts — on the listing, so a buyer needs no second click. The identification
 * document reference, the verification method and the audit trail are never part
 * of it (`PROTECTED_COLUMNS.trader_profiles`).
 *
 * A store is always a trader, declared or not. An individual is whatever they
 * declared, and ABSENT when they have not: a legacy private seller who has not
 * yet declared is not labelled on their behalf, because a label is a legal claim
 * and Mercaria does not know it. The publish gate asks them at their next listing.
 */

import type {
  ListingTraderSafetyInput,
  PublicTraderIdentity,
  SellerLegalType,
} from '@mercaria/shared-types';
import {
  findListingTraderSafetyByListingIds,
  findTraderProfilesByOwners,
  type ListingTraderSafetyRecord,
  type TraderProfilePublicRecord,
} from '../../db/sellerCompliance/sellerComplianceRepository.js';
import { recordRegister } from './trader-profile.service.js';

export function toPublicTraderIdentity(row: TraderProfilePublicRecord): PublicTraderIdentity {
  return {
    legalName: row.legalName,
    ...(row.tradeName ? { tradeName: row.tradeName } : {}),
    address: {
      line1: row.addressLine1,
      ...(row.addressLine2 ? { line2: row.addressLine2 } : {}),
      city: row.addressCity,
      ...(row.addressRegion ? { region: row.addressRegion } : {}),
      postalCode: row.addressPostalCode,
      country: row.addressCountry,
    },
    phone: row.phone,
    email: row.email,
    register: recordRegister(row),
  };
}

export function toPublicSafety(row: ListingTraderSafetyRecord): ListingTraderSafetyInput {
  return {
    manufacturerName: row.manufacturerName,
    manufacturerContact: row.manufacturerContact,
    ...(row.euResponsiblePerson ? { euResponsiblePerson: row.euResponsiblePerson } : {}),
    ...(row.warnings ? { warnings: row.warnings } : {}),
    ...(row.safetyInformation ? { safetyInformation: row.safetyInformation } : {}),
    productIdentifiers: row.productIdentifiers,
  };
}

/** Everything a listing page needs about its sellers, for a whole page of listings. */
export interface PublicSellerFacts {
  /** `user:<oxyUserId>` / `store:<storeId>` → identity; only for owners with a profile. */
  readonly traderByOwnerKey: ReadonlyMap<string, PublicTraderIdentity>;
  readonly safetyByListingId: ReadonlyMap<string, ListingTraderSafetyInput>;
}

export async function loadPublicSellerFacts(
  userIds: readonly string[],
  storeIds: readonly string[],
  listingIds: readonly string[],
): Promise<PublicSellerFacts> {
  const [users, stores, safety] = await Promise.all([
    findTraderProfilesByOwners('user', userIds),
    findTraderProfilesByOwners('store', storeIds),
    findListingTraderSafetyByListingIds(listingIds),
  ]);
  const traderByOwnerKey = new Map<string, PublicTraderIdentity>();
  for (const row of [...users, ...stores]) {
    // A draft was never submitted: it is not something a buyer should be shown.
    if (row.status === 'draft') continue;
    traderByOwnerKey.set(`${row.ownerType}:${row.ownerId}`, toPublicTraderIdentity(row));
  }
  return {
    traderByOwnerKey,
    safetyByListingId: new Map(safety.map((row) => [row.listingId, toPublicSafety(row)])),
  };
}

/** A listing's seller type from its owner and the seller's declaration. */
export function resolveSellerType(
  ownerType: 'user' | 'store',
  declared: SellerLegalType | null | undefined,
): SellerLegalType | undefined {
  if (ownerType === 'store') return 'trader';
  return declared ?? undefined;
}
