import { Router } from 'express';
import { validateBody } from '../../middleware/validate.js';
import { requireStorePermission } from '../../middleware/store-authz.js';
import { dac7TaxProfileSchema } from '../../middleware/dac7-schemas.js';
import { makeSellerHandlers } from '../../controllers/dac7.controller.js';

/**
 * A store's DAC7 tax information and yearly summary, at `/admin/stores/:storeId/tax/dac7`.
 * `store:manage`, like the trader profile and fee acceptance: it is the store's legal
 * identity. Reads are masked.
 */
const router = Router({ mergeParams: true });
const handlers = makeSellerHandlers('store');

router.get('/', requireStorePermission('store:manage'), handlers.status);
router.put(
  '/profile',
  requireStorePermission('store:manage'),
  validateBody(dac7TaxProfileSchema),
  handlers.saveProfile,
);
router.get('/years/:year', requireStorePermission('store:manage'), handlers.year);

export default router;
