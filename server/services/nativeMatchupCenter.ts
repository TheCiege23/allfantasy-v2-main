/**
 * The Matchup tab's reads for a league that plays on AllFantasy: its own schedule, its own bracket
 * and the points its own scoring counted. See `lib/matchup-center/nativeMatchupModel.ts` for why the
 * tab cannot read `teamWeekResult` for these leagues.
 *
 * Read-only and DB-only. No score is decided here: a game's score and status are the season's rows.
 * The one computation is the fallback in `loadWeekPlayerScores`, which asks the scoring engine what
 * each player counted for when the week has no stored player rows (playoff weeks store none).
 */

import { applyInjuryStatuses } from '@/lib/redraft/rosterInjuryStatus'
import { resolveStoredHeadshotsBatch } from '@/lib/draft-room/storedPickHeadshot'
import { prisma } from '@/lib/prisma'
import { nbaSurvivorStarterPoints } from '@/lib/survivor/survivorNbaWeeklyScoring'
import { loadNbaRosterOutlook } from '@/lib/redraft/nbaRosterOutlook'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { runsOnAllFantasy } from '@/lib/league/switching/switchingLeague'
import { resolveViewingRoster } from '@/lib/league/viewerTeams'
import { isNflRedraftScoringStarterSlot } from '@/lib/scoring-runtime'
import { loadWeekLineups, weekSlotType } from '@/lib/redraft/weekLineupSlots'
import { NATIVE_PLAYER_SCORE_SOURCE, nativeRosterSeat } from '@/lib/redraft/nativePlayerWeeklyScores'
import {
  CONSOLATION_ROUND_OFFSET,
  isChampionshipRoundNumber,
  playoffRoundWeeks,
  readChampionshipLength,
} from '@/lib/playoff-runtime/playoffRoundWeeks'
import { readPlayoffSeriesLengths } from '@/lib/playoff-runtime/playoffSeries'
import { settingsForScoringWeek } from '@/lib/category-scoring/leagueScoringType'
import { attachPlayerMediaBatch } from '@/lib/player-media'
import { normalizeToSupportedSport } from '@/lib/sport-scope'
import { liveLogoOrNull } from '@/lib/sport-teams/knownDeadLogoGuess'
import type { MatchupCenterPayload, MatchupGameStatus, MatchupPlayerSlot, MatchupSidePayload } from '@/lib/matchup-center/types'
import { buildMatchupInsightsBlock } from '@/lib/matchup-center/matchupAiInsights'
import { computeMatchupWinProbability } from '@/lib/matchup-center/winProbability'
import { applyMatchupCommandCenterMeta } from '@/lib/matchup-center/matchupAggregation'
import { conceptOverlayLabel } from '@/lib/matchup-center/conceptOverlay'
import { adjustmentFor, crownBonusApplied, readScoreAdjustments } from '@/lib/score-adjustments/scoreAdjustments'
import { isKingOfTheHillLeague } from '@/lib/king-of-the-hill/rules'
import { kothBonusForRound, readKothState } from '@/lib/king-of-the-hill/state'
import { sanitizeStarterRow } from '@/lib/matchup-center/validateMatchupPayload'
import { afSideTotal, loadMatchupAfProjections } from '@/lib/matchup-center/afProjections'
import { isInjuredReserveRosterSlot, resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'
import { seriesRecord, reserveSlots, type ReserveSide, type SeriesMeeting } from '@/lib/core-app/dynastyMatchup'
import { loadNflRosterOutlook } from '@/lib/redraft/nflRosterOutlook'
import { lineupSetsItself } from '@/lib/guillotine/guillotineBestBall'
import { buildBestBallSlots } from '@/lib/bestball/productionLineup'
import { bestBallMatchupSlot, bestBallWeekStarterIds } from '@/lib/bestball/matchupWeekLineup'
import type { LineupSlotSpec } from '@/lib/lineup-optimizer/optimalLineup'
import {
  buildNativeBoard,
  buildNativeBench,
  buildNativeStarters,
  crownFor,
  gamesForRoster,
  isByeWeek,
  nativeGameStatus,
  nativeMatchupWeek,
  pickNativeSeason,
  pickViewerRosterId,
  regularGameStatus,
  type NativeBoardGame,
  type NativeMatchupExtras,
  type NativeStarter,
  type NativeTeamProjection,
  type NativeWeekGame,
  withBoardProjections,
} from '@/lib/matchup-center/nativeMatchupModel'

type LeagueRow = {
  id: string
  season: number | null
  sport: unknown
  settings: unknown
  leagueVariant: string | null
  platform: string | null
  playoffWeeksPerRound?: number | null
  /*
   * Whether the lineup sets itself (best ball, or a best ball Guilly league: `lineupSetsItself`). Optional so
   * an older caller still compiles; a caller that leaves them out is read as a lineup league, as before.
   */
  bestBallMode?: boolean | null
  leagueType?: string | null
  guillotineMode?: boolean | null
}

/**
 * The best ball slots this league seats, or null when its lineup does not set itself (or the week is scored
 * on categories, which best ball never is). The same test and slots scoring uses.
 */
function bestBallSlotsFor(league: LeagueRow, categories: boolean): LineupSlotSpec[] | null {
  if (categories || !lineupSetsItself(league)) return null
  return buildBestBallSlots(String(league.sport ?? 'NFL'), league.settings)
}

type SeasonRow = {
  id: string
  season: number
  currentWeek: number
  playoffStartWeek: number
  rosters: Array<{
    id: string
    ownerId: string
    managerUserId: string | null
    ownerName: string
    teamName: string | null
    avatarUrl: string | null
    wins: number
    losses: number
    ties: number
  }>
}

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/**
 * The season the Matchup tab reads for this league, or null when it has none (so it is not native-run).
 *
 * An imported league that its commissioner made official on AllFantasy is read here too: from then on
 * AllFantasy scores it, and its schedule was copied into `RedraftMatchup` before it went official
 * (lib/league/switching/takeOverSchedule.ts). The platform's `WeeklyMatchup` rows are shared with every
 * other user who imported the same league, so AllFantasy never writes its scores there.
 */
export async function loadNativeMatchupSeason(league: LeagueRow, askedYear?: number | null): Promise<SeasonRow | null> {
  if (!runsOnAllFantasy(league)) return null
  const seasons = await prisma.redraftSeason.findMany({
    where: { leagueId: league.id },
    select: {
      id: true,
      season: true,
      currentWeek: true,
      playoffStartWeek: true,
      rosters: {
        select: { id: true, ownerId: true, managerUserId: true, ownerName: true, teamName: true, avatarUrl: true, wins: true, losses: true, ties: true },
      },
    },
  })
  return pickNativeSeason(seasons, askedYear ?? null)
}

/**
 * The viewer's team in this season. A native team names its AllFantasy owner. An imported team names
 * the PLATFORM's user, so in an official imported league the viewer is found through their `Roster`
 * (the team they claimed, or the one they switched to), the way every other screen finds it.
 */
export async function viewerSeasonRosterId(league: LeagueRow, season: SeasonRow, userId: string): Promise<string | null> {
  if (!isNativePlatform(league.platform)) {
    const viewing = await resolveViewingRoster(league.id, userId).catch(() => null)
    const id = viewing?.redraftRosterId ?? null
    if (id && season.rosters.some((r) => r.id === id)) return id
  }
  return pickViewerRosterId(season.rosters, userId)
}

/** Every game of one week: the regular-season schedule, plus any playoff round played that week. */
export async function loadNativeWeekGames(league: LeagueRow, season: SeasonRow, week: number): Promise<NativeWeekGame[]> {
  const pointsLeague = weekScoringMode(league.settings, season.season, week) === 'points'
  const [regular, rounds] = await Promise.all([
    prisma.redraftMatchup.findMany({
      where: { seasonId: season.id, week, isMedianMatchup: false },
      select: { id: true, homeRosterId: true, awayRosterId: true, homeScore: true, awayScore: true, status: true },
      orderBy: { id: 'asc' },
    }),
    // A week before the playoffs cannot hold a playoff game: skip the bracket read.
    week >= season.playoffStartWeek
      ? prisma.redraftPlayoffRound.findMany({
          where: { seasonId: season.id },
          orderBy: { roundNumber: 'asc' },
          select: {
            roundNumber: true,
            roundName: true,
            matchups: {
              orderBy: { matchupNumber: 'asc' },
              select: { id: true, homeRosterId: true, awayRosterId: true, homeScore: true, awayScore: true, status: true, metadata: true },
            },
          },
        })
      : Promise.resolve([]),
  ])

  // Points in a score that no player earned: a commissioner's adjustment, or the King of the Hill's bonus.
  const adjustments = pointsLeague ? readScoreAdjustments(league.settings) : []
  const games: NativeWeekGame[] = regular.map((m) => {
    const sides = [m.homeRosterId, m.awayRosterId].filter((id): id is string => id != null)
    const king = sides.map((rosterId) => ({ rosterId, points: crownBonusApplied(adjustments, m.id, rosterId) })).find((c) => c.points > 0)
    return {
      id: m.id,
      kind: 'regular',
      label: null,
      homeRosterId: m.homeRosterId,
      awayRosterId: m.awayRosterId,
      homeScore: m.homeScore,
      awayScore: m.awayScore,
      status: regularGameStatus({
        status: m.status,
        homeScore: m.homeScore,
        awayScore: m.awayScore,
        pointsLeague,
        homeAdjustment: adjustmentFor(adjustments, m.id, m.homeRosterId),
        awayAdjustment: m.awayRosterId ? adjustmentFor(adjustments, m.id, m.awayRosterId) : 0,
      }),
      ...(king ? { crown: { ...king, perWeek: king.points } } : {}),
    }
  })

  if (rounds.length) {
    const titleRounds = rounds.filter((r) => isChampionshipRoundNumber(r.roundNumber))
    const finalRoundNumber = titleRounds.length ? titleRounds[titleRounds.length - 1].roundNumber : null
    const seriesLengths = readPlayoffSeriesLengths(league.settings)
    const championshipLength = readChampionshipLength(league.settings)
    /*
     * A playoff game's crown bonus is written on the game once it is scored (playoffRoundScoring.ts). Before
     * that it is only in the season's crown record, which is read for a King of the Hill league alone.
     */
    const kingState = pointsLeague && isKingOfTheHillLeague(league)
      ? await prisma.specialtyPhaseState
          .findUnique({ where: { leagueId: league.id }, select: { metadata: true } })
          .then((row) => readKothState(row?.metadata ?? null, season.id, season.season))
          .catch(() => null)
      : null
    for (const round of rounds) {
      const title = isChampionshipRoundNumber(round.roundNumber)
      // The one rule every reader uses for a round's weeks; a lower-bracket round is stored at 100 + n.
      const weeks = playoffRoundWeeks({
        playoffStartWeek: season.playoffStartWeek,
        roundNumber: title ? round.roundNumber : round.roundNumber - CONSOLATION_ROUND_OFFSET,
        weeksPerRound: league.playoffWeeksPerRound ?? null,
        finalRoundNumber,
        championshipLength,
        seriesLengths,
      })
      if (!weeks.includes(week)) continue
      const roundCrown = title && kingState ? kothBonusForRound(kingState, round.roundNumber) : null
      for (const m of round.matchups) {
        // A top seed's week off, said as one: skipping the row told the best team in the league it had "no game".
        const resting = m.status === 'bye' ? m.homeRosterId ?? m.awayRosterId : null
        if (resting) {
          games.push({
            id: m.id,
            kind: title ? 'playoff' : 'consolation',
            label: round.roundName?.trim() || (title ? 'Playoffs' : 'Consolation'),
            homeRosterId: resting,
            awayRosterId: null,
            homeScore: 0,
            awayScore: 0,
            status: 'upcoming',
          })
          continue
        }
        // A seat still waiting on an earlier round has no game to draw yet.
        if (!m.homeRosterId || !m.awayRosterId || m.status === 'bye' || m.status === 'cancelled') continue
        const live = record(record(m.metadata).live)
        const liveHome = num(live.homeScore)
        const liveAway = num(live.awayScore)
        const final = m.status === 'final' && m.homeScore != null && m.awayScore != null
        // While a round is being played its score lives in `metadata.live`; the columns are written at final.
        const status = final ? 'final' : liveHome != null || liveAway != null ? 'live' : nativeGameStatus(m.status)
        const scored = record(record(m.metadata).crownBonus)
        const scoredPerWeek = num(scored.pointsPerWeek)
        const crown = typeof scored.rosterId === 'string' && scoredPerWeek
          ? { rosterId: scored.rosterId, perWeek: scoredPerWeek, points: scoredPerWeek * (Array.isArray(scored.weeks) ? scored.weeks.length : 1) }
          : roundCrown && (roundCrown.rosterId === m.homeRosterId || roundCrown.rosterId === m.awayRosterId)
            ? { rosterId: roundCrown.rosterId, perWeek: roundCrown.points, points: 0 }
            : null
        games.push({
          id: m.id,
          kind: title ? 'playoff' : 'consolation',
          label: round.roundName?.trim() || (title ? 'Playoffs' : 'Consolation'),
          homeRosterId: m.homeRosterId,
          awayRosterId: m.awayRosterId,
          homeScore: final ? m.homeScore ?? 0 : liveHome ?? 0,
          awayScore: final ? m.awayScore ?? 0 : liveAway ?? 0,
          status,
          ...(crown ? { crown } : {}),
        })
      }
    }
  }
  return games
}

const teamNameOf = (season: SeasonRow) => {
  const byId = new Map(season.rosters.map((r) => [r.id, r]))
  return (rosterId: string) => {
    const r = byId.get(rosterId)
    return r?.teamName?.trim() || r?.ownerName?.trim() || 'Team'
  }
}

/** How this week is scored (a mid-season switch counts from its own week). */
function weekScoringMode(settings: unknown, seasonYear: number, week: number): string {
  const s = record(settingsForScoringWeek(settings, seasonYear, week))
  return String(s.scoring_mode ?? record(s.scoringSettings).scoringMode ?? 'points')
}

type PlayerScore = { playerId: string; points: number; isStarter: boolean; isFinalized?: boolean }

/**
 * What each player counted for in one team's week, or null when the week has not been scored for it.
 * Stored rows first (`league_player_weekly_scores`, written by the score sync). A week in play with
 * no stored rows (every playoff week) is asked of the scoring engine, which only reads.
 */
async function loadWeekPlayerScores(args: {
  leagueId: string
  seasonYear: number
  week: number
  redraftRosterIds: readonly string[]
  /** Rosters whose game has started: only these may fall back to the engine. */
  startedRosterIds: ReadonlySet<string>
  pointsLeague: boolean
}): Promise<Map<string, PlayerScore[]>> {
  const out = new Map<string, PlayerScore[]>()
  if (!args.pointsLeague || args.redraftRosterIds.length === 0) return out
  const seatOf = new Map(args.redraftRosterIds.map((id) => [id, nativeRosterSeat(id)]))
  // A rare hash collision must not hand one team's points to the other: read nothing instead.
  const seatsUnambiguous = new Set(seatOf.values()).size === seatOf.size
  if (seatsUnambiguous) {
    const rows = await prisma.leaguePlayerWeeklyScore
      .findMany({
        where: {
          leagueId: args.leagueId,
          seasonYear: args.seasonYear,
          week: args.week,
          source: NATIVE_PLAYER_SCORE_SOURCE,
          rosterId: { in: [...seatOf.values()] },
        },
        select: { playerId: true, rosterId: true, points: true, isStarter: true, isFinalized: true },
      })
      .catch(() => [])
    for (const [rosterId, seat] of seatOf) {
      const mine = rows.filter((r) => r.rosterId === seat)
      if (mine.length) out.set(rosterId, mine.map((r) => ({ playerId: r.playerId, points: r.points, isStarter: r.isStarter, isFinalized: r.isFinalized })))
    }
  }
  for (const rosterId of args.redraftRosterIds) {
    if (out.has(rosterId) || !args.startedRosterIds.has(rosterId)) continue
    try {
      const { scoreRosterForWeek } = await import('@/lib/redraft/scoringEngine')
      const summary = await scoreRosterForWeek({
        leagueId: args.leagueId,
        rosterId,
        week: args.week,
        seasonYear: args.seasonYear,
        collectPlayerPoints: true,
      })
      if (summary.playerPoints?.length) out.set(rosterId, summary.playerPoints)
    } catch {
      // No per-player breakdown for this team: the screen shows the team score and dashes.
    }
  }
  return out
}

function slotGameStatus(game: NativeWeekGame | null, hasPoints: boolean): MatchupGameStatus {
  if (!game) return 'upcoming'
  if (game.status === 'final') return 'final'
  if (game.status === 'live') return hasPoints ? 'live' : 'upcoming'
  return 'upcoming'
}

/** The flat per-position estimate the tab has always used where no real projection exists. */

export type NativeMatchupCenterPayload = MatchupCenterPayload & { native: NativeMatchupExtras }

/**
 * The viewer's matchup for one week of a native league's season. Null when the league has no season
 * to read (the caller then answers as it did before).
 */
export async function buildNativeMatchupCenterPayload(params: {
  league: LeagueRow
  viewerUserId: string
  season?: number
  week?: number
  /** 1-based: which of the viewer's games this week to show. */
  game?: number
}): Promise<NativeMatchupCenterPayload | { error: string; status: number; code?: string } | null> {
  const { league } = params
  const season = await loadNativeMatchupSeason(league, params.season ?? league.season)
  if (!season) return null

  const myRosterId = await viewerSeasonRosterId(league, season, params.viewerUserId)
  if (!myRosterId) return { error: 'Roster not found', status: 404, code: 'NO_CLAIMED_TEAM' }

  const week = nativeMatchupWeek(params.week, season.currentWeek)
  const categories = weekScoringMode(league.settings, season.season, week) !== 'points'
  const games = await loadNativeWeekGames(league, season, week)
  const mine = gamesForRoster(games, myRosterId)
  const gameIndex = Math.min(Math.max(1, Math.floor(params.game ?? 1)), Math.max(1, mine.length)) - 1
  const game = mine[gameIndex] ?? null
  const oppRosterId = game ? (game.homeRosterId === myRosterId ? game.awayRosterId : game.homeRosterId) : null
  const nameOf = teamNameOf(season)
  const rosterById = new Map(season.rosters.map((r) => [r.id, r]))

  const sideRosterIds = [myRosterId, oppRosterId].filter((id): id is string => Boolean(id))
  const started = new Set(game && game.status !== 'upcoming' ? sideRosterIds : [])
  const myOwner = rosterById.get(myRosterId)?.ownerId
  const theirOwner = oppRosterId && rosterById.get(oppRosterId)?.ownerId
  const [players, lineups, scores, history] = await Promise.all([
    prisma.redraftRosterPlayer.findMany({
      where: { rosterId: { in: sideRosterIds } },
      select: { rosterId: true, playerId: true, playerName: true, position: true, team: true, slotType: true, droppedAt: true, injuryStatus: true },
      orderBy: { addedAt: 'asc' },
    }),
    loadWeekLineups(prisma, { redraftRosterIds: sideRosterIds, season: season.season, week }),
    loadWeekPlayerScores({
      leagueId: league.id,
      seasonYear: season.season,
      week,
      redraftRosterIds: sideRosterIds,
      startedRosterIds: started,
      pointsLeague: !categories,
    }),
    myOwner && theirOwner && !categories ? loadManagerMeetings({ league, season, week, mine: myOwner, theirs: theirOwner }).catch(() => null) : null,
  ])

  /*
   * A best ball team's starters are the lineup scoring counts, never the saved slots (best ball audit item C,
   * lib/bestball/matchupWeekLineup.ts): the counted players once the week is scored for it, else the best
   * lineup by this week's projections. Null for a lineup league, or when neither exists (the saved slots,
   * as before).
   */
  const bestBallSlots = bestBallSlotsFor(league, categories)
  const bestBallStarters = new Map<string, Set<string>>()
  if (bestBallSlots) {
    const unscored = sideRosterIds.filter((id) => !(scores.get(id) ?? []).some((s) => s.isStarter))
    const candidateIds = players
      .filter((p) => unscored.includes(p.rosterId) && p.droppedAt == null)
      .map((p) => p.playerId)
    const projections = candidateIds.length
      ? await loadMatchupAfProjections({
          leagueId: league.id,
          playerIds: candidateIds,
          season: season.season,
          week,
          sport: String(league.sport),
          platform: league.platform ?? null,
          leagueSettings: league.settings,
        }).catch(() => new Map<string, number>())
      : new Map<string, number>()
    for (const rosterId of sideRosterIds) {
      const picked = bestBallWeekStarterIds({
        players: players
          .filter((p) => p.rosterId === rosterId)
          .map((p) => ({ playerId: p.playerId, position: p.position, playerName: p.playerName, droppedAt: p.droppedAt, slotType: weekSlotType(p, lineups) })),
        scores: scores.get(rosterId) ?? null,
        slots: bestBallSlots,
        projections,
      })
      if (picked.source !== 'none') bestBallStarters.set(rosterId, picked.ids)
    }
  }

  const startersOf = (rosterId: string): NativeStarter[] => {
    const mineRows = players.filter((p) => p.rosterId === rosterId)
    const current = bestBallStarters.get(rosterId) ?? new Set(
      mineRows
        .filter((p) => p.droppedAt == null && isNflRedraftScoringStarterSlot(weekSlotType(p, lineups)))
        .map((p) => p.playerId),
    )
    return buildNativeStarters({ players: mineRows, currentStarterIds: current, scores: scores.get(rosterId) ?? null })
  }
  // The bench, shown beside the starters and never counted (points leagues only: a category league
  // records no per-player points). Best ball: everyone who can count and is not in this week's lineup.
  const benchOf = (rosterId: string) => {
    if (categories) return undefined
    const bb = bestBallStarters.get(rosterId)
    return buildNativeBench({
      players: players.filter((p) => p.rosterId === rosterId),
      slotOf: (p) => {
        const slot = weekSlotType({ ...p, rosterId }, lineups)
        return bb ? bestBallMatchupSlot(slot, bb, p.playerId) : slot
      },
      scores: scores.get(rosterId) ?? null,
    })
  }
  const myStarters = startersOf(myRosterId)
  const oppStarters = oppRosterId ? startersOf(oppRosterId) : []
  const myBench = benchOf(myRosterId)
  const oppBench = oppRosterId ? benchOf(oppRosterId) : undefined
  // Injured reserve and taxi, listed under the starters with the same faces and the same live status.
  const activeRows = players.filter((p) => p.droppedAt == null)
  const isTaxi = (slot: string | null) => slot?.trim().toLowerCase() === 'taxi'
  const parkedRows = activeRows.filter((p) => isInjuredReserveRosterSlot(p.slotType) || isTaxi(p.slotType))
  const parkedRow = (p: (typeof parkedRows)[number]): NativeStarter => ({ playerId: p.playerId, name: p.playerName, position: p.position, team: p.team, points: null })
  const playersWithMedia = [...myStarters, ...oppStarters, ...(myBench?.players ?? []), ...(oppBench?.players ?? []), ...parkedRows.map(parkedRow)]
  /*
   * 🛑 THE STORED STATUS IS STALE BY CONSTRUCTION (2026-11-24). `RedraftRosterPlayer.injuryStatus` is a
   * snapshot from draft/import time; the roster route already discards it for the live `SportsInjury`
   * designation (app/api/redraft/roster/route.ts), and the matchup tab read it raw. Same read here: the
   * snapshot is cleared and only a live row (id + name agreeing, see rosterInjuryStatus.ts) sets a status.
   */
  const injuryDetails = new Map<string, string>()
  const injuryOf = new Map<string, string | null>()
  try {
    const starterIds = new Set([...myStarters, ...oppStarters, ...parkedRows].map((s) => s.playerId))
    const wanted = activeRows.filter((p) => starterIds.has(p.playerId))
    const leagueSport = String(league.sport ?? 'NFL').toUpperCase()
    if (wanted.length > 0) {
      const rows = await prisma.sportsInjury.findMany({
        where: {
          sport: leagueSport,
          expiresAt: { gte: new Date() },
          AND: [
            { OR: [{ playerId: { in: wanted.map((p) => p.playerId) } }, { playerName: { in: wanted.map((p) => p.playerName) } }] },
            { OR: [{ season: season.season }, { season: null }] },
            // An NFL designation is for a week; a daily sport's rows are not week-tagged.
            ...(leagueSport === 'NFL' ? [{ OR: [{ week }, { week: null }] }] : []),
          ],
        },
        orderBy: [{ fetchedAt: 'desc' }],
        take: Math.max(50, wanted.length * 3),
      })
      const stamped = applyInjuryStatuses(
        wanted.map((p) => ({ rosterId: p.rosterId, playerId: p.playerId, playerName: p.playerName, sport: leagueSport, injuryStatus: null as string | null })),
        rows,
      )
      for (const p of stamped) {
        const key = p.rosterId + '|' + p.playerId
        injuryOf.set(key, p.injuryStatus ?? null)
        const report = rows.find(r => r.playerId === p.playerId && r.playerName === p.playerName && r.status === p.injuryStatus)
        const detail = report?.type?.trim() || report?.description?.trim()
        if (detail && detail !== p.injuryStatus) injuryDetails.set(key, detail)
      }
    }
  } catch {
    // No live read: no flag, rather than last month's.
  }

  const sport = normalizeToSupportedSport(String(league.sport)) ?? 'NFL'
  let mediaMap: Awaited<ReturnType<typeof attachPlayerMediaBatch>> | null = null
  try {
    mediaMap = await attachPlayerMediaBatch(
      playersWithMedia.map((p) => ({ playerId: p.playerId, teamAbbr: p.team, sport: sport.toLowerCase() })),
    )
  } catch {
    mediaMap = null
  }
  // Outside the NFL a hosted league's ids are Rolling Insights ids, which collide with Sleeper ids, so the
  // photo comes from the RI row (name-checked) and the Sleeper-id media is never used for it.
  const storedHeadshots = sport === 'NFL'
    ? new Map<string, string>()
    : await resolveStoredHeadshotsBatch(sport, playersWithMedia.map((p) => ({ playerId: p.playerId, playerName: p.name, team: p.team })))
  const afByPlayer = await loadMatchupAfProjections({
    leagueId: league.id,
    playerIds: [...myStarters, ...oppStarters].map((p) => p.playerId),
    season: season.season,
    week,
    sport: String(league.sport),
    platform: league.platform ?? null,
    leagueSettings: league.settings,
  })

  // NFL: opponent, kickoff, opponent rank against the position, crest, bye week and forecast, for the
  // week on screen. Empty for other sports; a failure leaves the rows as they were.
  const outlook = await loadNflRosterOutlook(prisma, {
    league: { id: league.id, sport: String(league.sport), season: season.season, platform: league.platform ?? null, settings: league.settings },
    players: [...myStarters, ...oppStarters].map((p) => ({ id: p.playerId, team: p.team ?? null, position: p.position ?? null })),
    week,
  }).catch((): Awaited<ReturnType<typeof loadNflRosterOutlook>> => new Map())
  // NBA: the same picture for a daily sport — next game, its tip-off, the week's game count, crests
  // and the opponent's rank against the position (./nbaRosterOutlook.ts).
  if (sport === 'NBA') {
    const nba = await loadNbaRosterOutlook(prisma, {
      league: { sport: String(league.sport), season: season.season },
      players: [...myStarters, ...oppStarters].map((p) => ({ id: p.playerId, team: p.team ?? null, position: p.position ?? null })),
      week,
    }).catch((): Awaited<ReturnType<typeof loadNbaRosterOutlook>> => new Map())
    for (const [id, o] of nba) if (!outlook.has(id)) outlook.set(id, o)
  }

  /*
   * An NBA Survivor league plays no head-to-head game, so nothing here writes per-player points and every
   * starter read "—" all week (owner report, 2026-11-24). Its points are Survivor's own (one game per
   * player, or every game), from the same scorer as the weekly total: final once his NBA week is
   * finalized, otherwise what his played games are worth so far.
   */
  let survivorPoints: Map<string, { points: number; final: boolean; games: number }> | null = null
  if (sport === 'NBA' && league.leagueVariant === 'survivor') {
    try {
      const legacy = await prisma.roster.findFirst({ where: { leagueId: league.id, redraftRosterId: myRosterId }, select: { id: true } })
      survivorPoints = legacy ? await nbaSurvivorStarterPoints({ leagueId: league.id, legacyRosterId: legacy.id, week, season: season.season }) : null
    } catch {
      // Points are a read; the matchup stands without them.
      survivorPoints = null
    }
  }

  const mediaFor = (row: NativeStarter) => {
    const outlookMedia = outlook.get(row.playerId)
    const resolved = mediaMap?.get(row.playerId)
    const storedCrest = row.team && resolved?.teamAbbr?.trim().toUpperCase() === row.team.trim().toUpperCase()
      ? liveLogoOrNull(resolved.media.teamLogoUrl)
      : null
    return {
      headshotUrl: (sport === 'NFL' ? resolved?.media.headshotUrl : storedHeadshots.get(row.playerId)) ?? outlookMedia?.headshotUrl ?? null,
      teamLogoUrl: liveLogoOrNull(outlookMedia?.teamLogoUrl) ?? storedCrest,
    }
  }
  const toSlot = (rosterId: string, row: NativeStarter): MatchupPlayerSlot => {
    const sv = rosterId === myRosterId ? survivorPoints?.get(row.playerId) : undefined
    const pts = sv ? sv.points : row.points ?? 0
    const status = sv ? (sv.final ? 'final' : sv.games > 0 ? 'live' : 'upcoming') : slotGameStatus(game, row.points != null)
    const o = outlook.get(row.playerId)
    return sanitizeStarterRow({
      playerId: row.playerId,
      name: row.name,
      position: row.position,
      team: row.team,
      opponent: o?.opponent ?? null,
      ...mediaFor(row),
      currentPoints: pts,
      projectedPoints: afByPlayer.get(row.playerId) ?? pts,
      hasRealProjection: afByPlayer.has(row.playerId),
      afProjectedPoints: afByPlayer.get(row.playerId) ?? null,
      injuryStatus: injuryOf.get(`${rosterId}|${row.playerId}`) ?? null,
      newsBlurb: injuryDetails.get(rosterId + '|' + row.playerId) ?? null,
      weatherSummary: null,
      gameStatus: status,
      gameLabel: status === 'final' ? 'Final' : row.points != null && pts !== 0 ? 'Scoring' : 'Scheduled',
      aiInsight: null,
      outlook: o
        ? { homeAway: o.homeAway, kickoffTimeIso: o.kickoffTimeIso, opponentRank: o.opponentRank, teamLogoUrl: o.teamLogoUrl, byeWeek: o.byeWeek, gamesThisWeek: o.gamesThisWeek ?? null, weather: o.weather, providerProjection: o.projectionSource === 'sleeper' && o.projectedPoints != null ? { points: o.projectedPoints, source: 'sleeper' } : null }
        : null,
    })
  }

  const side = (rosterId: string, starters: NativeStarter[], total: number, bench: ReturnType<typeof benchOf>): MatchupSidePayload => {
    const r = rosterById.get(rosterId)
    const slots = starters.map((s) => toSlot(rosterId, s))
    const af = afSideTotal(slots)
    // The King's bonus is points he plays the week with, so his projections and the win chance hold it too.
    const crown = crownFor(game, rosterId)
    const bonus = crown?.perWeek ?? 0
    const wins = r?.wins ?? 0
    const losses = r?.losses ?? 0
    const ties = r?.ties ?? 0
    const played = wins + losses + ties
    return {
      rosterId,
      teamName: nameOf(rosterId),
      avatarUrl: r?.avatarUrl ?? null,
      record: { wins, losses, ties },
      winPct: played > 0 ? (wins + ties * 0.5) / played : 0,
      totalPoints: total,
      projectedTotal: slots.reduce((s, x) => s + x.projectedPoints, 0) + bonus,
      afProjectedTotal: af.total == null ? null : af.total + bonus,
      afProjectedFrom: af.from,
      projectedTotalIncludesFallback: slots.some((s) => !s.hasRealProjection),
      starters: slots,
      remainingStarters: slots.filter((s) => s.gameStatus !== 'final').length,
      ...(crown ? { crown } : {}),
      ...(bench ? { bench: { ...bench, players: bench.players.map((p) => ({ ...p, ...mediaFor(p) })) } } : {}),
    }
  }

  const myTotal = game ? (game.homeRosterId === myRosterId ? game.homeScore : game.awayScore) : 0
  const oppTotal = game ? (game.homeRosterId === myRosterId ? game.awayScore : game.homeScore) : 0
  const left = side(myRosterId, myStarters, myTotal, myBench)
  const right: MatchupSidePayload = oppRosterId
    ? side(oppRosterId, oppStarters, oppTotal, oppBench)
    : {
        rosterId: 'bye',
        teamName: 'No opponent',
        avatarUrl: null,
        record: { wins: 0, losses: 0, ties: 0 },
        winPct: 0,
        totalPoints: 0,
        projectedTotal: 0,
        projectedTotalIncludesFallback: false,
        starters: [],
        remainingStarters: 0,
      }

  const board = buildNativeBoard(games, nameOf, myRosterId)
  const hasPlayerPoints = [...myStarters, ...oppStarters].some((s) => s.points != null)
  const parkedSide = (rosterId: string | null): ReserveSide => {
    const list = (taxi: boolean) => parkedRows.filter((p) => p.rosterId === rosterId && isTaxi(p.slotType) === taxi).map((p) => {
      const key = p.rosterId + '|' + p.playerId
      return {
        id: p.playerId, name: p.playerName || null, position: p.position, team: p.team,
        imageUrl: mediaFor(parkedRow(p)).headshotUrl,
        status: injuryOf.get(key) ?? null, detail: injuryDetails.get(key) ?? null,
      }
    })
    return { ir: list(false), taxi: list(true) }
  }
  // The taxi list below holds taxi players only, so its spots leave out the college ones counted inside `taxiSlots`.
  const { irSlots, taxiSlots: taxiAndCollege, devySlots = 0 } = resolveRedraftRosterConfig(String(league.sport), league.settings)
  const taxiSlots = taxiAndCollege - devySlots
  const base = applyMatchupCommandCenterMeta({
    reserves: oppRosterId ? reserveSlots({ irSlots, taxiSlots }, parkedSide(myRosterId), parkedSide(oppRosterId)) : undefined,
    headToHead: history ? {
      seasons: [...new Set([season.season, ...history.map(h => h.season)])].sort(),
      ...seriesRecord(history),
    } : null,
    leagueId: league.id,
    season: season.season,
    week,
    sport: String(league.sport),
    matchupStatus: game?.status ?? 'upcoming',
    conceptOverlay: conceptOverlayLabel(league.leagueVariant),
    left,
    right,
    winProbabilityLeft: oppRosterId ? computeMatchupWinProbability(left, right) : null,
    insights: buildMatchupInsightsBlock({ left, right, sport: String(league.sport) }),
    partialData: !mediaMap || !oppRosterId,
  })
  return {
    ...base,
    native: {
      scoreUnit: categories ? 'categories' : 'points',
      playerPointsAvailable: !categories && (hasPlayerPoints || !game || game.status === 'upcoming'),
      gameLabel: game?.label ?? null,
      bye: !game && isByeWeek(games, myRosterId),
      otherGames: board.filter((g) => g.mine && g.id !== game?.id && g.away != null),
      gameNumber: game ? gameIndex + 1 : 0,
      gameCount: mine.length,
    },
  }
}

/**
 * Every finished game between two managers in this league, regular season and playoffs, matched by owner in
 * each season: a roster id lives for one season. The week on screen is left out; it is being played.
 *
 * 🛑 PLAYOFF GAMES LIVE IN THEIR OWN TABLE. Counting `RedraftMatchup` alone left out every playoff meeting,
 * the ones two managers remember, so the record on screen was wrong for exactly those pairs.
 */
async function loadManagerMeetings(args: {
  league: LeagueRow; season: SeasonRow; week: number; mine: string; theirs: string
}): Promise<SeriesMeeting[]> {
  const { league, season, week, mine, theirs } = args
  const pair = [
    { homeRoster: { ownerId: mine }, awayRoster: { ownerId: theirs } },
    { homeRoster: { ownerId: theirs }, awayRoster: { ownerId: mine } },
  ]
  const [regular, playoff] = await Promise.all([
    prisma.redraftMatchup.findMany({
      where: { leagueId: league.id, status: 'final', isMedianMatchup: false, OR: pair, NOT: { seasonId: season.id, week } },
      select: { week: true, season: { select: { season: true } }, homeRoster: { select: { ownerId: true } }, homeScore: true, awayScore: true },
    }),
    prisma.redraftPlayoffMatchup.findMany({
      where: { season: { leagueId: league.id }, status: 'final', OR: pair },
      select: {
        homeRoster: { select: { ownerId: true } }, homeScore: true, awayScore: true,
        round: { select: { roundNumber: true } },
        season: { select: { id: true, season: true, playoffStartWeek: true, playoffRounds: { select: { roundNumber: true } } } },
      },
    }),
  ])
  const meeting = (home: string | undefined, homeScore: number, awayScore: number) =>
    home === mine ? { you: homeScore, them: awayScore } : { you: awayScore, them: homeScore }
  return [
    ...regular.map((g) => ({ season: g.season.season, week: g.week, ...meeting(g.homeRoster.ownerId, g.homeScore, g.awayScore) })),
    ...playoff.flatMap((g) => {
      if (g.homeScore == null || g.awayScore == null) return []
      const round = g.round.roundNumber
      const title = isChampionshipRoundNumber(round)
      const titleRounds = g.season.playoffRounds.map((r) => r.roundNumber).filter(isChampionshipRoundNumber)
      const weeks = playoffRoundWeeks({
        playoffStartWeek: g.season.playoffStartWeek,
        roundNumber: title ? round : round - CONSOLATION_ROUND_OFFSET,
        weeksPerRound: league.playoffWeeksPerRound ?? null,
        finalRoundNumber: titleRounds.length ? Math.max(...titleRounds) : null,
        championshipLength: readChampionshipLength(league.settings),
        seriesLengths: readPlayoffSeriesLengths(league.settings),
      })
      if (!weeks.length || (g.season.id === season.id && weeks.includes(week))) return []
      return [{
        season: g.season.season, week: weeks[weeks.length - 1]!, playoff: true,
        ...meeting(g.homeRoster?.ownerId, g.homeScore, g.awayScore),
      }]
    }),
  ]
}

/** The league scoreboard for one week of a native league's season. Null when it has no season. */
export async function loadNativeScoreboard(params: {
  league: LeagueRow
  viewerUserId: string
  season?: number
  week?: number
}): Promise<{ season: number; week: number; games: NativeBoardGame[] } | null> {
  const season = await loadNativeMatchupSeason(params.league, params.season ?? params.league.season)
  if (!season) return null
  const week = nativeMatchupWeek(params.week, season.currentWeek)
  // Rotisserie has no weekly opponent: its schedule rows are scoring containers pinned at 0-0.
  if (weekScoringMode(params.league.settings, season.season, week) === 'roto') return { season: season.season, week, games: [] }
  const [games, viewerRosterId] = await Promise.all([
    loadNativeWeekGames(params.league, season, week),
    viewerSeasonRosterId(params.league, season, params.viewerUserId),
  ])
  const board = buildNativeBoard(games, teamNameOf(season), viewerRosterId)
  // Points weeks only: a category league's score is categories won, which no points projection predicts.
  if (weekScoringMode(params.league.settings, season.season, week) !== 'points' || board.length === 0) {
    return { season: season.season, week, games: board }
  }
  const projections = await loadBoardTeamProjections(params.league, season, week, board).catch(() => new Map<string, NativeTeamProjection>())
  return { season: season.season, week, games: withBoardProjections(board, projections) }
}

/**
 * Each team's starters for a week's PROJECTION, with the AF projection per player: the saved lineup, or for
 * a best ball league the best lineup by projection (lib/bestball/matchupWeekLineup.ts) — the lineup its
 * Matchup tab draws before the week is scored. Shared by the scoreboard and the League page's week cards so
 * every "Proj" for a team is the same number. Three reads for the whole league.
 */
export async function loadWeekProjectedStarters(params: {
  league: LeagueRow
  seasonYear: number
  week: number
  rosterIds: readonly string[]
}): Promise<{ startersByRoster: Map<string, string[]>; af: Map<string, number> }> {
  const { league, seasonYear, week, rosterIds } = params
  if (rosterIds.length === 0) return { startersByRoster: new Map(), af: new Map() }
  const [players, lineups] = await Promise.all([
    prisma.redraftRosterPlayer.findMany({
      where: { rosterId: { in: [...rosterIds] }, droppedAt: null },
      select: { rosterId: true, playerId: true, slotType: true, position: true },
    }),
    loadWeekLineups(prisma, { redraftRosterIds: [...rosterIds], season: seasonYear, week }),
  ])
  const afFor = (playerIds: string[]) =>
    playerIds.length === 0
      ? Promise.resolve(new Map<string, number>())
      : loadMatchupAfProjections({
          leagueId: league.id,
          playerIds,
          season: seasonYear,
          week,
          sport: String(league.sport),
          platform: league.platform ?? null,
          leagueSettings: league.settings,
        })
  const startersByRoster = new Map<string, string[]>()
  const bestBallSlots = bestBallSlotsFor(league, weekScoringMode(league.settings, seasonYear, week) !== 'points')
  if (bestBallSlots) {
    // Every player who could count is projected, then the optimizer seats each team's best projected lineup.
    const af = await afFor([...new Set(players.map((p) => p.playerId))])
    for (const rosterId of rosterIds) {
      const mine = players.filter((p) => p.rosterId === rosterId)
      const picked = bestBallWeekStarterIds({
        players: mine.map((p) => ({ playerId: p.playerId, position: p.position, slotType: weekSlotType(p, lineups) })),
        scores: null,
        slots: bestBallSlots,
        projections: af,
      })
      const ids = picked.source === 'none'
        ? mine.filter((p) => isNflRedraftScoringStarterSlot(weekSlotType(p, lineups))).map((p) => p.playerId)
        : [...picked.ids]
      if (ids.length) startersByRoster.set(rosterId, ids)
    }
    return { startersByRoster, af }
  }
  for (const p of players) {
    if (!isNflRedraftScoringStarterSlot(weekSlotType(p, lineups))) continue
    const list = startersByRoster.get(p.rosterId) ?? []
    list.push(p.playerId)
    startersByRoster.set(p.rosterId, list)
  }
  const af = await afFor([...new Set([...startersByRoster.values()].flat())])
  return { startersByRoster, af }
}

/**
 * Every playing team's AF projection for the week: its starters that week (`loadWeekProjectedStarters`),
 * each projected in this league's scoring by the same reader the matchup card uses — so the scoreboard's
 * number for the viewer's team matches the "Proj" on their own matchup.
 */
async function loadBoardTeamProjections(
  league: LeagueRow,
  season: SeasonRow,
  week: number,
  board: readonly NativeBoardGame[],
): Promise<Map<string, NativeTeamProjection>> {
  const rosterIds = [...new Set(board.flatMap((g) => [g.home.rosterId, ...(g.away ? [g.away.rosterId] : [])]))]
  const { startersByRoster, af } = await loadWeekProjectedStarters({ league, seasonYear: season.season, week, rosterIds })
  if (startersByRoster.size === 0) return new Map()
  const out = new Map<string, NativeTeamProjection>()
  for (const [rosterId, ids] of startersByRoster) {
    const t = afSideTotal(ids.map((id) => ({ afProjectedPoints: af.get(id) ?? null })))
    if (t.total == null) continue
    out.set(rosterId, { total: t.total, complete: t.from === ids.length })
  }
  return out
}
