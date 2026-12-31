import 'server-only'

import { prisma } from '@/lib/prisma'
import { readInjuryClaims } from './injuryClaims'
import type { SectionState } from './leagueHome'
import { asHeadshotUrl } from './playerIdentityCompose'
import { readiness, type MoveTone } from './playerMoves'
import { countShares, type RosterForShares } from './playerSharesRank'
import { applyBridge, loadBridgedLeagues } from './bridgedRosterIds'
import { collectRosterIds, loadEspnToSleeperMap, rosterIdSpaceOf } from './rosterIdSpace'
import { normalizeTeamAbbrev } from '@/lib/team-abbrev'
import { resolveByeWeekMap } from './byeWeekMap'
import { resolveStatedWeek } from './currentWeek'
import { buildTeamSplit, type SplitStarter, type TeamSplit } from './teamSplit'
import { isTranslatedSportLeague, translateSportRosters, type SportCatalogPlayer } from './sportRosterTranslate'

/**
 * "Your shares" — the Player Finder home's second list (Phase 2, 2026-09-27): the players you roster
 * most across your leagues, most-held first, with where they start and whether they are hurt. The
 * multi-league manager's own board — the dynastyplanet idea, with injuries on it.
 *
 * WHY NOT THE PORTFOLIO BUILDER. `buildPortfolioInsights` answers more (values, byes, per-league
 * facts) by reading EVERY roster in every claimed league and rebuilding on a cold cache. This list
 * needs only YOUR rosters, so it is four bounded reads on the finder's own joins, like the game-day
 * list beside it.
 *
 * ⚠ ONLY SLEEPER-ID ROSTERS ARE READ AS THEY ARE (same stance as gameDayTriageLoader.ts). ESPN ids
 * are translated through PlayerIdentityMap and an UNLINKED id is dropped — read raw it would be
 * counted as whoever holds that Sleeper number. In NFL, Yahoo / Fantrax ids have no link yet, so those
 * leagues are counted as unreadable, never read.
 *
 * 🛑 EVERY OTHER SPORT IS READ THROUGH `sportRosterTranslate.ts` (2026-11-11). Before, an NBA / NHL /
 * college league on Fantrax or AF-native was "a platform we can't read yet" and a multi-sport manager's
 * home was NFL-only. Those rosters now resolve, through PlayerIdentityMap, to catalog players keyed
 * `SPORT|source|externalId` (sportRosterKey.ts) — so the `sleeperId` field of a row from another sport
 * holds that key, not a Sleeper id. It is a grouping key everywhere it is read; links use the ref.
 *
 * Best-ball leagues ARE counted: a share is a share, whoever sets the lineup.
 */

const MAX_LEAGUES = 250
const SHARES_LIMIT = 20

export type ShareRow = {
  /** `source` is the feed that minted `externalId`; the finder ref carries it (playerRef.ts). */
  player: { sport: string; externalId: string; source?: string | null; sleeperId: string; name: string; position: string | null; team: string | null; imageUrl: string | null }
  leagues: number
  starts: number
  ir: number
  leagueIds: string[]
  status: { label: string; tone: MoveTone } | null
  description: string | null
}

export type PlayerShares = {
  rows: ShareRow[]
  /** Leagues whose roster of yours was read. The share bar's denominator. */
  leaguesRead: number
  /** Distinct players across those rosters. */
  playersHeld: number
  /** Leagues on a platform whose player ids we cannot translate yet. */
  unsupportedLeagues: number
  /** Roster ids in another sport's leagues that reached no catalog player — dropped, and said. */
  unidentifiedPlayers?: number
  /** The clubs your starting slots belong to, and the worst bye ahead (teamSplit.ts). Null when nobody starts. */
  teamSplit: TeamSplit | null
}

