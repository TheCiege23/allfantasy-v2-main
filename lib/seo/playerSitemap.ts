import { currentSeason, seasonUnderway } from '@/lib/player-page/seasonLine'
import { normalizeMatchName } from '@/lib/player-match/verifiedNameMatch'
import { prisma } from '@/lib/prisma'

/**
 * Which player pages the sitemap offers to search engines, beyond "he is on a team" (approved 2026-12-29).
 *
 * THE RULE IS THE SAME FOR EVERY SPORT: list a page only when it can answer its own question. Thousands of
 * pages that say "we don't know" are how a whole section stops being shown.
 *
 *   NFL             on a team (the sitemap's own filter), and once the season is well under way, has a game
 *                   this season or a season of stats on file. 212 of 3,057 fail that (2026-12-30).
 *   NBA, NHL, MLB   a Rolling Insights player with a team and a position, whose name nobody else in the sport
 *                   has, and who has played: 490 NBA, 825 NHL, 1,371 MLB (2026-12-30).
 */
export type DailySport = 'NBA' | 'NHL' | 'MLB'
export type SitemapPlayer = { name: string; sport: string; source: string; externalId: string }

/** Baseball's pages say "between seasons" all winter, so they wait for the first spring games (February 19). */
const LISTED_FROM: Record<DailySport, Date | null> = { NBA: null, NHL: null, MLB: new Date('2027-02-15T00:00:00Z') }

export function listedDailySports(now: Date): DailySport[] {
  return (Object.keys(LISTED_FROM) as DailySport[]).filter((sport) => {
    const from = LISTED_FROM[sport]
    return from === null || now >= from
  })
}

/** A player who has been in this many games has a page with numbers on it. */
const PLAYED = 5
/** Last season's regular: listed while he is hurt, and until the new season is this many games old. */
const REGULAR = 20

export type DailyCandidate = { name: string; externalId: string; team: string | null; position: string | null }

/** Pure: who is listed, from the rows. `injured` holds `normalizeMatchName` names. */
export function pickDailyPlayers(args: {
  players: readonly DailyCandidate[]
  /** Regular-season games by player id. */
  thisSeason: ReadonlyMap<string, number>
  lastSeason: ReadonlyMap<string, number>
  injured: ReadonlySet<string>
}): DailyCandidate[] {
  const { players, thisSeason, lastSeason, injured } = args
  const named = new Map<string, number>()
  for (const p of players) {
    const key = normalizeMatchName(p.name)
    named.set(key, (named.get(key) ?? 0) + 1)
  }
  // Before the season is twenty games old, most regulars have not reached five yet. Dropping them each
  // autumn and adding them back a month later would tell a search engine the pages come and go.
  const settled = Math.max(0, ...thisSeason.values()) >= REGULAR

  return players.filter((p) => {
    const name = normalizeMatchName(p.name)
    // The injury report has names, not ids. Two men with one name cannot be told apart, so neither is listed.
    if (!name || !p.team?.trim() || !p.position || (named.get(name) ?? 0) > 1) return false
    if ((thisSeason.get(p.externalId) ?? 0) >= PLAYED) return true
    return (lastSeason.get(p.externalId) ?? 0) >= REGULAR && (!settled || injured.has(name))
  })
}

async function dailyPlayers(sport: DailySport, now: Date): Promise<SitemapPlayer[]> {
  const season = currentSeason(sport, now)
  const source = 'rolling_insights'
  const [players, seasons, hurt] = await Promise.all([
    prisma.sportsPlayer.findMany({
      where: { sport, source, position: { not: null } },
      orderBy: { externalId: 'asc' },
      select: { name: true, externalId: true, team: true, position: true },
    }),
    prisma.playerSeasonStats.findMany({
      where: { sport, source, seasonType: 'regular', season: { in: [String(season), String(season - 1)] }, gamesPlayed: { gte: PLAYED } },
      select: { playerId: true, season: true, gamesPlayed: true },
    }),
    prisma.sportsInjury.findMany({
      where: { sport, fetchedAt: { gte: new Date(now.getTime() - 36 * 3_600_000) } },
      distinct: ['playerName'],
      select: { playerName: true },
    }),
  ])
  const games = (year: number) => new Map(seasons.filter((s) => s.season === String(year)).map((s) => [s.playerId, s.gamesPlayed ?? 0]))
  const picked = pickDailyPlayers({
    players,
    thisSeason: games(season),
    lastSeason: games(season - 1),
    injured: new Set(hurt.map((h) => normalizeMatchName(h.playerName))),
  })
  return picked.map((p) => ({ name: p.name, sport, source, externalId: p.externalId }))
}

/** One sport failing to load leaves the others listed. */
export async function dailySportSitemapPlayers(now: Date = new Date()): Promise<SitemapPlayer[]> {
  const lists = await Promise.all(
    listedDailySports(now).map((sport) =>
      dailyPlayers(sport, now).catch((err) => {
        console.error(`[sitemap] ${sport} players left out:`, err instanceof Error ? err.message : err)
        return [] as SitemapPlayer[]
      }),
    ),
  )
  return lists.flat()
}

/**
 * NFL players whose page could only say "we don't know". Same rule as `shouldIndexPlayerPage`'s
 * `neverPlayed`, so a page is never offered here and refused by its own robots tag.
 *
 * Returns the rows to KEEP. If the games cannot be read, everybody is kept: an outage must not empty the list.
 */
export async function withSomethingToSay<T extends { name: string; sport: string; sleeperId: string | null; position: string | null }>(
  rows: readonly T[],
  now: Date = new Date(),
): Promise<T[]> {
  if (!seasonUnderway('NFL', now)) return [...rows]
  try {
    const [games, seasons] = await Promise.all([
      prisma.playerGameStat.groupBy({ by: ['playerId'], where: { sportType: 'NFL', season: currentSeason('NFL', now) } }),
      prisma.playerSeasonStats.groupBy({ by: ['playerName'], where: { sport: 'NFL' } }),
    ])
    if (games.length === 0) return [...rows]
    const played = new Set(games.map((g) => g.playerId))
    const onFile = new Set(seasons.map((s) => normalizeMatchName(s.playerName)))
    const named = new Map<string, number>()
    for (const r of rows) if (r.sport === 'NFL') named.set(normalizeMatchName(r.name), (named.get(normalizeMatchName(r.name)) ?? 0) + 1)
    return rows.filter((r) => {
      // A team defense plays every week and is never on an injury report.
      if (r.sport !== 'NFL' || r.position === 'DEF' || !r.sleeperId || played.has(r.sleeperId)) return true
      const name = normalizeMatchName(r.name)
      return onFile.has(name) && named.get(name) === 1
    })
  } catch (err) {
    console.error('[sitemap] could not tell which NFL players have played; listing all:', err instanceof Error ? err.message : err)
    return [...rows]
  }
}
