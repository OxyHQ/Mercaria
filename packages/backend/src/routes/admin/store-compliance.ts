import { Router } from 'express';
import { validateBody } from '../../middleware/validate.js';
import { requireStorePermission } from '../../middleware/store-authz.js';
import {
  listingTraderSafetySchema,
  traderProfileSchema,
} from '../../middleware/seller-compliance-schemas.js';
import {
  getStoreListingSafetyHandler,
  getStoreTraderHandler,
  putStoreListingSafetyHandler,
  putStoreTraderHandler,
  submitStoreTraderHandler,
} from '../../controllers/admin/store-compliance.controller.js';

/**
 * A store's trader identity and its listings' product-safety facts (DSA Art. 30-31),
 * mounted at `/admin/stores/:storeId/compliance`. The parent has authenticated the
 * caller and loaded the store.
 *
 * The trader profile is the store's legal identity, so writing it takes `store:manage`
 * (the permission fee acceptance and payment onboarding use, and the one `admin` lacks).
 * Product-safety facts belong to a listing and ride `products:write`.
 */
const router = Router({ mergeParams: true });

router.get('/trader', requireStorePermission('store:manage'), getStoreTraderHandler);
router.put(
  '/trader',
  requireStorePermission('store:manage'),
  validateBody(traderProfileSchema),
  putStoreTraderHandler,
);
router.post('/trader/submit', requireStorePermission('store:manage'), submitStoreTraderHandler);
router.get(
  '/listings/:listingId/safety',
  requireStorePermission('products:read'),
  getStoreListingSafetyHandler,
);
router.put(
  '/listings/:listingId/safety',
  requireStorePermission('products:write'),
  validateBody(listingTraderSafetySchema),
  putStoreListingSafetyHandler,
);

export default router;
