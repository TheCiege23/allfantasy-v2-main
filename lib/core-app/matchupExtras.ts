import 'server-only'

import { prisma } from '@/lib/prisma'
import { resolveCurrentInjuryDesignations } from '@/lib/injuries/currentInjuryDesignations'
import { isOfficialOnAllFantasy } from '@/lib/league/switching/switchingLeague'
import { loadDefenseVsPositionRanks } from '@/lib/redraft/nflRosterOutlook'
import { normalizeTeamAbbrev } from '@/lib/team-abbrev'
import { getGameWeather } from './gameWeather'
import { leagueContextFor, type LeagueContext } from './leagueContext'
import { lineupCrosswalkToSleeperIds } from './lineupCrosswalk'
import { getMatchupData, type MatchupData, type MatchupPlayerCell } from './matchup'
import {
  buildMatchupSeries,
  cannotPlay,
  playerStatusTag,
  weatherMatters,
  type CellWeather,
  type MatchupReserve,
  type MatchupSeries,
  type PlayerStatusTag,
  type ReservePlayer,
} from './matchupExtrasModel'
import { composePlayerIdentities } from './playerIdentityCompose'
import { displayPosition } from './positionLabels'
import { sleeperLookupId } from './rosterIdCrosswalk'

/**
 * The Matchup tab's extra facts, laid over `getMatchupData`: the opponent's rank against the position,
 * the forecast, why a starter is out, both teams' injured reserve and taxi squads, and the whole series.
 *
 * 🛑 ONE READ FOR BOTH SCREENS. The preview (/core/matchup) and the league page (/league/<id>) both call
 * `getMatchupDetail`, so an imported league cannot show a rank on one and a blank on the other, which is
 * what the owner found on 2026-12-15.
 *
 * ⚠ NOT INSIDE `getMatchupData`. The home screen calls that for every league on the page and draws none
 * of this; only the two Matchup screens pay for it.
 *
 * ⚠ STORED ROWS ONLY. The forecast is cache-only (`gameWeather.ts`) and nothing here calls a provider.
 * Every part fails to "not shown" on its own; none can take the board down with it.
 */
export async function getMatchupDetail(
  leagueId: string,
  userId: string,
  weekParam?: number | null,
  ctx?: LeagueContext | null,
  gameParam?: number | null,
): Promise<MatchupData | null> {
  const lc = leagueContextFor(leagueId, userId, ctx)
  const data = await getMatchupData(leagueId, userId, weekParam, lc, gameParam)
  if (!data || !data.week.available) return data
  const league = await lc.league().catch(() => null)
  if (!league) return data
  return withMatchupExtras(data, league)
}

type LeagueRow = {
  id: string
  platform: string | null
  platformLeagueId: string | null
  sport: string | null
  settings: unknown
}

export async function withMatchupExtras(data: MatchupData, league: LeagueRow): Promise<MatchupData> {
  if (!data.week.available) return data
  const { season, week } = data.week.data
  const sport = String(league.sport ?? 'NFL').toUpperCase()
  const cells = data.lineups.available
    ? data.lineups.data.flatMap((s) => [s.you, s.opponent]).filter((c): c is MatchupPlayerCell => c != null && !c.empty)
    : []

  const [ranks, weather, reserveRows, series] = await Promise.all([
    sport === 'NFL' && cells.length
      ? loadDefenseVsPositionRanks(prisma, season, week).catch(() => null)
      : Promise.resolve(null),
    loadCellWeather(sport, cells).catch(() => new Map<string, CellWeather>()),
    loadReserveIdentities(league, sport, data.inactiveIds ?? null).catch(() => null),
    loadSeries(data, league, season, week).catch(() => null),
  ])

  const statuses = await loadStatuses(sport, cells, reserveRows?.players ?? []).catch(() => new Map<string, PlayerStatusTag>())

  const dress = (cell: MatchupPlayerCell | null): MatchupPlayerCell | null => {
    if (!cell || cell.empty) return cell
    const opponentRank =
      ranks && cell.opponentClub && cell.position && cell.unavailable !== 'bye'
        ? ranks.get(`${cell.opponentClub}|${cell.position.toUpperCase()}`) ?? null
        : null
    return { ...cell, opponentRank, weather: weather.get(cell.playerId) ?? null, status: cellStatus(cell, statuses.get(cell.playerId) ?? null) }
  }

  const { inactiveIds: _ids, ...rest } = data
  return {
    ...rest,
    lineups: data.lineups.available
      ? { available: true, data: data.lineups.data.map((s) => ({ ...s, you: dress(s.you), opponent: dress(s.opponent) })) }
      : data.lineups,
    reserve: reserveRows ? reserveFrom(reserveRows, statuses, league.settings) : null,
    series,
  }
}

