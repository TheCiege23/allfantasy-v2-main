import 'server-only'

import { prisma } from '@/lib/prisma'
import { storedBracketGames, rosterIdOf, type SleeperBracketGame } from '@/lib/league-import/sleeper/bracketPlacements'
import { isOfficialOnAllFantasy } from '@/lib/league/switching/switchingLeague'
import { isPointsOnlySeeding } from '@/lib/playoff-defaults/seedingRule'
import { loadFinishedNflWeeks } from './finishedNflWeeks'
import { leagueContextFor, type LeagueContext } from './leagueContext'
import { leagueWeekProgress } from './leagueWeekProgress'
import { rosterLabel } from './managerName'
import {
  assembleBracket,
  gamesFromPairings,
  projectedGames,
  roundWeeks,
  yourPathIn,
  type BoardGameInput,
  type BoardTeam,
  type Bracket,
  type PlayoffBoard,
  type WeekState,
} from './playoffBoardModel'
import { eliminationFormat } from './railMatchupMode'
import { playoffSpots, playoffStartWeek } from './seasonTimeline'
import { weeklyFormat } from './weeklyCapabilities'

/**
 * This season's playoff picture for an imported league: the championship bracket, the consolation
 * bracket and your place in them. Served by `/api/leagues/[leagueId]/dynasty-postseason`.
 *
 * Three sources, best first:
 *   1. Sleeper's own brackets, stored on the season by the history sync.
 *   2. The pairings the platform published for the playoff weeks (ESPN, Yahoo, Fantrax, MFL), or
 *   3. before the playoffs, today's standings — marked `projected`, never shown as the real bracket.
 *
 * ⚠ SCORES COME FROM THE WEEKLY RESULTS, NOT THE STORED BRACKET. The bracket row is written by a refresh
 * that can be a day behind; the weekly rows are what the Matchup tab shows. A round whose games are all
 * final moves its winner on from those scores, so the next round is named the same night.
 *
 * 🛑 STANDINGS NEVER DECIDE WHO IS IN. A division winner can displace a team with a better record, so 2 and 3
 * are refused in a league with divisions, and 2 is refused when a first-round pairing contradicts the field.
 *
 * ⚠ STORED ROWS ONLY; no provider call. Null whenever the league has no playoffs to draw, or the
 * settings do not say when they start: the screen then says the brackets are not published yet.
 */
