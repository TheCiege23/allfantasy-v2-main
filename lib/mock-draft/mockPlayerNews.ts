export type MockPlayerNewsSignal = {
  playerId: string | null
  playerName: string
  team: string | null
  adjustment: number
}

export type MockPlayerIdentity = { id: string; name: string; team: string }

const nameKey = (name: string) => name.trim().toLowerCase().normalize('NFKC').replace(/['’.]/g, '').replace(/\s+/g, ' ')
const teamKey = (team: string | null) => team?.trim().toUpperCase() ?? ''

/** Treat a recent availability report as a small tie-breaker. A clearance supersedes an earlier report. */
export function mockNewsAdjustment(headline: string): number | null {
  if (/\b(activated from|cleared to (?:play|return)|returns to (?:practice|lineup)|removed from)\b/i.test(headline)) return 0
  if (/\b(placed on (?:the )?(?:injured reserve|injured list|IR|IL)|ruled out for (?:the rest of )?the season|season-ending injury|suspended for \d+ games?)\b/i.test(headline)) return -6
  return null
}

/** The input is newest first. Never apply a report when it matches multiple players. */
export function bindMockPlayerNews(signals: readonly MockPlayerNewsSignal[], players: readonly MockPlayerIdentity[]) {
  const playersByName = new Map<string, MockPlayerIdentity[]>()
  for (const player of players) {
    const name = nameKey(player.name)
    const matches = playersByName.get(name) ?? []
    matches.push(player)
    playersByName.set(name, matches)
  }
  const adjustments = new Map<string, number>()
  for (const signal of signals) {
    const byName = playersByName.get(nameKey(signal.playerName)) ?? []
    const exact = signal.playerId ? byName.find((player) => player.id === signal.playerId) : undefined
    const team = teamKey(signal.team)
    const candidates = team ? byName.filter((player) => teamKey(player.team) === team) : byName
    const player = exact ?? (candidates.length === 1 ? candidates[0] : undefined)
    if (player && !adjustments.has(player.id)) adjustments.set(player.id, signal.adjustment)
  }
  return adjustments
}
