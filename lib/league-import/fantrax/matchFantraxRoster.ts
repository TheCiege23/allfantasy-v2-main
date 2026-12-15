/** Match the picker label against league metadata before looking up the roster.
 * Fantrax may decorate roster names with rankings or use a different alphabet.
 * A known team ID is authoritative even if a different team now has its old name.
 */
export function matchFantraxRoster<T extends { teamId: string; teamName: string }>(
  rosters: readonly T[],
  teams: Record<string, { id: string; name: string }> | null | undefined,
  chosen: string,
  knownId?: string | null,
): T | undefined {
  const normalized = chosen.trim().toLowerCase()
  const matches = Object.values(teams ?? {}).filter(team =>
    normalized && team?.name?.trim().toLowerCase() === normalized,
  )
  const stored = knownId?.trim()
  if (!stored && (matches.length > 1 || !normalized)) return undefined
  const id = stored || matches[0]?.id?.trim()
  const candidates = id
    ? rosters.filter(row => row.teamId === id)
    : rosters.filter(row => row.teamName.trim().toLowerCase() === normalized)
  return candidates.length === 1 ? candidates[0] : undefined
}
