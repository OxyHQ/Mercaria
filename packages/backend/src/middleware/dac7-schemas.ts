/** Request bodies for DAC7 seller information and the operator desk (Directive 2021/514). */

import { z } from 'zod';
import {
  DAC7_REQUEST_ACTIONS,
  DAC7_REQUEST_STATUSES,
  DAC7_SELLER_KINDS,
} from '@mercaria/shared-types';

const text = (max: number) => z.string().trim().min(1).max(max);

export const dac7TaxProfileSchema = z
  .object({
    sellerKind: z.enum(DAC7_SELLER_KINDS),
    tin: text(64),
    tinCountry: z.string().trim().length(2),
    vatNumber: text(64).optional(),
    dateOfBirth: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional(),
    businessRegistrationNumber: text(120).optional(),
    address: z.object({
      line1: text(300),
      line2: text(300).optional(),
      city: text(200),
      region: text(200).optional(),
      postalCode: text(40),
      country: z.string().trim().length(2),
    }),
    financialAccountIdentifier: text(64),
  })
  .strict();

const year = z.coerce.number().int().min(2023).max(2100);
export const dac7YearParamsSchema = z.object({ year });
export const dac7RequestsQuerySchema = z.object({
  status: z.enum(DAC7_REQUEST_STATUSES).optional(),
  year: year.optional(),
});
export const dac7ActionBodySchema = z
  .object({ action: z.enum(DAC7_REQUEST_ACTIONS).default('restrict_sales') })
  .strict();
