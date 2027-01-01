import { randomBytes } from 'node:crypto';

/** Crockford base32 without I, L, O, U: a reference is read aloud and typed by hand. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * An unguessable public reference: `NA-` a notice, `SR-` a statement of reasons,
 * `CP-` a complaint. 60 bits of randomness (12 characters): the notice page is
 * public and unauthenticated, so the reference is what stops a stranger reading
 * somebody else's outcome, and it is rate limited as well.
 */
export function newReference(prefix: 'NA' | 'SR' | 'CP'): string {
  const bytes = randomBytes(12);
  let out = '';
  for (const byte of bytes) out += ALPHABET[byte % 32];
  return `${prefix}-${out}`;
}

export function isReference(value: string, prefix: 'NA' | 'SR' | 'CP'): boolean {
  return new RegExp(`^${prefix}-[${ALPHABET}]{12}$`).test(value);
}
