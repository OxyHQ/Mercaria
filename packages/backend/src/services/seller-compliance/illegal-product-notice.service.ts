/**
 * Acting on an illegal product (DSA Art. 32).
 *
 * When Mercaria learns a product offered to consumers was illegal, it must tell
 * the consumers who bought it in the last SIX MONTHS — the trader's identity, the
 * fact, any redress — and, where it cannot reach them all, publish the same in an
 * easily accessible place for six months.
 *
 * This is the OPERATOR's tool: find the buyers, record how many were told, and
 * publish the notice. Mercaria writes to nobody from here; telling a buyer goes
 * through the existing notification channel and the operator records the count.
 * Guest and external-origin buyers have no Oxy account to write to, so they are
 * reported as not contactable — which is exactly the case the public notice covers.
 */

import type { IllegalProductNoticeDTO, ListingBuyerContactDTO } from '@mercaria/shared-types';
import { ILLEGAL_PRODUCT_NOTICE_MONTHS } from '@mercaria/shared-types';
import { getDb } from '../../db/postgres.js';
import {
  findListingBuyers,
  findListingForNotice,
  findTraderProfile,
  insertIllegalProductNotice,
  listActiveIllegalProductNotices,
  type IllegalProductNoticeRecord,
} from '../../db/sellerCompliance/sellerComplianceRepository.js';
import { notFound, validationError } from '../../lib/errors/error-codes.js';
import { addMonths } from './trader-profile.service.js';

export function toNoticeDTO(row: IllegalProductNoticeRecord): IllegalProductNoticeDTO {
  return {
    id: row.id,
    listingId: row.listingId,
    productTitle: row.productTitle,
    traderName: row.traderName,
    reason: row.reason,
    redress: row.redress,
    publishedAt: row.publishedAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
  };
}

/** Buyers of one listing in the last six months, for the operator to contact. */
export async function findBuyersForIllegalListing(
  listingId: string,
  now: Date = new Date(),
): Promise<{ buyers: ListingBuyerContactDTO[]; since: string }> {
  const listing = await findListingForNotice(listingId);
  if (!listing) throw notFound('No such listing');
  const since = addMonths(now, -ILLEGAL_PRODUCT_NOTICE_MONTHS);
  const rows = await findListingBuyers(listingId, since);
  return {
    since: since.toISOString(),
    buyers: rows.map((row) => ({
      orderId: row.orderId,
      ...(row.buyerOxyUserId ? { buyerOxyUserId: row.buyerOxyUserId } : {}),
      contactable: row.buyerOxyUserId !== null,
      purchasedAt: row.purchasedAt.toISOString(),
    })),
  };
}

/**
 * Publish the six-month public notice. `buyersNotified` is what the operator did
 * (it is recorded, not computed); `buyersFound` is measured here so the record
 * cannot claim more buyers were told than existed.
 */
export async function publishIllegalProductNotice(
  operatorOxyUserId: string,
  input: { listingId: string; reason: string; redress: string; buyersNotified: number },
  now: Date = new Date(),
): Promise<IllegalProductNoticeDTO> {
  const listing = await findListingForNotice(input.listingId);
  if (!listing) throw notFound('No such listing');
  const { buyers } = await findBuyersForIllegalListing(input.listingId, now);
  if (input.buyersNotified > buyers.length || input.buyersNotified < 0) {
    throw validationError('buyersNotified cannot exceed the number of buyers found');
  }
  const trader = listing.storeId
    ? await findTraderProfile('store', listing.storeId)
    : listing.oxyUserId
      ? await findTraderProfile('user', listing.oxyUserId)
      : null;
  const row = await insertIllegalProductNotice(getDb(), {
    listingId: listing.id,
    productTitle: listing.title,
    traderName: trader?.legalName ?? 'Unidentified seller',
    reason: input.reason,
    redress: input.redress,
    buyersFound: buyers.length,
    buyersNotified: input.buyersNotified,
    operatorOxyUserId,
    publishedAt: now,
    expiresAt: addMonths(now, ILLEGAL_PRODUCT_NOTICE_MONTHS),
  });
  return toNoticeDTO(row);
}

/** The notices still inside their six months — public. */
export async function listPublicIllegalProductNotices(
  now: Date = new Date(),
): Promise<IllegalProductNoticeDTO[]> {
  return (await listActiveIllegalProductNotices(now)).map(toNoticeDTO);
}
