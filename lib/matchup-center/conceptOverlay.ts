/**
 * The league format named over a matchup's score ("Format: Guillotine"), or null for a league with none.
 *
 * The stored variant is a key, and the card printed it: "Format: king_of_the_hill" (King of the Hill test,
 * 2026-12-24). Names that are not just the key with its words capitalised are listed; the rest are derived,
 * so a format added later reads as words without an entry here.
 */
const NAMES: Record<string, string> = {
  c2c: 'Campus to Canton',
  devy: 'Devy',
  dynasty_idp: 'Dynasty IDP',
  idp: 'IDP',
  king_of_the_hill: 'King of the Hill',
  merged_devy_c2c: 'Campus to Canton',
}

export function conceptOverlayLabel(leagueVariant: string | null | undefined, prefix: 'Format' | 'Concept' = 'Format'): string | null {
  const key = leagueVariant?.trim()
  if (!key) return null
  const name = NAMES[key.toLowerCase()] ?? key.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
  return `${prefix}: ${name}`
}
