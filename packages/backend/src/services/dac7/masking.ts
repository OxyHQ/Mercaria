/** Show the last `keep` characters of an identifier and hide the rest: `••••1234`. */
export function maskIdentifier(value: string, keep = 4): string {
  const trimmed = value.replace(/\s+/g, '');
  if (trimmed.length <= keep) return '•'.repeat(trimmed.length);
  return `${'•'.repeat(Math.min(trimmed.length - keep, 8))}${trimmed.slice(-keep)}`;
}
