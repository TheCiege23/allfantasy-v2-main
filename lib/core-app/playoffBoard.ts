import 'server-only'

import { prisma } from '@/lib/prisma'
import { storedBracketGames, rosterIdOf, type SleeperBracketGame } from '@/lib/league-import/sleeper/bracketPlacements'
import { isOfficialOnAllFantasy } from '@/lib/league/switching/switchingLeague'
import { isPointsOnlySeeding } from '@/lib/playoff-defaults/seedingRule'
import { loadFinishedNflWeeks, type FinishedNflWeeks } from './finishedNflWeeks'
import { leagueContextFor, type LeagueContext } from './leagueContext'
import { inferredFeeders, sleeperTitlePath } from './playoffBracketStatus'
import { leagueWeekProgress } from './leagueWeekProgress'
import { rosterLabel } from './managerName'
import { rowsUnderTeamIds } from './rosterIdMatch'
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
  if (!league || !hasImportedBracket(league)) return null
  const season = league.season
  const platform = String(league.platform ?? '').toLowerCase()

  const [mine, teamRows, weekly, storedSeason] = await Promise.all([
    lc.claimedTeam().catch(() => null),
    prisma.leagueTeam.findMany({
      where: { leagueId: league.id },
      select: { externalId: true, teamName: true, ownerName: true, avatarUrl: true, wins: true, losses: true, ties: true, pointsFor: true, currentRank: true, divisionId: true },
    }),
    prisma.weeklyMatchup.findMany({
      where: { leagueId: league.platformLeagueId, seasonYear: season },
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
  const structure = storedSeason?.platformLeagueId === league.platformLeagueId ? record(record(storedSeason.metadata).playoffStructure) : {}
  if (!playoffWindow(league, structure, teamRows.length)) return null
  const currentWeek = leagueWeekProgress(league).currentWeek
  const finished =
    String(league.sport ?? '').toUpperCase() === 'NFL' && currentWeek != null
      ? await loadFinishedNflWeeks([{ season, week: currentWeek }]).catch(() => undefined)
      : undefined
  return playoffBoardFrom({ league, mine: mine?.externalId ?? null, teamRows, weekly: rowsUnderTeamIds(weekly, teamRows.map((t) => t.externalId)), structure, finished })
}

type BoardLeague = {
  id: string
  platform: string | null
  platformLeagueId: string | null
  sport: string | null
  season: number | null
  status: string | null
  settings: unknown
  leagueType?: string | null
  leagueVariant?: string | null
  guillotineMode?: boolean | null
  playoffSeedingRule?: string | null
}

/** Can this league have a bracket to draw at all? A roto or elimination league has none, and a league that plays here draws its own. */
export function hasImportedBracket<L extends BoardLeague>(league: L): league is L & { platformLeagueId: string; season: number } {
  if (!league.platformLeagueId || !league.season) return false
  if (eliminationFormat(league) || weeklyFormat(league) === 'roto' || isPointsOnlySeeding(league.playoffSeedingRule)) return false
  return !isOfficialOnAllFantasy(league.settings)
}

/** The first playoff week and the field, or null when the league does not say or the numbers cannot be right. */
export function playoffWindow(league: Pick<BoardLeague, 'settings'>, structure: Record<string, unknown>, teamCount: number): { startWeek: number; spots: number } | null {
  if (teamCount < 4) return null
  const startWeek = int(structure.playoffWeekStart) ?? playoffStartWeek(league.settings)
  const spots = int(structure.playoffTeams) ?? playoffSpots(league.settings)
  if (startWeek == null || spots == null || spots < 2 || spots > teamCount) return null
  return { startWeek, spots }
}

export type BoardTeamRow = {
  externalId: string
  teamName: string | null
  ownerName: string | null
  avatarUrl: string | null
  wins: number
  losses: number
  ties: number
  pointsFor: number
  currentRank: number | null
  divisionId: string | null
}

/**
 * The board from rows already read. The league list ranks every league you play from this, so its "still in
 * it" and "playing for 3rd" can never disagree with the bracket the league page draws.
 */
export function playoffBoardFrom(args: {
  league: BoardLeague & { season: number }
  /** Your team's id on the platform, or null when no team is yours. */
  mine: string | null
  teamRows: readonly BoardTeamRow[]
  /** Weekly results, at least from the first playoff week on. */
  weekly: ReadonlyArray<{ week: number; rosterId: string; matchupId: number | null; pointsFor: number }>
  /** `metadata.playoffStructure` of this season's stored Sleeper row; `{}` elsewhere. */
  structure: Record<string, unknown>
  finished?: FinishedNflWeeks
}): PlayoffBoard | null {
  const { league, teamRows, weekly, structure, finished } = args
  const season = league.season
  const platform = String(league.platform ?? '').toLowerCase()
  const window = playoffWindow(league, structure, teamRows.length)
  if (!window) return null
  const { startWeek, spots } = window
  const winners = storedBracketGames(structure)
  const losers = storedBracketGames({ winnersBracket: structure.losersBracket })

  /* ── Weeks: what is final, what is being played ── */
  const progress = leagueWeekProgress(league, finished)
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
        isYou: t.externalId === args.mine,
      },
    ]),
  )

  const lengths = roundLengths(platform, league.settings, spots)
  let championship: Bracket | null = null
  let consolation: Bracket | null = null
  let projected = false
  const common = { teams, weekState, scoreOf }

  const pairs = new Map<number, Array<readonly [string, string]>>()
  const open = new Map<string, string>()
  for (const r of weekly) {
    if (r.matchupId == null || r.week < startWeek) continue
    const key = `${r.week}:${r.matchupId}`
    const other = open.get(key)
    if (other == null) open.set(key, r.rosterId)
    else if (other !== r.rosterId) pairs.set(r.week, [...(pairs.get(r.week) ?? []), [other, r.rosterId]])
  }

  if (useStored) {
    /*
     * A league that re-seeds each round is stored with no link from one round to the next, and the stored row can
     * be a week behind. The title games are found by counting (`inferredFeeders`), and a side nobody has filled
     * yet is read from the week's own pairing, which the weekly sync writes.
     */
    const opponentOf = (teamId: string, weeks: readonly number[]) => {
      const pair = pairs.get(weeks[0] ?? -1)?.find((two) => two.includes(teamId))
      return pair?.find((id) => id !== teamId) ?? null
    }
    const draw = (games: readonly SleeperBracketGame[], advanceFromScores: boolean) =>
      assembleBracket({ ...common, games: fromSleeper(games, startWeek, lengths), advanceFromScores, titleGames: titleGamesOf(games), opponentOf })
    championship = draw(winners, true)
    // A lower bracket may be a toilet bowl, where the LOSER moves on: only Sleeper's own winner advances there.
    consolation = draw(losers, false)
  } else {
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
  const you = args.mine ? teams.get(args.mine) ?? null : null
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

function titleGamesOf(games: readonly SleeperBracketGame[]): Set<string> {
  const title = sleeperTitlePath(games)
  return new Set(title ? [...title.path, ...inferredFeeders(games, title.path).games].map((g) => String(g.m)) : [])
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
