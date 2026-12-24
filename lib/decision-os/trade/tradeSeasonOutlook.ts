import 'server-only'

import { prisma } from '@/lib/prisma'
import { leagueWeekFromSettings } from '@/lib/core-app/seasonTimeline'
import { readPlayoffFormat } from '@/lib/core-app/outlookFormat'
import { simulateSeason, type SimInput } from '@/lib/core-app/outlookSim'
import { canCertifyWeeklyPlayoffStatus, nativeWeeklyLeague, weeklyFormat } from '@/lib/core-app/weeklyCapabilities'
import { assessContention } from '@/lib/trade-intel/contention'
import { isTeamEliminated } from '@/lib/core-app/teamElimination'
import { readEliminatedTeams } from '@/lib/guillotine/eliminatedTeams'
import type { TradeAdviceSeason, TradeAdviceTeam } from './tradeAdvice'

type OutlookLeague = {
  id: string
  sport: string
  season: number
  status: string | null
  leagueSize: number | null
  leagueType: string | null
  platform: string
  platformLeagueId: string
  settings: unknown
  playoffTeams: number | null
  playoffStartWeek: number | null
  guillotineMode: boolean | null
}
type OutlookRoster = {
  id: string
  platformUserId: string
  redraftRosterId: string | null
  playerData?: unknown
}
export const adviceTeamSelect = {
  id: true, externalId: true, legacyRosterId: true, platformUserId: true, teamName: true,
  wins: true, losses: true, ties: true, currentRank: true, pointsFor: true, divisionId: true, claimedByUserId: true,
} as const
type OutlookTeam = {
  id: string; externalId: string; legacyRosterId: string | null; platformUserId: string | null;
  teamName: string; wins: number; losses: number; ties: number; currentRank: number | null;
  pointsFor: number; divisionId: string | null; claimedByUserId?: string | null
}

export function teamForTradeRoster(roster: OutlookRoster, teams: OutlookTeam[]) {
  const sourceTeamId = (roster.playerData as { source_team_id?: unknown } | null)?.source_team_id
  for (const matches of [
    teams.filter((team) => team.legacyRosterId === roster.id || team.externalId === roster.id ||
      (roster.redraftRosterId != null && team.externalId === roster.redraftRosterId)),
    teams.filter((team) => Boolean(sourceTeamId) && team.externalId === sourceTeamId),
    teams.filter((team) => team.platformUserId === roster.platformUserId),
  ]) {
    if (matches.length) return matches.length === 1 ? matches[0] : null
  }
  return null
}

