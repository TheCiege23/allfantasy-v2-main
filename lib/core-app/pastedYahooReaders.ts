import type { PastedYahooLeague } from '@/lib/league-import/yahoo/pastedYahooLeague'

type StoredYahooLeague = { platformLeagueId: string; season: number; sport: string }

/**
 * The people in a Yahoo league whose own Yahoo connection could read it, by the same rule the sync uses.
 * Loaded on demand: the sync's reader pulls in every platform's importer, and only a pasted league needs this.
 */
export async function yahooReadersOf(league: StoredYahooLeague): Promise<string[]> {
  const { resolveStoredCredentialUserIds } = await import('@/lib/import-os/collector/normalizedLoader')
  return resolveStoredCredentialUserIds({
    runKey: `yahoo:${league.platformLeagueId}:${league.season}`,
    provider: 'yahoo',
    externalLeagueId: league.platformLeagueId,
    season: league.season,
    sport: league.sport,
  })
}

/**
 * Sync keys of the pasted leagues that nobody in them can bring up to date yet, because nobody has connected
 * Yahoo. A sync of one can only fail, every time, so "Sync now" leaves them out until somebody does.
 * Costs nothing for an account with no pasted league.
 */
export async function pastedLeaguesNobodyCanRead(leagues: readonly unknown[]): Promise<Set<string>> {
  const unreadable = new Set<string>()
  for (const league of leagues as Array<Partial<StoredYahooLeague> & { pasted?: PastedYahooLeague | null }>) {
    const { platformLeagueId, season, sport } = league
    if (!league.pasted || !platformLeagueId) continue
    const readers = await yahooReadersOf({ platformLeagueId, season: Number(season), sport: String(sport) })
    if (readers.length === 0) unreadable.add(`yahoo:${platformLeagueId}`)
  }
  return unreadable
}