export async function getPlayoffBoard(leagueId: string, userId: string, ctx?: LeagueContext | null): Promise<PlayoffBoard | null> {
  const lc = leagueContextFor(leagueId, userId, ctx)
  const league = await lc.league()
  if (!league?.platformLeagueId || !league.season) return null
  // An elimination or roto league has no bracket; a league that plays here draws its own.
  if (eliminationFormat(league) || weeklyFormat(league) === 'roto' || isPointsOnlySeeding(league.playoffSeedingRule)) return null
  if (isOfficialOnAllFantasy(league.settings)) return null
  const season = league.season
  const platform = String(league.platform ?? '').toLowerCase()
  const platformLeagueId = league.platformLeagueId

  const [mine, teamRows, weekly, storedSeason] = await Promise.all([
    lc.claimedTeam().catch(() => null),
    prisma.leagueTeam.findMany({
      where: { leagueId: league.id },
      select: { externalId: true, teamName: true, ownerName: true, avatarUrl: true, wins: true, losses: true, ties: true, pointsFor: true, currentRank: true, divisionId: true },
    }),
    prisma.weeklyMatchup.findMany({
      where: { leagueId: platformLeagueId, seasonYear: season },
      select: { week: true, rosterId: true, matchupId: true, pointsFor: true },
    }),
    platform === 'sleeper'
      ? prisma.leagueDynastySeason
          .findUnique({
            where: { uniq_league_dynasty_season_league_season: { leagueId: league.id, season } },
            select: { metadata: true, platformLeagueId: true },
          })
          .catch(() => null)
      : Promise.resolve(null),
  ])
  if (teamRows.length < 4) return null

  const structure = storedSeason?.platformLeagueId === platformLeagueId ? record(record(storedSeason.metadata).playoffStructure) : {}
  const winners = storedBracketGames(structure)
  const losers = storedBracketGames({ winnersBracket: structure.losersBracket })
  const startWeek = int(structure.playoffWeekStart) ?? playoffStartWeek(league.settings)
  const spots = int(structure.playoffTeams) ?? playoffSpots(league.settings)
  if (startWeek == null || spots == null || spots < 2 || spots > teamRows.length) return null

  /* ── Weeks: what is final, what is being played ── */
  const base = leagueWeekProgress(league)
  const finished =
    String(league.sport ?? '').toUpperCase() === 'NFL' && base.currentWeek != null
      ? await loadFinishedNflWeeks([{ season, week: base.currentWeek }]).catch(() => undefined)
      : undefined
  const progress = finished ? leagueWeekProgress(league, finished) : base
  const points = new Map<string, number>()
  const scoredWeeks = new Set<number>()
  for (const r of weekly) {
    points.set(`${r.week}:${r.rosterId}`, r.pointsFor)
    if (r.pointsFor > 0) scoredWeeks.add(r.week)
  }
  const weekState = (week: number): WeekState =>
    progress.isFinal(season, week) ? 'final' : scoredWeeks.has(week) ? 'live' : 'upcoming'
  const scoreOf = (teamId: string, weeks: readonly number[]): number | null => {
    const got = weeks.map((w) => points.get(`${w}:${teamId}`)).filter((n): n is number => n != null)
    return got.length ? Math.round(got.reduce((n, x) => n + x, 0) * 100) / 100 : null
  }

  /* ── Seeds: the platform's field, in standings order, with any first-round bye ahead of the rest ── */
  const byRecord = [...teamRows].sort(
    (a, b) => b.wins + b.ties / 2 - (a.wins + a.ties / 2) || b.pointsFor - a.pointsFor || a.externalId.localeCompare(b.externalId),
  )
  const started = progress.currentWeek != null && progress.currentWeek >= startWeek
  // The platform's own order knows its tiebreakers. Only before the playoffs: afterwards some store the final finish there.
  const ranks = new Set(teamRows.map((t) => t.currentRank))
  const ranked = !started && teamRows.every((t, i) => ranks.has(i + 1) && t.currentRank != null)
  const byStanding = ranked ? [...teamRows].sort((a, b) => a.currentRank! - b.currentRank!) : byRecord
  const useStored = winners.length > 0
  const divided = hasDivisions(league.settings) || new Set(teamRows.map((t) => t.divisionId).filter(Boolean)).size > 1
  if (divided && !useStored) return null
  // Before a game is played there is no "if the season ended today".
  if (!started && !teamRows.some((t) => t.wins + t.losses + t.ties > 0)) return null
  const inField = (id: string) => winners.some((g) => String(rosterIdOf(g.t1) ?? '') === id || String(rosterIdOf(g.t2) ?? '') === id)
  const hasBye = (id: string) =>
    !winners.some((g) => g.r === 1 && [g.t1, g.t2].some((t) => String(rosterIdOf(t) ?? '') === id))
  const field = useStored
    ? byStanding.filter((t) => inField(t.externalId)).sort((a, b) => Number(hasBye(b.externalId)) - Number(hasBye(a.externalId)))
    : byStanding.slice(0, spots)
  const fieldIds = new Set(field.map((t) => t.externalId))
  const order = [...field, ...byStanding.filter((t) => !fieldIds.has(t.externalId))]
  const teams = new Map<string, BoardTeam>(
    order.map((t, i) => [
      t.externalId,
      {
        id: t.externalId,
        name: rosterLabel([t.teamName, t.ownerName], t.externalId),
        avatarUrl: avatar(t.avatarUrl, platform),
        record: t.wins + t.losses + t.ties > 0 ? `${t.wins}-${t.losses}${t.ties ? `-${t.ties}` : ''}` : null,
        seed: divided ? null : i + 1,
        isYou: t.externalId === mine?.externalId,
      },
    ]),
  )

  const lengths = roundLengths(platform, league.settings, spots)
  let championship: Bracket | null = null
  let consolation: Bracket | null = null
  let projected = false
  const common = { teams, weekState, scoreOf }

  if (useStored) {
    championship = assembleBracket({ ...common, games: fromSleeper(winners, startWeek, lengths), advanceFromScores: true })
    // A lower bracket may be a toilet bowl, where the LOSER moves on: only Sleeper's own winner advances there.
    consolation = assembleBracket({ ...common, games: fromSleeper(losers, startWeek, lengths), advanceFromScores: false })
  } else {
    const pairs = new Map<number, Array<readonly [string, string]>>()
    const open = new Map<string, string>()
    for (const r of weekly) {
      if (r.matchupId == null || r.week < startWeek) continue
      const key = `${r.week}:${r.matchupId}`
      const other = open.get(key)
      if (other == null) open.set(key, r.rosterId)
      else if (other !== r.rosterId) pairs.set(r.week, [...(pairs.get(r.week) ?? []), [other, r.rosterId]])
    }
    const played = started
      ? gamesFromPairings({ field: field.map((t) => t.externalId), startWeek, roundLengths: lengths, pairs, weekState, scoreOf })
      : null
    if (played?.championship.length) {
      championship = assembleBracket({ ...common, games: played.championship, advanceFromScores: true })
      consolation = assembleBracket({ ...common, games: played.lower, advanceFromScores: false })
    } else if (!started) {
      projected = true
      championship = assembleBracket({ ...common, games: projectedGames(field.map((t) => t.externalId), startWeek, lengths), advanceFromScores: false })
      const rest = order.slice(field.length).map((t) => t.externalId)
      // Only Sleeper always plays one; elsewhere a lower bracket is not promised before it exists.
      if (platform === 'sleeper' && rest.length >= 2) {
        consolation = assembleBracket({ ...common, games: projectedGames(rest, startWeek, lengths), advanceFromScores: false })
      }
    }
  }
  if (!championship || championship.rounds.length === 0) return null

  const endWeek = Math.max(...championship.rounds.flatMap((r) => r.weeks))
  // A published bracket whose week we cannot place is still the published bracket.
  const beforeStart = progress.currentWeek != null && progress.currentWeek < startWeek
  const you = mine?.externalId ? teams.get(mine.externalId) ?? null : null
  return {
    season,
    currentWeek: progress.currentWeek,
    startWeek,
    endWeek,
    teamCount: field.length,
    published: useStored,
    state: championship.winner ? 'complete' : projected || beforeStart ? 'projected' : 'live',
    championship,
    consolation,
    you: yourPathIn({ championship, consolation, you }),
  }
}