export async function loadPlayerShares(
  userId: string | null | undefined,
  leagueIds: string[],
  opts: { limit?: number } = {},
): Promise<SectionState<PlayerShares>> {
  if (!userId) return { available: false, reason: 'sign in to see the players you roster most' }
  const ids = leagueIds.slice(0, MAX_LEAGUES)
  if (ids.length === 0) return { available: false, reason: 'connect a league to see your shares' }
  const limit = opts.limit ?? SHARES_LIMIT

  const teams = await prisma.leagueTeam
    .findMany({ where: { claimedByUserId: userId, leagueId: { in: ids } }, select: { leagueId: true, platformUserId: true, externalId: true } })
    .catch(() => [] as Array<{ leagueId: string; platformUserId: string | null; externalId: string }>)
  const candidatesByLeague = new Map<string, Set<string>>()
  for (const t of teams) {
    const set = candidatesByLeague.get(t.leagueId) ?? new Set<string>()
    for (const c of [t.platformUserId, t.externalId, userId]) if (c) set.add(c)
    candidatesByLeague.set(t.leagueId, set)
  }
  const claimed = [...candidatesByLeague.keys()]
  if (claimed.length === 0) return { available: false, reason: 'none of your leagues has a claimed team yet' }
  const candidates = [...new Set([...candidatesByLeague.values()].flatMap((s) => [...s]))]

  const [leagues, rawRosters] = await Promise.all([
    prisma.league
      .findMany({ where: { id: { in: claimed } }, select: { id: true, platform: true, sport: true, season: true, settings: true } })
      .catch(() => [] as Array<{ id: string; platform: string | null; sport: string | null; season: number | null; settings: unknown }>),
    prisma.roster
      .findMany({ where: { leagueId: { in: claimed }, platformUserId: { in: candidates } }, select: { leagueId: true, platformUserId: true, playerData: true } })
      .catch(() => [] as Array<{ leagueId: string; platformUserId: string | null; playerData: unknown }>),
  ])
  const platformOf = new Map(leagues.map((l) => [l.id, l.platform]))
  // Another sport's leagues go through the sport translator below; everything in this block is NFL.
  const otherSport = new Set(leagues.filter((l) => isTranslatedSportLeague(l)).map((l) => l.id))
  const nflLeagues = leagues.filter((l) => !otherSport.has(l.id))
  // Fleaflicker / MFL read through the identity bridge when most of the league translates (bridgedRosterIds.ts);
  // an unbridged id is dropped, never read raw. Everything else in another id space stays unsupported.
  const bridged = await loadBridgedLeagues(nflLeagues.filter((l) => rosterIdSpaceOf(l.platform) === 'other'))
  const bridgeMap = (leagueId: string) => (bridged.get(leagueId)?.readable ? bridged.get(leagueId)!.map : null)
  const unsupported = new Set(nflLeagues.filter((l) => rosterIdSpaceOf(l.platform, l.sport) === 'other' && !bridgeMap(l.id)).map((l) => l.id))

  // Yours only: the roster whose platformUserId is one of THIS league's candidate ids, one per league.
  const mine = new Map<string, Record<string, unknown>>()
  const mineOtherSport = new Map<string, unknown>()
  for (const r of rawRosters) {
    if (mine.has(r.leagueId) || mineOtherSport.has(r.leagueId) || unsupported.has(r.leagueId)) continue
    if (!r.platformUserId || !candidatesByLeague.get(r.leagueId)?.has(r.platformUserId)) continue
    if (otherSport.has(r.leagueId)) {
      mineOtherSport.set(r.leagueId, r.playerData)
      continue
    }
    const map = bridgeMap(r.leagueId)
    mine.set(r.leagueId, map ? applyBridge(r.playerData, map) : ((r.playerData ?? {}) as Record<string, unknown>))
  }
  const translated = await translateSportRosters(
    leagues.filter((l) => otherSport.has(l.id)),
    mineOtherSport,
  ).catch(() => null)
  for (const id of translated?.unsupported ?? []) unsupported.add(id)
  const espnLeagues = [...mine.keys()].filter((id) => rosterIdSpaceOf(platformOf.get(id)) === 'espn')
  const espnMap = await loadEspnToSleeperMap(collectRosterIds(espnLeagues.map((id) => mine.get(id))))

  const list = (pd: Record<string, unknown>, key: string, espn: boolean): string[] => {
    const arr = Array.isArray(pd[key]) ? (pd[key] as unknown[]) : []
    const ids = arr.map((x) => (x == null ? '' : String(x))).filter((x) => x && x !== '0')
    return espn ? ids.map((id) => espnMap.get(id) ?? '').filter(Boolean) : ids
  }
  const nflRosters: RosterForShares[] = [...mine.entries()].map(([leagueId, pd]) => {
    const espn = rosterIdSpaceOf(platformOf.get(leagueId)) === 'espn'
    return { leagueId, starters: list(pd, 'starters', espn), reserve: list(pd, 'reserve', espn), taxi: list(pd, 'taxi', espn), players: list(pd, 'players', espn) }
  })
  const sportRosters: RosterForShares[] = [...(translated?.rosters.values() ?? [])]
  const rosters = [...nflRosters, ...sportRosters]
  const counts = countShares(rosters)
  // The club split and its byes are football's (the NFL schedule); another sport's players stay out of it.
  const teamSplit = await loadTeamSplit(countShares(nflRosters), leagues.filter((l) => mine.has(l.id))).catch(() => null)
  const unidentifiedPlayers = sportRosters.length ? [...translated!.rosters.values()].reduce((n, r) => n + r.unidentified, 0) : 0
  const base = { leaguesRead: rosters.length, playersHeld: counts.length, unsupportedLeagues: unsupported.size, unidentifiedPlayers, teamSplit }
  if (counts.length === 0) return { available: true, data: { rows: [], ...base } }

  // Enrich a margin past the limit: a catalog miss drops a row, and the list should still be full.
  const top = counts.slice(0, limit + 10)
  const sportCatalog = translated?.catalog ?? new Map<string, SportCatalogPlayer>()
  const nflTop = top.filter((c) => !sportCatalog.has(c.sleeperId))
  // NFL only: every other sport's key is resolved by the translator, and an unscoped Sleeper-id read
  // can hand an NFL id a Sleeper NBA row that happens to share the number.
  const players = await prisma.sportsPlayer
    .findMany({
      where: { sport: 'NFL', sleeperId: { in: nflTop.map((c) => c.sleeperId) } },
      select: { sleeperId: true, sport: true, externalId: true, source: true, name: true, position: true, team: true, imageUrl: true },
    })
    .catch(() => [] as Array<{ sleeperId: string | null; sport: string; externalId: string; source: string; name: string; position: string | null; team: string | null; imageUrl: string | null }>)
  const bySleeper = new Map<string, (typeof players)[number]>()
  for (const p of players) {
    if (!p.sleeperId) continue
    const cur = bySleeper.get(p.sleeperId)
    if (!cur || (!cur.imageUrl && p.imageUrl)) bySleeper.set(p.sleeperId, p)
  }
  for (const [key, p] of sportCatalog) {
    bySleeper.set(key, { sleeperId: key, sport: p.sport, externalId: p.externalId, source: p.source, name: p.name, position: p.position, team: p.team, imageUrl: p.imageUrl })
  }
  const resolved = top.filter((c) => bySleeper.has(c.sleeperId)).slice(0, limit)
  /*
   * ⚠ INJURIES ARE READ PER SPORT. This took the sport of the FIRST resolved row and read every name
   * against it, so once another sport's players were on the list an NFL starter's injury would be
   * looked up in the NBA feed and read healthy. One read per sport on the list.
   */
  const sportsOnList = [...new Set(resolved.map((c) => bySleeper.get(c.sleeperId)!.sport))]
  const injuryBySport = new Map(
    await Promise.all(
      sportsOnList.map(
        async (sport) => [sport, await readInjuryClaims(sport, resolved.map((c) => bySleeper.get(c.sleeperId)!).filter((p) => p.sport === sport))] as const,
      ),
    ),
  )

  const rows: ShareRow[] = resolved.map((c) => {
    const p = bySleeper.get(c.sleeperId)!
    const inj = injuryBySport.get(p.sport)?.get(p.name.trim().toLowerCase()) ?? null
    const ready = readiness(inj?.status ?? null, Boolean(inj))
    return {
      player: { sport: p.sport, externalId: p.externalId, source: p.source, sleeperId: c.sleeperId, name: p.name, position: p.position, team: p.team, imageUrl: asHeadshotUrl(p.imageUrl) },
      leagues: c.leagues,
      starts: c.starts,
      ir: c.ir,
      leagueIds: c.leagueIds,
      // A healthy player carries no chip: the list flags, it does not reassure.
      status: ready && ready.tone !== 'good' ? ready : null,
      description: inj?.description ?? null,
    }
  })
  rows.sort((a, b) => b.leagues - a.leagues || b.starts - a.starts || a.player.name.localeCompare(b.player.name))
  return { available: true, data: { rows, ...base } }
}

