/**
 * A seller's DAC7 tax profile. Saved by the seller (or a store's `store:manage`
 * holder); returned to them MASKED; unmasked only in the operator export, which
 * audits the read. Saving answers every open collection request of that seller.
 */

import type { Dac7OwnerType, Dac7TaxProfileDTO, Dac7TaxProfileInput } from '@mercaria/shared-types';
import { getDb } from '../../db/postgres.js';
import {
  findTaxProfile,
  markRequestsProvided,
  upsertTaxProfile,
  type TaxProfileRecord,
} from '../../db/dac7/dac7Repository.js';
import { validationError } from '../../lib/errors/error-codes.js';
import { maskIdentifier } from './masking.js';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function validate(input: Dac7TaxProfileInput, now: Date): void {
  if (input.tinCountry.length !== 2 || input.address.country.length !== 2) {
    throw validationError('Country codes must be ISO 3166-1 alpha-2');
  }
  if (input.sellerKind === 'individual') {
    if (!input.dateOfBirth || !ISO_DATE.test(input.dateOfBirth)) {
      throw validationError('An individual must give their date of birth as YYYY-MM-DD');
    }
    const born = new Date(`${input.dateOfBirth}T00:00:00Z`);
    if (Number.isNaN(born.getTime()) || born > now) {
      throw validationError('The date of birth is not a valid past date');
    }
  } else if (!input.businessRegistrationNumber?.trim()) {
    throw validationError('An entity must give its business registration number');
  }
}

export function toTaxProfileDTO(row: TaxProfileRecord): Dac7TaxProfileDTO {
  return {
    ownerType: row.ownerType,
    ownerId: row.ownerId,
    sellerKind: row.sellerKind,
    tinMasked: maskIdentifier(row.tin),
    tinCountry: row.tinCountry,
    ...(row.vatNumber ? { vatNumber: row.vatNumber } : {}),
    dateOfBirthProvided: row.dateOfBirth !== null,
    ...(row.businessRegistrationNumber
      ? { businessRegistrationNumber: row.businessRegistrationNumber }
      : {}),
    address: {
      line1: row.addressLine1,
      ...(row.addressLine2 ? { line2: row.addressLine2 } : {}),
      city: row.addressCity,
      ...(row.addressRegion ? { region: row.addressRegion } : {}),
      postalCode: row.addressPostalCode,
      country: row.addressCountry,
    },
    financialAccountMasked: maskIdentifier(row.financialAccountIdentifier),
    providedAt: row.providedAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function getTaxProfileView(
  ownerType: Dac7OwnerType,
  ownerId: string,
): Promise<Dac7TaxProfileDTO | null> {
  const row = await findTaxProfile(ownerType, ownerId);
  return row ? toTaxProfileDTO(row) : null;
}

export async function saveTaxProfile(
  ownerType: Dac7OwnerType,
  ownerId: string,
  input: Dac7TaxProfileInput,
  now: Date = new Date(),
): Promise<Dac7TaxProfileDTO> {
  validate(input, now);
  const row = await getDb().transaction(async (tx) => {
    const saved = await upsertTaxProfile(tx, ownerType, ownerId, {
      sellerKind: input.sellerKind,
      tin: input.tin.trim(),
      tinCountry: input.tinCountry.toUpperCase(),
      vatNumber: input.vatNumber?.trim() || null,
      dateOfBirth: input.sellerKind === 'individual' ? (input.dateOfBirth ?? null) : null,
      businessRegistrationNumber:
        input.sellerKind === 'entity' ? (input.businessRegistrationNumber?.trim() ?? null) : null,
      addressLine1: input.address.line1.trim(),
      addressLine2: input.address.line2?.trim() || null,
      addressCity: input.address.city.trim(),
      addressRegion: input.address.region?.trim() || null,
      addressPostalCode: input.address.postalCode.trim(),
      addressCountry: input.address.country.toUpperCase(),
      financialAccountIdentifier: input.financialAccountIdentifier.replace(/\s+/g, ''),
      providedAt: now,
    });
    await markRequestsProvided(tx, ownerType, ownerId, now);
    return saved;
  });
  return toTaxProfileDTO(row);
}