function fromSleeper(games: readonly SleeperBracketGame[], startWeek: number, lengths: readonly number[]): BoardGameInput[] {
  const id = (v: unknown) => {
    const n = rosterIdOf(v)
    return n == null ? null : String(n)
  }
  const from = (f: SleeperBracketGame['t1_from']): BoardGameInput['fromA'] =>
    f?.w != null ? { kind: 'winner', game: String(f.w) } : f?.l != null ? { kind: 'loser', game: String(f.l) } : null
  return games
    .filter((g) => g.r != null && g.m != null)
    .map((g) => ({
      key: String(g.m),
      round: Number(g.r),
      weeks: roundWeeks(startWeek, Number(g.r), lengths),
      a: id(g.t1),
      b: id(g.t2),
      winner: id(g.w),
      place: g.p ?? null,
      fromA: from(g.t1_from),
      fromB: from(g.t2_from),
    }))
}

/** Weeks per round. Sleeper: one each, a two-week final (`1`), or two each (`2`). One elsewhere, as stored. */
function roundLengths(platform: string, settings: unknown, spots: number): number[] {
  const rounds = Math.max(1, Math.ceil(Math.log2(spots)))
  const type = platform === 'sleeper' ? int(record(settings).playoff_round_type) : null
  return Array.from({ length: rounds }, (_, i) => (type === 2 || (type === 1 && i === rounds - 1) ? 2 : 1))
}

function hasDivisions(settings: unknown): boolean {
  const s = record(settings)
  return Number(s.divisions) > 1 || Number(s.division_count) > 1
}

function record(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}
}

function int(v: unknown): number | null {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v
  return typeof n === 'number' && Number.isInteger(n) && n > 0 ? n : null
}

function avatar(raw: string | null, platform: string): string | null {
  const v = raw?.trim()
  if (!v) return null
  if (/^https?:\/\//i.test(v)) return v
  return platform === 'sleeper' ? `https://sleepercdn.com/avatars/thumbs/${encodeURIComponent(v)}` : null
}