/**
 * ⚠ THE BOARD'S OWN AVAILABILITY READ DECIDES WHETHER HE PLAYS; THIS ONLY SAYS WHY. His projection and
 * the win chance were priced on `unavailable`, so a reason that contradicts it is dropped rather than
 * shown beside a number it disagrees with.
 */
function cellStatus(cell: MatchupPlayerCell, found: PlayerStatusTag | null): PlayerStatusTag | null {
  if (cell.unavailable === 'bye') return null
  if (cell.unavailable === 'out') {
    return found && cannotPlay(found) ? found : { code: 'OUT', detail: found?.detail ?? null }
  }
  return found && !cannotPlay(found) ? found : playerStatusTag(cell.injury)
}

/** The forecast for each starter's game, keyed by his roster id. */
async function loadCellWeather(sport: string, cells: readonly MatchupPlayerCell[]): Promise<Map<string, CellWeather>> {
  if (!weatherMatters(sport)) return new Map()
  const games = new Map<string, { hostTeam: string | null; kickoff: Date | null }>()
  for (const c of cells) {
    if (c.home == null || c.unavailable === 'bye') continue
    const hostTeam = c.home ? c.team : c.opponentClub ?? null
    if (!hostTeam) continue
    games.set(c.playerId, { hostTeam, kickoff: c.kickoff ? new Date(c.kickoff) : null })
  }
  return getGameWeather({ sport, games })
}

/* ── Injured reserve and taxi ─────────────────────────────────────────── */

type SideIds = { ir: string[]; taxi: string[] }
type ReserveIdentity = Omit<ReservePlayer, 'status'> & { rosterStatus: string | null }
type ReserveRows = { you: SideIds; opponent: SideIds; players: ReserveIdentity[] }

async function loadReserveIdentities(
  league: LeagueRow,
  sport: string,
  ids: { you: SideIds; opponent: SideIds } | null,
): Promise<ReserveRows | null> {
  if (!ids) return null
  const all = [...new Set([...ids.you.ir, ...ids.you.taxi, ...ids.opponent.ir, ...ids.opponent.taxi])]
  if (all.length === 0) return { ...ids, players: [] }
  const crosswalk = await lineupCrosswalkToSleeperIds(league.platform ?? '', sport, all).catch(() => new Map<string, string>())
  const lookup = new Map(all.map((id) => [id, sleeperLookupId(league.platform, id, crosswalk, league.sport)]))
  const sleeperIds = [...new Set([...lookup.values()].filter((x): x is string => x != null))]
  const rows = sleeperIds.length
    ? await prisma.sportsPlayer.findMany({
        where: { sport, sleeperId: { in: sleeperIds } },
        select: { sleeperId: true, name: true, position: true, team: true, sport: true, imageUrl: true, source: true, fetchedAt: true, status: true },
      })
    : []
  const identities = composePlayerIdentities(rows)
  return {
    ...ids,
    players: all.map((playerId) => {
      const sleeperId = lookup.get(playerId) ?? null
      const who = sleeperId ? identities.get(sleeperId) : undefined
      const named = playerId.startsWith('name:') ? playerId.split(':') : null
      return {
        playerId,
        sleeperId: who ? sleeperId : null,
        name: who?.name ?? named?.[1] ?? null,
        position: displayPosition(who?.position ?? named?.[2]),
        team: normalizeTeamAbbrev(who?.team ?? named?.[3]),
        imageUrl: who?.imageUrl ?? null,
        rosterStatus: sleeperId ? rows.find((r) => r.sleeperId === sleeperId && r.source === 'sleeper')?.status ?? null : null,
      }
    }),
  }
}

