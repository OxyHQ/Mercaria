/**
 * The annual DAC7 report and the seller's own copy of it.
 *
 * `buildAnnualReport` is the OPERATOR's: it returns every reportable seller of the
 * year with their identifiers UNMASKED, and writes a `dac7_access_events` row naming
 * the operator, the purpose and how many sellers it read, in the same transaction as
 * the read. A reportable seller with no profile (or an incomplete one) is INCLUDED
 * and flagged in `missing`, never dropped: a silent omission is the one failure here
 * that cannot be seen afterwards.
 *
 * `buildSellerCopy` is the seller's: the same figures and what would be reported,
 * with the TIN and the account masked.
 */

import type { Dac7OwnerType, Dac7ReportRow, Dac7YearSummaryDTO } from '@mercaria/shared-types';
import { getDb } from '../../db/postgres.js';
import {
  findQuartersForSeller,
  findQuartersForYear,
  findTaxProfile,
  findTaxProfilesForReport,
  recordAccess,
  type TaxProfileRecord,
} from '../../db/dac7/dac7Repository.js';
import { buildYearSummary, toQuarterDTO } from './summary.js';

function missingFor(profile: TaxProfileRecord | undefined): string[] {
  if (!profile) return ['profile'];
  const missing: string[] = [];
  if (!profile.tin) missing.push('tin');
  if (profile.sellerKind === 'individual' && !profile.dateOfBirth) missing.push('dateOfBirth');
  if (profile.sellerKind === 'entity' && !profile.businessRegistrationNumber) {
    missing.push('businessRegistrationNumber');
  }
  if (!profile.financialAccountIdentifier) missing.push('financialAccountIdentifier');
  return missing;
}

function rowFor(
  ownerType: Dac7OwnerType,
  ownerId: string,
  year: number,
  quarters: ReturnType<typeof toQuarterDTO>[],
  profile: TaxProfileRecord | undefined,
): Dac7ReportRow {
  return {
    ownerType,
    ownerId,
    sellerKind: profile?.sellerKind ?? 'individual',
    tin: profile?.tin ?? null,
    tinCountry: profile?.tinCountry ?? null,
    vatNumber: profile?.vatNumber ?? null,
    dateOfBirth: profile?.dateOfBirth ?? null,
    businessRegistrationNumber: profile?.businessRegistrationNumber ?? null,
    address: profile
      ? {
          line1: profile.addressLine1,
          ...(profile.addressLine2 ? { line2: profile.addressLine2 } : {}),
          city: profile.addressCity,
          ...(profile.addressRegion ? { region: profile.addressRegion } : {}),
          postalCode: profile.addressPostalCode,
          country: profile.addressCountry,
        }
      : null,
    financialAccountIdentifier: profile?.financialAccountIdentifier ?? null,
    year,
    quarters,
    missing: missingFor(profile),
  };
}

/** Every reportable seller of `year`, unmasked, audited. */
export async function buildAnnualReport(
  year: number,
  operatorOxyUserId: string,
): Promise<Dac7ReportRow[]> {
  const quarterRows = await findQuartersForYear(year);
  const byOwner = new Map<string, ReturnType<typeof toQuarterDTO>[]>();
  for (const row of quarterRows) {
    const key = `${row.ownerType}:${row.ownerId}`;
    byOwner.set(key, [...(byOwner.get(key) ?? []), toQuarterDTO(row)]);
  }
  const owners = [...byOwner.entries()]
    .filter(([, quarters]) => buildYearSummary(year, quarters, true).reportable)
    .map(([key, quarters]) => {
      const [ownerType, ...rest] = key.split(':');
      return { ownerType: ownerType as Dac7OwnerType, ownerId: rest.join(':'), quarters };
    });

  return getDb().transaction(async (tx) => {
    const profiles = await findTaxProfilesForReport(owners, tx);
    const byKey = new Map(profiles.map((p) => [`${p.ownerType}:${p.ownerId}`, p]));
    await recordAccess(tx, {
      operatorOxyUserId,
      purpose: 'annual_report',
      year,
      sellersRead: profiles.length,
    });
    return owners.map((owner) =>
      rowFor(
        owner.ownerType,
        owner.ownerId,
        year,
        owner.quarters,
        byKey.get(`${owner.ownerType}:${owner.ownerId}`),
      ),
    );
  });
}

const CSV_COLUMNS = [
  'owner_type',
  'owner_id',
  'seller_kind',
  'tin',
  'tin_country',
  'vat_number',
  'date_of_birth',
  'business_registration_number',
  'address_line1',
  'address_city',
  'address_postal_code',
  'address_country',
  'financial_account_identifier',
  'year',
  'quarter',
  'currency',
  'sales_count',
  'consideration_minor_units',
  'fees_minor_units',
  'missing',
] as const;

/** Quote a CSV field, and stop a leading `=`, `+`, `-` or `@` being read as a formula. */
function csvCell(value: string | number | null): string {
  if (value === null) return '';
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** One row per seller, quarter and currency — the shape a filing is built from. */
export function reportToCsv(rows: readonly Dac7ReportRow[]): string {
  const lines: string[] = [CSV_COLUMNS.join(',')];
  for (const row of rows) {
    for (const q of row.quarters) {
      lines.push(
        [
          row.ownerType,
          row.ownerId,
          row.sellerKind,
          row.tin,
          row.tinCountry,
          row.vatNumber,
          row.dateOfBirth,
          row.businessRegistrationNumber,
          row.address?.line1 ?? null,
          row.address?.city ?? null,
          row.address?.postalCode ?? null,
          row.address?.country ?? null,
          row.financialAccountIdentifier,
          row.year,
          q.quarter,
          q.currency,
          q.salesCount,
          q.considerationAmount,
          q.feesAmount,
          row.missing.join(' '),
        ]
          .map(csvCell)
          .join(','),
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

/** The seller's copy: the year's figures, whether they are reported, and what is on file, masked. */
export async function buildSellerYear(
  ownerType: Dac7OwnerType,
  ownerId: string,
  year: number,
): Promise<Dac7YearSummaryDTO> {
  const [quarters, profile] = await Promise.all([
    findQuartersForSeller(ownerType, ownerId),
    findTaxProfile(ownerType, ownerId),
  ]);
  return buildYearSummary(
    year,
    quarters.filter((row) => row.year === year).map(toQuarterDTO),
    profile !== null,
  );
}

/** Every year the seller has sales in, for their settings screen. */
export async function buildSellerYears(
  ownerType: Dac7OwnerType,
  ownerId: string,
): Promise<Dac7YearSummaryDTO[]> {
  const [quarters, profile] = await Promise.all([
    findQuartersForSeller(ownerType, ownerId),
    findTaxProfile(ownerType, ownerId),
  ]);
  const years = [...new Set(quarters.map((row) => row.year))].sort((a, b) => b - a);
  return years.map((year) =>
    buildYearSummary(
      year,
      quarters.filter((row) => row.year === year).map(toQuarterDTO),
      profile !== null,
    ),
  );
}
