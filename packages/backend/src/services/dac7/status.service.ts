/** A seller's whole DAC7 standing: profile (masked), the open request, and every year's totals. */

import type {
  Dac7CollectionRequestDTO,
  Dac7OwnerType,
  Dac7SellerStatus,
} from '@mercaria/shared-types';
import { DAC7_ACTION_AFTER_DAYS } from '@mercaria/shared-types';
import {
  findOpenRequestsForOwner,
  type CollectionRequestRecord,
} from '../../db/dac7/dac7Repository.js';
import { getTaxProfileView } from './profile.service.js';
import { buildSellerYears } from './report.service.js';

export function toRequestDTO(row: CollectionRequestRecord): Dac7CollectionRequestDTO {
  return {
    year: row.year,
    status: row.status,
    initialRequestAt: row.initialRequestAt.toISOString(),
    ...(row.firstReminderAt ? { firstReminderAt: row.firstReminderAt.toISOString() } : {}),
    ...(row.secondReminderAt ? { secondReminderAt: row.secondReminderAt.toISOString() } : {}),
    actionEligibleAt: new Date(
      row.initialRequestAt.getTime() + DAC7_ACTION_AFTER_DAYS * 86_400_000,
    ).toISOString(),
    ...(row.providedAt ? { providedAt: row.providedAt.toISOString() } : {}),
    ...(row.action ? { action: row.action } : {}),
    ...(row.actionedAt ? { actionedAt: row.actionedAt.toISOString() } : {}),
  };
}

export async function getDac7Status(
  ownerType: Dac7OwnerType,
  ownerId: string,
): Promise<Dac7SellerStatus> {
  const [profile, requests, years] = await Promise.all([
    getTaxProfileView(ownerType, ownerId),
    findOpenRequestsForOwner(ownerType, ownerId),
    buildSellerYears(ownerType, ownerId),
  ]);
  const open = requests[0];
  return { profile, ...(open ? { request: toRequestDTO(open) } : {}), years };
}
