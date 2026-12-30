import { lookupProjections } from '@/lib/core-app/playerProjections'
import { resolveInjuryFacts } from '@/lib/injuries/injuryReadPort'
import { currentSeason, seasonUnderway } from '@/lib/player-page/seasonLine'
import { isHurt, standingFor } from '@/lib/player-page/standing'
import { normalizeMatchName } from '@/lib/player-match/verifiedNameMatch'
import { prisma } from '@/lib/prisma'

/**
 * Which player pages the sitemap offers to search engines, beyond "he is on a team" (approved 2026-12-29).
 *
 * THE RULE IS THE SAME FOR EVERY SPORT: list a page only when it can answer its own question. Thousands of
 * pages that say "we don't know" are how a whole section stops being shown.
 *
 *   NFL             on a team (the sitemap's own filter), and once the season is well under way, has been in an
 *                   NFL game, is projected for one or is hurt. See `withSomethingToSay`. 426 of 3,069
 *                   fail that (2026-12-30).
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
 * What each player's own page will find, by Sleeper id.
 *
 * `ownSeason`: it shows a season of stats. The same match `getPlayerDetail` makes: by the player's own (feed,
 * number) pairs, or by name when no other Sleeper player has it.
 * `noTeam`: it says he is on no team. The page reads one row, `sleeper:<id>`. The caller's rows take a team
 * from any feed, and TheSportsDB has Cole Burgess with the Steelers when Sleeper has him on no team.
 */
async function whatPagesShow(): Promise<{ ownSeason: ReadonlySet<string>; noTeam: ReadonlySet<string> }> {
  const [people, seasons] = await Promise.all([
    prisma.sportsPlayer.findMany({ where: { sport: 'NFL', sleeperId: { not: null } }, select: { name: true, sleeperId: true, source: true, externalId: true, team: true } }),
    prisma.playerSeasonStats.groupBy({ by: ['source', 'playerId', 'playerName'], where: { sport: 'NFL' } }),
  ])
  const numbers = new Set(seasons.map((s) => `${s.source}|${s.playerId}`))
  const names = new Set(seasons.map((s) => s.playerName.toLowerCase()))
  const holders = new Map<string, Set<string>>()
  for (const p of people) {
    const name = p.name.toLowerCase()
    holders.set(name, (holders.get(name) ?? new Set()).add(p.sleeperId!))
  }
  const own = people.filter((p) => {
    const name = p.name.toLowerCase()
    return numbers.has(`${p.source}|${p.externalId}`) || (names.has(name) && holders.get(name)!.size === 1)
  })
  const noTeam = people.filter((p) => p.externalId === `sleeper:${p.sleeperId}` && !p.team?.trim())
  return { ownSeason: new Set(own.map((p) => p.sleeperId!)), noTeam: new Set(noTeam.map((p) => p.sleeperId!)) }
}

/**
 * NFL players with something on their page. Same rule as `shouldIndexPlayerPage`, so a page is not offered here
 * and then refused by its own robots tag. A player is kept for any ONE of these:
 *
 *   1. he is projected for points this week;
 *   2. he has been with a team this season and has got into an NFL game in any season we hold, by his own id, and
 *      his page has him on a team now;
 *   3. his page shows a season of stats, and nobody else on this list has his name;
 *   4. the injury report says he will miss the game or may, his page has him on a team, and nobody else on this list
 *      has his name. A rookie on injured reserve has never played, and "No, he is on injured reserve" is the answer
 *      people came for.
 *
 * ⚠ A GAME ROW IS NOT A GAME PLAYED. Sleeper writes one every week for men who never leave the sideline,
 * holding only `gms_active` and a rank of 999. `gp` is what says he got in.
 *
 * ⚠ STATS ALONE HIDE REAL PLAYERS. A lineman has no stat line, so 59 men with NFL games behind them had no
 * season on file and nothing this year (2026-12-30): Jonah Williams started for the Saints a year ago. That is (2).
 *
 * ⚠ THE NAME CHECK IN (3) AND (4) KEEPS OLD DUPLICATES OUT. Damar Hamlin has two Sleeper ids: 7787, who plays every week,
 * and 6979, an abandoned one that still carries his team and his seasons. (2) lists the first by id. Without
 * the name check the second would be listed beside him.
 *
 * Returns the rows to KEEP. If the games or the injury report cannot be read, everybody is kept: an outage must
 * not empty the list.
 */
export async function withSomethingToSay<T extends { name: string; sport: string; sleeperId: string | null; position: string | null; team: string | null }>(
  rows: readonly T[],
  now: Date = new Date(),
): Promise<T[]> {
  if (!seasonUnderway('NFL', now)) return [...rows]
  try {
    const { ownSeason, noTeam } = await whatPagesShow()
    const named = new Map<string, number>()
    for (const r of rows) if (r.sport === 'NFL') named.set(normalizeMatchName(r.name), (named.get(normalizeMatchName(r.name)) ?? 0) + 1)
    const alone = (r: T) => named.get(normalizeMatchName(r.name)) === 1
    // Only the men without (3) need their games read. Asking about everyone reads the whole table. A team defense
    // plays every week and is never on an injury report.
    const asked = rows.filter((r) => r.sport === 'NFL' && r.position !== 'DEF' && r.sleeperId && !(ownSeason.has(r.sleeperId) && alone(r)))
    const unproven = new Set(asked.map((r) => r.sleeperId!))
    const theirs = { playerId: { in: [...unproven] }, sportType: 'NFL' }
    const [onTeam, gotIn, projected, injuries] = await Promise.all([
      prisma.playerGameStat.groupBy({ by: ['playerId'], where: { ...theirs, season: currentSeason('NFL', now) } }),
      prisma.playerGameStat.groupBy({ by: ['playerId'], where: { ...theirs, normalizedStatMap: { path: ['gp'], gt: 0 } } }),
      lookupProjections([...unproven], null, undefined, 'NFL'),
      resolveInjuryFacts({ sport: 'NFL', players: asked.map(({ name, position, team }) => ({ name, position, team })), now }),
    ])
    // Rookies and linemen are always among them, so nobody at all means the games are missing, not that nobody played.
    if (onTeam.length === 0 || gotIn.length === 0 || injuries.feedStale) return [...rows]
    const thisSeason = new Set(onTeam.map((g) => g.playerId))
    const proven = new Set(gotIn.map((g) => g.playerId).filter((id) => thisSeason.has(id)))
    const hurt = (r: T) =>
      alone(r) && isHurt(standingFor({ sport: 'NFL', sourceAvailable: true, feedStale: false, ambiguous: false, fact: injuries.byPlayer.get(normalizeMatchName(r.name)), now }))
    return rows.filter((r) => {
      if (r.sport !== 'NFL' || !r.sleeperId || !unproven.has(r.sleeperId) || projected.has(r.sleeperId)) return true
      return !noTeam.has(r.sleeperId) && (proven.has(r.sleeperId) || hurt(r))
    })
  } catch (err) {
    console.error('[sitemap] could not tell which NFL players have played; listing all:', err instanceof Error ? err.message : err)
    return [...rows]
  }
}
