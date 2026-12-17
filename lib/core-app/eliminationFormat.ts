/**
 * Guillotine and survivor leagues eliminate the LOWEST score each week, so the weekly stake is
 * existential rather than a head-to-head result. Read off `League.leagueType` (and `leagueVariant`),
 * where the create wizard and the importers both record the format: no new query, no guess.
 *
 * Its own file (2026-12-15) so a caller that only needs this one answer does not load the week board
 * (lib/core-app/weekBoard.ts, which re-exports it and stays the import every existing caller uses).
 *
 * Pure.
 */
export function isEliminationFormat(leagueType: string | null | undefined): boolean {
  const t = String(leagueType ?? '').toLowerCase()
  return t.includes('guillotine') || t.includes('guilly') || t.includes('survivor')
}
