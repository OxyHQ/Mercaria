/** Request bodies for seller legal type, trader profiles and the operator desk (DSA Art. 30-32). */

import { z } from 'zod';
import {
  SELLER_LEGAL_TYPES,
  TRADER_VERIFICATION_METHODS,
  TRADER_VERIFICATION_RESULTS,
  TRADER_VERIFICATION_STATUSES,
} from '@mercaria/shared-types';

const text = (max: number) => z.string().trim().min(1).max(max);

export const declareSellerTypeSchema = z.object({
  sellerType: z.enum(SELLER_LEGAL_TYPES),
  termsVersion: text(32),
});

export const traderProfileSchema = z.object({
  legalName: text(500),
  tradeName: text(500).optional(),
  address: z.object({
    line1: text(300),
    line2: text(300).optional(),
    city: text(200),
    region: text(200).optional(),
    postalCode: text(40),
    country: z.string().trim().length(2),
  }),
  phone: text(60),
  email: z.string().trim().email().max(320),
  idDocumentRef: text(300),
  register: z.discriminatedUnion('none', [
    z.object({ none: z.literal(true) }),
    z.object({ none: z.literal(false), name: text(300), number: text(120) }),
  ]),
  productComplianceCertified: z.boolean(),
});

export const listingTraderSafetySchema = z.object({
  manufacturerName: text(500),
  manufacturerContact: text(500),
  euResponsiblePerson: text(500).optional(),
  warnings: text(4_000).optional(),
  safetyInformation: text(4_000).optional(),
  productIdentifiers: z.array(text(200)).min(1).max(20),
});

export const traderVerificationSchema = z.object({
  method: z.enum(TRADER_VERIFICATION_METHODS),
  result: z.enum(TRADER_VERIFICATION_RESULTS),
  detail: text(4_000).optional(),
});

export const traderDetailSchema = z.object({ detail: text(4_000) });

export const traderListQuerySchema = z.object({
  status: z.enum(TRADER_VERIFICATION_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const illegalProductNoticeSchema = z.object({
  listingId: text(128),
  reason: text(2_000),
  redress: text(2_000),
  buyersNotified: z.number().int().min(0),
});

export const listingBuyersQuerySchema = z.object({});
