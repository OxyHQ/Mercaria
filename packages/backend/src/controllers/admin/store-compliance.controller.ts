/**
 * A store's trader profile and its listings' product-safety facts (DSA Art. 30-31),
 * at `/admin/stores/:storeId/compliance`. The store is `req.store` (`loadStore`); a
 * store is always a trader, so it has a profile and no declaration. The actor on the
 * audit trail is the signed-in person, never the store.
 */

import type { Request, Response } from 'express';
import { getRequiredOxyUserId } from '@oxy.so/core/server';
import type {
  ListingTraderSafetyDTO,
  ListingTraderSafetyInput,
  TraderProfileInput,
} from '@mercaria/shared-types';
import { getDb } from '../../db/postgres.js';
import { findListingById } from '../../db/catalog/listingRepository.js';
import {
  findListingTraderSafety,
  upsertListingTraderSafety,
} from '../../db/sellerCompliance/sellerComplianceRepository.js';
import {
  getTraderProfileView,
  saveTraderProfile,
  submitTraderProfile,
} from '../../services/seller-compliance/trader-profile.service.js';
import { toPublicSafety } from '../../services/seller-compliance/public-identity.js';
import { sendSuccess } from '../../utils/api-response.js';
import { routeParam } from '../../utils/request.js';
import { log } from '../../lib/logger.js';
import { notFound, respondWithError } from '../../lib/errors/error-codes.js';

function storeId(req: Request): string {
  const store = req.store;
  if (!store) throw notFound('Store not loaded');
  return store.id;
}

/** GET …/trader — the store's trader profile, or `null` when it has not started one. */
export async function getStoreTraderHandler(req: Request, res: Response): Promise<void> {
  try {
    sendSuccess(res, await getTraderProfileView('store', storeId(req)));
  } catch (err) {
    respondWithError(res, err, 'Failed to load the trader information');
  }
}

/** PUT …/trader */
export async function putStoreTraderHandler(req: Request, res: Response): Promise<void> {
  try {
    sendSuccess(
      res,
      await saveTraderProfile(
        'store',
        storeId(req),
        req.body as TraderProfileInput,
        getRequiredOxyUserId(req),
      ),
    );
  } catch (err) {
    log.general.error({ err }, 'Failed to save store trader profile');
    respondWithError(res, err, 'Failed to save the trader information');
  }
}

/** POST …/trader/submit */
export async function submitStoreTraderHandler(req: Request, res: Response): Promise<void> {
  try {
    sendSuccess(res, await submitTraderProfile('store', storeId(req), getRequiredOxyUserId(req)));
  } catch (err) {
    log.general.error({ err }, 'Failed to submit store trader profile');
    respondWithError(res, err, 'Failed to submit the trader information');
  }
}

/** The listing must be this store's own. */
async function loadStoreListingId(req: Request): Promise<string> {
  const listing = await findListingById(routeParam(req, 'listingId'));
  if (!listing || listing.ownerType !== 'store' || listing.storeId !== storeId(req)) {
    throw notFound('Listing not found');
  }
  return listing.id;
}

/** GET …/listings/:listingId/safety */
export async function getStoreListingSafetyHandler(req: Request, res: Response): Promise<void> {
  try {
    const listingId = await loadStoreListingId(req);
    const row = await findListingTraderSafety(listingId);
    if (!row) throw notFound('No product safety information recorded for this listing');
    sendSuccess(res, {
      listingId: row.listingId,
      ...toPublicSafety(row),
      updatedAt: row.updatedAt.toISOString(),
    } satisfies ListingTraderSafetyDTO);
  } catch (err) {
    respondWithError(res, err, 'Failed to load the product safety information');
  }
}

/** PUT …/listings/:listingId/safety */
export async function putStoreListingSafetyHandler(req: Request, res: Response): Promise<void> {
  try {
    const listingId = await loadStoreListingId(req);
    const body = req.body as ListingTraderSafetyInput;
    const row = await upsertListingTraderSafety(getDb(), listingId, {
      manufacturerName: body.manufacturerName,
      manufacturerContact: body.manufacturerContact,
      euResponsiblePerson: body.euResponsiblePerson ?? null,
      warnings: body.warnings ?? null,
      safetyInformation: body.safetyInformation ?? null,
      productIdentifiers: [...body.productIdentifiers],
    });
    sendSuccess(res, {
      listingId: row.listingId,
      ...toPublicSafety(row),
      updatedAt: row.updatedAt.toISOString(),
    } satisfies ListingTraderSafetyDTO);
  } catch (err) {
    log.general.error({ err }, 'Failed to save store listing safety');
    respondWithError(res, err, 'Failed to save the product safety information');
  }
}