type ScheduleRow = { week: number; a: string; b: string }
export function completeRemainingSchedule(ids: string[], rows: ScheduleRow[], week: number, last: number) {
  if (ids.length < 2 || !Number.isInteger(week) || !Number.isInteger(last) || week < 1 || last < week || last > 100) return null
  const known = new Set(ids)
  if (known.size !== ids.length) return null
  const counts = new Map<string, number>()
  for (const game of rows) {
    if (game.a === game.b || !known.has(game.a) || !known.has(game.b) || game.week < week || game.week > last) return null
    for (const id of [game.a, game.b]) {
      const key = `${game.week}:${id}`
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  // A schedule is sufficient for an elimination bound only when every remaining round is present.
  // Multiple matchups and round byes need a provider-specific complete schedule contract.
  for (let round = week; round <= last; round += 1) {
    if (ids.some((id) => counts.get(`${round}:${id}`) !== 1)) return null
  }
  return new Map(ids.map((id) => [id, Math.max(0, last - week + 1)]))
}

/**
 * The standings to read a team's place from. AllFantasy's own leagues keep the live record on the season's rosters,
 * not on `LeagueTeam`; an import's `LeagueTeam` rows are returned as they are, with `season` null.
 */
export async function nativeStandings<T extends OutlookTeam>(
  league: Pick<OutlookLeague, 'id' | 'season' | 'platform' | 'platformLeagueId'>, standings: T[], rosters: OutlookRoster[],
) {
  const season = nativeWeeklyLeague(league) ? await prisma.redraftSeason.findUnique({
    where: { leagueId_season: { leagueId: league.id, season: league.season } },
    select: { id: true, currentWeek: true, playoffStartWeek: true, medianGame: true },
  }) : null
  if (!season) return { season, standings }
  const rows = await prisma.redraftRoster.findMany({ where: { seasonId: season.id },
    select: { id: true, wins: true, losses: true, ties: true, pointsFor: true } })
  const byTeam = new Map(rosters.flatMap((roster) => {
    const team = teamForTradeRoster(roster, standings)
    const row = rows.find((entry) => entry.id === roster.redraftRosterId)
    return team && row ? [[team.id, row] as const] : []
  }))
  if (byTeam.size !== standings.length) return { season, standings }
  return { season, standings: standings.map((team) => {
    const { wins, losses, ties, pointsFor } = byTeam.get(team.id)!
    return { ...team, wins, losses, ties, pointsFor }
  }) }
}

export async function loadTradeSeasonOutlook(league: OutlookLeague, standings: OutlookTeam[], rosters: OutlookRoster[]) {
  const out = new Map<string, TradeAdviceSeason>()
  const format = weeklyFormat(league)
  if (league.guillotineMode || format === 'elimination') {
    const native = await prisma.redraftRoster.findMany({
      where: { leagueId: league.id, season: { season: league.season } },
      select: { id: true, isEliminated: true },
    })
    const unmatched: OutlookRoster[] = []
    const note = (roster: OutlookRoster, eliminated: boolean) => out.set(roster.id, {
      label: eliminated ? 'Eliminated' : 'Still active',
      detail: eliminated ? 'This team has been eliminated.' : 'The next elimination makes immediate lineup help especially important.',
      eliminated, currentPlayoffPct: null })
    for (const roster of rosters) {
      const team = native.find((entry) => entry.id === roster.redraftRosterId)
      if (team) note(roster, team.isEliminated)
      else unmatched.push(roster)
    }
    /*
     * An imported league has no season rosters here, so every team read as "not known" and a chopped team was still
     * offered as a trade partner (Guilly audit, 2026-12-15). Who is out comes from the provider's own scores and
     * rosters; when those cannot say, the team is left without a status rather than called active.
     */
    if (unmatched.length && !nativeWeeklyLeague(league)) {
      const gone = await readEliminatedTeams(league.id)
      for (const roster of unmatched) {
        const eliminated = gone.rosterIds.has(roster.id) ||
          isTeamEliminated({ playerData: roster.playerData, league, eliminationRecorded: false })
        if (eliminated || gone.eligibilityKnown !== false) note(roster, eliminated)
      }
    }
    return out
  }
  if (format === 'roto' || format === 'season-points') {
    for (const roster of rosters) {
      const team = teamForTradeRoster(roster, standings)
      if (team?.currentRank) out.set(roster.id, {
        label: format === 'roto' ? 'Rotisserie standings' : 'Season points standings',
        detail: `Rank ${team.currentRank} of ${standings.length} in the league standings.`, eliminated: false, currentPlayoffPct: null,
      })
    }
    return out
  }
  if (standings.length < 2 || standings.length !== league.leagueSize ||
    ['pre_draft', 'drafting', 'setup'].includes(league.status ?? '')) return out
  const settings = league.settings && typeof league.settings === 'object' && !Array.isArray(league.settings)
    ? league.settings as Record<string, unknown> : {}
  const nativeLeague = nativeWeeklyLeague(league)
  const playoffFormat = readPlayoffFormat(settings, standings.length, nativeLeague ? league.playoffTeams : null)
  const playoffs = playoffFormat.playoffTeamsSource === 'league' ? playoffFormat.playoffTeams : null
  const simpleRace = nativeLeague && format === 'head-to-head' && !standings.some((team) => team.divisionId) &&
    canCertifyWeeklyPlayoffStatus(settings, playoffFormat.playoffTeamsSource)

  const { season: native, standings: current } = await nativeStandings(league, standings, rosters)
  standings = current
  const week = native?.currentWeek || leagueWeekFromSettings(settings)
  const playoffStart = native?.playoffStartWeek ?? (nativeLeague ? league.playoffStartWeek : null)
  const last = playoffStart && playoffStart > 1 ? playoffStart - 1 : playoffFormat.regularSeasonEndWeek
  const joined = rosters.flatMap((roster) => {
    const team = teamForTradeRoster(roster, standings)
    return team ? [{ roster, team }] : []
  })
  let schedule: Map<string, number> | null = null
  if (simpleRace && week != null && last != null && week <= last && joined.length === standings.length &&
    standings.every((team) => team.wins + team.losses + team.ties === week - 1) &&
    new Set(joined.map(({ team }) => team.id)).size === standings.length) {
    if (native && !native.medianGame && joined.every(({ roster }) => roster.redraftRosterId)) {
      const rows = await prisma.redraftMatchup.findMany({
        where: { seasonId: native.id, type: 'regular', week: { gte: week, lte: last } },
        select: { week: true, homeRosterId: true, awayRosterId: true, isMedianMatchup: true },
      })
      const lookup = new Map(joined.map(({ roster, team }) => [roster.redraftRosterId, team.id]))
      if (rows.every((row) => row.awayRosterId && !row.isMedianMatchup)) {
        schedule = completeRemainingSchedule(standings.map((team) => team.id),
          rows.map((row) => ({ week: row.week, a: lookup.get(row.homeRosterId) ?? '', b: lookup.get(row.awayRosterId) ?? '' })), week, last)
      }
    }
    if (!nativeLeague && league.platform === 'sleeper' && league.platformLeagueId) {
      const rows = await prisma.weeklyMatchup.findMany({
        where: { leagueId: league.platformLeagueId, seasonYear: league.season, week: { gte: week, lte: last } },
        select: { week: true, matchupId: true, rosterId: true, game: true },
      })
      const lookup = new Map(joined.map(({ team }) => [team.externalId, team.id]))
      const pairs = new Map<string, { week: number; ids: string[] }>()
      for (const row of rows) {
        const key = `${row.week}:${row.matchupId}`
        const pair = pairs.get(key) ?? { week: row.week, ids: [] }
        pair.ids.push(lookup.get(row.rosterId) ?? '')
        pairs.set(key, pair)
      }
      if (rows.every((row) => row.matchupId != null && row.game === 1) && [...pairs.values()].every((pair) => pair.ids.length === 2)) {
        schedule = completeRemainingSchedule(standings.map((team) => team.id),
          [...pairs.values()].map((pair) => ({ week: pair.week, a: pair.ids[0]!, b: pair.ids[1]! })), week, last)
      }
    }
  }

  const ranked = [...standings].sort((a, b) => (b.wins + b.ties / 2) - (a.wins + a.ties / 2) || b.pointsFor - a.pointsFor)
  const completeRanks = ranked.every((team) => team.currentRank != null) &&
    new Set(ranked.map((team) => team.currentRank)).size === ranked.length
  if (completeRanks) ranked.sort((a, b) => a.currentRank! - b.currentRank!)
  const pastCutoff = week != null && last != null && week > last
  // Confirm qualification only with a final provider rank and a supported qualification format.
  const finalRankKnown = simpleRace && completeRanks && !native?.medianGame && pastCutoff &&
    ranked.every((team) => team.wins + team.losses + team.ties >= last)
  for (const { roster, team } of joined) {
    const remaining = schedule?.get(team.id)
    const rank = ranked.indexOf(team) + 1
    const record = `${team.wins}–${team.losses}${team.ties ? `–${team.ties}` : ''}`
    if (!simpleRace || playoffs == null || native?.medianGame) {
      out.set(roster.id, { label: format === 'categories' ? 'Category league standings' : 'League standings',
        detail: `${record} · ${completeRanks ? `Rank ${rank} of ${ranked.length}.` : `${ranked.length} teams.`}${playoffs == null ? '' : ` ${playoffs} playoff spots.`}`,
        eliminated: false, currentPlayoffPct: null })
      continue
    }
    const state = assessContention({ standings: ranked.map((entry) => ({ ...entry, teamId: entry.id })),
      teamId: team.id, playoffSpots: playoffs, seasonWeeks: last,
      // Postseason qualification needs the provider's final ranking, including its tiebreaks.
      currentWeek: !finalRankKnown && pastCutoff ? null : week, remainingWins: remaining, calendarElimination: false })
    if (!state || state.posture === 'unknown') continue
    const label = state.eliminated ? 'Out of the playoff race' : finalRankKnown ? 'Qualified for playoffs'
      : rank <= playoffs ? 'Inside the playoff field' : state.posture === 'bubble' ? 'Near the playoff cut' : 'Chasing a playoff spot'
    const detail = `${record} · Rank ${state.rank} of ${ranked.length} · ${playoffs} playoff spots.${remaining == null ? '' : ` ${remaining} matchups left on the saved schedule.`}`
    out.set(roster.id, { label, detail, eliminated: state.eliminated, currentPlayoffPct: null })
  }
  return out
}

export function estimateTradePlayoffChange(sim: SimInput, seed: number, week: number, last: number,
  shifts: { rosterId: string; points: number }[], projectionWeek: number | null = week) {
  const ids = sim.teams.map((team) => team.rosterId)
  if (sim.medianGame || sim.teams.some((team) => !team.profile) ||
    !completeRemainingSchedule(ids, sim.remaining, week, last) ||
    (projectionWeek != null && (!Number.isInteger(projectionWeek) || projectionWeek < week || projectionWeek > last ||
      sim.remaining.some((game) => game.week === projectionWeek && game.live))) ||
    new Set(shifts.map((shift) => shift.rosterId)).size !== shifts.length ||
    shifts.some((shift) => !ids.includes(shift.rosterId) || !Number.isFinite(shift.points))) return null
  const opts = { iterations: 2000, seed }
  const before = simulateSeason(sim, opts)
  const after = projectionWeek == null ? before : simulateSeason(sim, { ...opts,
    adjustments: shifts.map((shift) => ({ ...shift, fromWeek: projectionWeek, toWeek: projectionWeek })) })
  return new Map(shifts.map(({ rosterId }) => [rosterId, {
    currentPlayoffPct: Math.round((before.counts[rosterId]?.playoff ?? 0) * 100 / before.iterations),
    offerPlayoffPct: Math.round((after.counts[rosterId]?.playoff ?? 0) * 100 / after.iterations),
    currentTitlePct: Math.round((before.counts[rosterId]?.title ?? 0) * 100 / before.iterations),
    offerTitlePct: Math.round((after.counts[rosterId]?.title ?? 0) * 100 / after.iterations),
  }]))
}

/** Attach the standings forecast. An offer changes only a week with a comparable lineup projection. */
export async function attachTradePlayoffScenario(userId: string, league: OutlookLeague, week: number | null,
  sides: { team: TradeAdviceTeam; id?: string; nativeId: string | null }[],
  resolvePeriodShift?: (period: number) => Promise<number[] | null>) {
  if (weeklyFormat(league) !== 'head-to-head' || league.guillotineMode) return
  const { loadOutlookInputs } = await import('@/lib/core-app/seasonOutlook')
  const prepared = (await loadOutlookInputs(userId, [league]))?.prepared.find((entry) => entry.league.id === league.id)
  if (!prepared || !prepared.statusCanBeCertified || prepared.season !== league.season ||
    (week != null && prepared.period != null && prepared.period !== week) || prepared.priorRated?.size ||
    prepared.sim.teams.length !== league.leagueSize || prepared.format.regularSeasonEndWeek == null) return
  let shiftWeek = league.sport === 'NFL' ? week : null
  const current = prepared.weeks[0] ?? prepared.period
  if (current == null) return
  let periodDeltas = shiftWeek != null ? sides.map(({ team }) => team.lineup?.delta ?? 0) : null
  if (!periodDeltas && resolvePeriodShift && nativeWeeklyLeague(league)) {
    const candidates = prepared.weeks.filter((candidate) => !prepared.sim.remaining.some((game) => game.week === candidate && game.live))
    for (const candidate of candidates.slice(0, 2)) {
      const points = await resolvePeriodShift(candidate).catch(() => null)
      if (points?.length === sides.length && points.every(Number.isFinite)) {
        periodDeltas = points
        shiftWeek = candidate
        break
      }
    }
  }
  const shifts = sides.flatMap(({ id, nativeId }, index) => {
    const rosterId = nativeWeeklyLeague(league) ? nativeId : id
    return rosterId ? [{ rosterId, points: periodDeltas?.[index] ?? 0 }] : []
  })
  if (shifts.length !== sides.length) return
  const forecast = estimateTradePlayoffChange(prepared.sim, prepared.seed, current, prepared.format.regularSeasonEndWeek, shifts, shiftWeek)
  sides.forEach(({ team }, index) => {
    const result = forecast?.get(shifts[index]!.rosterId)
    if (team.season && result) Object.assign(team.season, {
      currentPlayoffPct: result.currentPlayoffPct,
      offerPlayoffPct: shiftWeek != null ? result.offerPlayoffPct : null,
      currentTitlePct: result.currentTitlePct,
      offerTitlePct: shiftWeek != null ? result.offerTitlePct : null,
      forecastBasis: `Saved schedule and historical scores. ${shiftWeek != null ? `The offer changes Week ${shiftWeek} only. ` : ''}Seeding uses record and points for.${prepared.format.byeSource === 'standard' && prepared.format.byeTeams > 0 ? ' The title model uses standard first-round byes.' : ''}`,
    })
  })
}
