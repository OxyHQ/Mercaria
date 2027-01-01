/**
 * `/notices/*` — notice and action for everybody (DSA Art. 16, 20), with NO
 * account. `optionalAuth` only identifies a signed-in caller; nothing here is
 * refused for lacking a session.
 *
 * Its own rate-limit scope: the surface accepts anonymous writes, so it is the
 * one most worth bounding tightly, and sharing `reports` would let a flood here
 * exhaust signed-in reporters' budget (or the reverse).
 */

import { Router } from 'express';
import { optionalAuth } from '../middleware/auth.js';
import { makeRateLimiter } from '../lib/rate-limit.js';
import { validateBody } from '../middleware/validate.js';
import {
  submitDsaComplaintSchema,
  submitDsaNoticeSchema,
} from '../middleware/dsa-notice-schemas.js';
import {
  getNoticeStatusHandler,
  submitComplaintHandler,
  submitNoticeHandler,
} from '../controllers/dsa-notices.controller.js';

const router = Router();

router.use(
  makeRateLimiter('notices', { anonymousMax: 30, authenticatedMax: 60, windowMs: 60 * 60 * 1_000 }),
  optionalAuth,
);

router.post('/', validateBody(submitDsaNoticeSchema), submitNoticeHandler);
// Registered before `/:reference` so "complaints" is not read as a reference.
router.post('/complaints', validateBody(submitDsaComplaintSchema), submitComplaintHandler);
router.get('/:reference', getNoticeStatusHandler);

export default router;
