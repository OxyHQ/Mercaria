/**
 * The specifications a product page displays, as label/value pairs (SEO M3).
 *
 * The same selection the public attribute read serves
 * (`GET /catalog-attributes/values/product/:id`): SELECTED values only — a
 * conflicting or unparsed value is one Mercaria is not willing to state — in the
 * registry's own display order, labeled by the ACTIVE definition, and never an
 * `operator_only` attribute. The value is the source's own wording
 * (`sourceDisplayValue`), exactly what the endpoint serves with no unit
 * preference.
 *
 * A product's specifications are ONLY what the registry selected; this module
 * adds and derives nothing.
 */

import { getDb } from '../../db/postgres.js';
import { listSelectedAttributeValues } from '../../db/canonical/attributeRepository.js';
import { resolveActiveDefinition } from '../attributes/definition-registry.service.js';

export interface SeoSpecification {
  readonly name: string;
  readonly value: string;
}

/** How many rows the page carries; the full table stays in the app. */
const MAX_SPECIFICATIONS = 30;

export async function readProductSpecifications(productId: string): Promise<SeoSpecification[]> {
  const db = getDb();
  const rows = await listSelectedAttributeValues(db, 'product', [productId]);
  const out: SeoSpecification[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const definition = await resolveActiveDefinition(db, row.attributeKey);
    if (definition?.row.displayPolicy === 'operator_only') continue;
    const value = row.sourceDisplayValue.trim();
    if (value === '') continue;
    const name = definition?.row.label ?? row.attributeKey;
    // A multi-value attribute shares one key; list each value once.
    const key = `${row.attributeKey}\u0000${value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name, value });
    if (out.length >= MAX_SPECIFICATIONS) break;
  }
  return out;
}