/**
 * The club split over EVERY starter you have, not just the listed top shares — the same counts, one
 * catalog read for their clubs. The week comes from your leagues' own stated week (resolveStatedWeek)
 * and the byes from the schedule (resolveByeWeekMap, the one bye rule); either unreadable and the
 * split still shows, without a bye call.
 */
async function loadTeamSplit(
  counts: ReadonlyArray<{ sleeperId: string; starts: number }>,
  leagues: ReadonlyArray<{ season: number | null; settings: unknown; sport?: string | null; platform?: string | null }>,
): Promise<TeamSplit | null> {
  const starting = counts.filter((c) => c.starts > 0)
  if (starting.length === 0) return null
  // Football leagues only, like the players: another sport's week number names no NFL bye.
  const stated = resolveStatedWeek(leagues.filter((l) => String(l.sport ?? 'NFL').toUpperCase() === 'NFL'))
  const [catalog, byes] = await Promise.all([
    prisma.sportsPlayer
      // NFL only, like the counts it is handed: an unscoped Sleeper-id read can return another sport's row.
      .findMany({ where: { sport: 'NFL', sleeperId: { in: starting.map((c) => c.sleeperId) } }, select: { sleeperId: true, name: true, position: true, team: true } })
      .catch(() => [] as Array<{ sleeperId: string | null; name: string; position: string | null; team: string | null }>),
    stated ? resolveByeWeekMap(stated.seasonYear).catch(() => null) : Promise.resolve(null),
  ])
  // A player can have a row per provider; keep the one that knows his club.
  const bySleeper = new Map<string, (typeof catalog)[number]>()
  for (const r of catalog) {
    if (!r.sleeperId) continue
    const cur = bySleeper.get(r.sleeperId)
    if (!cur || (!cur.team && r.team) || (!cur.position && r.position)) bySleeper.set(r.sleeperId, r)
  }
  const starters: SplitStarter[] = starting.map((c) => {
    const p = bySleeper.get(c.sleeperId)
    return { sleeperId: c.sleeperId, name: p?.name ?? c.sleeperId, team: p?.team ?? null, position: p?.position ?? null, starts: c.starts }
  })
  return buildTeamSplit({ starters, byes, currentWeek: stated?.week ?? null, fold: (t) => normalizeTeamAbbrev(t) })
}
