import type { SellerPublishBlock } from '@mercaria/shared-types';

/**
 * The words for each reason a publication was refused for seller-compliance reasons.
 * KEYS in a `Record` over the closed set: a new `SellerPublishBlock` fails `tsc` here
 * rather than rendering an unexplained refusal.
 */
export const PUBLISH_BLOCK_KEYS: Readonly<Record<SellerPublishBlock, string>> = {
  seller_type_declaration_required: 'sellerCompliance.blocked.declaration',
  seller_type_reprompt_required: 'sellerCompliance.blocked.reprompt',
  trader_verification_required: 'sellerCompliance.blocked.verification',
  trader_suspended: 'sellerCompliance.blocked.suspended',
  dac7_information_required: 'sellerCompliance.blocked.dac7',
};