/** A slot count from the league's own settings, under any spelling the importers use. */
function slotCount(settings: unknown, keys: readonly string[]): number | null {
  const s = settings && typeof settings === 'object' && !Array.isArray(settings) ? (settings as Record<string, unknown>) : {}
  for (const key of keys) {
    const n = Number(s[key])
    if (s[key] != null && Number.isInteger(n) && n >= 0 && n <= 60) return n
  }
  return null
}

function reserveFrom(rows: ReserveRows, statuses: ReadonlyMap<string, PlayerStatusTag>, settings: unknown): MatchupReserve {
  const byId = new Map(rows.players.map((p) => [p.playerId, p]))
  const pick = (ids: readonly string[]): ReservePlayer[] =>
    ids.flatMap((id) => {
      const p = byId.get(id)
      if (!p) return []
      const { rosterStatus: _r, ...player } = p
      return [{ ...player, status: statuses.get(id) ?? null }]
    })
  return {
    you: { ir: pick(rows.you.ir), taxi: pick(rows.you.taxi) },
    opponent: { ir: pick(rows.opponent.ir), taxi: pick(rows.opponent.taxi) },
    irSlots: slotCount(settings, ['reserve_slots', 'reserveSlots', 'ir_slots', 'irSlots']),
    taxiSlots: slotCount(settings, ['taxi_slots', 'taxiSlots']),
  }
}

/**
 * Why each player may not play, from the injury feed and — for a season-scale absence only — Sleeper's
 * own roster row, which is the one place "Injured Reserve" is recorded when the feed still says "Out".
 */
async function loadStatuses(
  sport: string,
  cells: readonly MatchupPlayerCell[],
  reserve: readonly ReserveIdentity[],
): Promise<Map<string, PlayerStatusTag>> {
  const cellIds = [...new Set(cells.map((c) => c.sleeperId).filter((x): x is string => x != null))]
  const rosterRows = cellIds.length
    ? await prisma.sportsPlayer
        .findMany({ where: { sport, source: 'sleeper', sleeperId: { in: cellIds } }, select: { sleeperId: true, status: true } })
        .catch(() => [])
    : []
  const rosterStatus = new Map(rosterRows.map((r) => [r.sleeperId, r.status]))
  const lookups = new Map<string, StatusLookup>()
  for (const c of cells) {
    lookups.set(c.playerId, { key: c.playerId, name: c.name, team: c.team, position: c.position, rosterStatus: rosterStatus.get(c.sleeperId) ?? null })
  }
  for (const p of reserve) {
    if (!lookups.has(p.playerId)) lookups.set(p.playerId, { key: p.playerId, name: p.name, team: p.team, position: p.position, rosterStatus: p.rosterStatus })
  }
  return tagsFrom(sport, lookups)
}

type StatusLookup = { key: string; name: string | null; team: string | null; position: string | null; rosterStatus: string | null }

/** The same read for a league hosted on AllFantasy, whose players arrive without a board cell. */
export async function loadPlayerStatusTags(
  sport: string,
  players: ReadonlyArray<Omit<StatusLookup, 'rosterStatus'> & { sleeperId: string | null }>,
): Promise<Map<string, PlayerStatusTag>> {
  const ids = [...new Set(players.map((p) => p.sleeperId).filter((x): x is string => x != null))]
  const rows = ids.length
    ? await prisma.sportsPlayer
        .findMany({ where: { sport, source: 'sleeper', sleeperId: { in: ids } }, select: { sleeperId: true, status: true } })
        .catch(() => [])
    : []
  const rosterStatus = new Map(rows.map((r) => [r.sleeperId, r.status]))
  return tagsFrom(
    sport,
    new Map(players.map((p) => [p.key, { key: p.key, name: p.name, team: p.team, position: p.position, rosterStatus: rosterStatus.get(p.sleeperId) ?? null }])),
  )
}

async function tagsFrom(sport: string, lookups: ReadonlyMap<string, StatusLookup>): Promise<Map<string, PlayerStatusTag>> {
  if (lookups.size === 0) return new Map()
  const found = await resolveCurrentInjuryDesignations({ sport, players: [...lookups.values()] })
  const out = new Map<string, PlayerStatusTag>()
  for (const [key, look] of lookups) {
    const hit = found.get(key)
    const feed = playerStatusTag(hit?.status, hit?.fact?.type)
    // "Out" in the feed and "Injured Reserve" on the roster is one player on IR: the longer absence is the answer.
    const roster = playerStatusTag(look.rosterStatus)
    const longer = roster && ['IR', 'PUP', 'NFI', 'SUS'].includes(roster.code) && feed?.code === 'OUT' ? { ...roster, detail: feed.detail } : null
    const tag = longer ?? feed
    if (tag) out.set(key, tag)
  }
  return out
}

/* ── The series ───────────────────────────────────────────────────────── */

/**
 * Every game these two have played in this league, in every season on file.
 *
 * 🛑 THE CARD SAID "1–0" FOR TWO MANAGERS WITH FIVE SEASONS TOGETHER. Sleeper issues a new league id each
 * season and `WeeklyMatchup` is keyed on it, so the weekly rows only ever hold this year. The earlier
 * seasons are in `MatchupFact`, under OUR league id, with each past roster already mapped to the slot its
 * manager holds today (`historicalTeamIdentity.ts`) — so a manager who left is never counted as the one
 * who replaced them.
 */
async function loadSeries(data: MatchupData, league: LeagueRow, season: number, week: number): Promise<MatchupSeries | null> {
  if (!data.teams.available) return null
  const mine = data.teams.data.you.externalId
  const theirs = data.teams.data.opponent.externalId
  if (!mine || !theirs || mine === theirs) return null
  const [facts, seasons, starts] = await Promise.all([
    prisma.matchupFact.findMany({
      where: { leagueId: league.id, OR: [{ teamA: mine, teamB: theirs }, { teamA: theirs, teamB: mine }] },
      select: { season: true, weekOrPeriod: true, teamA: true, teamB: true, scoreA: true, scoreB: true },
    }),
    prisma.matchupFact.groupBy({ by: ['season'], where: { leagueId: league.id, season: { not: null } } }).catch(() => []),
    loadPlayoffStarts(league.id),
  ])
  const platform = String(league.platform ?? '').toLowerCase()
  return buildMatchupSeries({
    mine,
    // An official league scores itself this season; its copy of the platform's weeks is not the result here.
    facts: isOfficialOnAllFantasy(league.settings) ? facts.filter((f) => f.season !== season) : facts,
    weekly: (data.headToHead?.meetings ?? []).map((m) => ({ season: m.season, week: m.week, you: m.you, them: m.them })),
    exclude: { season, week },
    seasonsOnFile: seasons.map((s) => s.season).filter((s): s is number => s != null),
    playoffStartBySeason: starts,
    matchedBy: platform === 'sleeper' ? 'managers' : 'teams',
  })
}

/** The first playoff week of each stored season, without pulling each season's whole bracket. */
async function loadPlayoffStarts(leagueId: string): Promise<Map<number, number>> {
  const rows = await prisma.$queryRaw<Array<{ season: number; start: string | null }>>`
    select season, metadata->'playoffStructure'->>'playoffWeekStart' as start
    from league_dynasty_seasons where "leagueId" = ${leagueId}`.catch(() => [])
  const out = new Map<number, number>()
  for (const r of rows) {
    const start = Number(r.start)
    if (r.start != null && Number.isInteger(start) && start > 0) out.set(Number(r.season), start)
  }
  return out
}
