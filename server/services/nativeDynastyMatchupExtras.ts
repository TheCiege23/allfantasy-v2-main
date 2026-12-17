import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { getMatchupDetail, loadPlayerStatusTags } from '@/lib/core-app/matchupExtras'
import {
  buildMatchupSeries,
  type MatchupReserve,
  type MatchupSeries,
  type PlayerStatusTag,
  type ReservePlayer,
  type SeriesWeekRow,
} from '@/lib/core-app/matchupExtrasModel'
import {
  CONSOLATION_ROUND_OFFSET,
  isChampionshipRoundNumber,
  playoffRoundWeeks,
  readChampionshipLength,
} from '@/lib/playoff-runtime/playoffRoundWeeks'
import { readPlayoffSeriesLengths } from '@/lib/playoff-runtime/playoffSeries'
import { isInjuredReserveRosterSlot, resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'

/**
 * What a dynasty league hosted on AllFantasy adds to its matchup: both teams' injured reserve and taxi,
 * why each player may not play, and the whole series between the two managers. An imported league gets the
 * same three from `lib/core-app/matchupExtras.ts`; the screen draws both with the same pieces.
 *
 * Read-only, stored rows only. Each part fails to "not shown" on its own.
 */

type ReserveRow = { rosterId: string; playerId: string; name: string; position: string; team: string | null; slot: string; imageUrl: string | null }
type LeagueLike = { id: string; sport: unknown; settings: unknown; platform: string | null; playoffWeeksPerRound?: number | null }
type Person = { id: string; ownerId: string; teamName: string | null }

export async function loadNativeDynastyExtras(args: {
  league: LeagueLike
  viewerUserId: string
  season: number
  week: number
  game: number | null
  mine: Person
  theirs: Person
  starters: ReadonlyArray<{ playerId: string; name: string; position: string; team: string | null }>
  /** Every player stashed on injured reserve, taxi or devy, with the slot he sits in this week. */
  roster: readonly ReserveRow[]
}): Promise<{ statuses: Map<string, PlayerStatusTag>; reserve: MatchupReserve; series: MatchupSeries | null }> {
  const { league, mine, theirs } = args
  const sport = String(league.sport ?? 'NFL').toUpperCase()
  const ir = args.roster.filter((p) => isInjuredReserveRosterSlot(p.slot))
  const taxi = args.roster.filter((p) => p.slot.trim().toLowerCase() === 'taxi')
  const [statuses, series] = await Promise.all([
    loadPlayerStatusTags(
      sport,
      [...args.starters, ...ir, ...taxi].map((p) => ({
        key: p.playerId,
        // Only a hosted football league stores Sleeper ids; elsewhere the same digits are another vendor's player.
        sleeperId: sport === 'NFL' ? p.playerId : null,
        name: p.name,
        team: p.team,
        position: p.position,
      })),
    ).catch(() => new Map<string, PlayerStatusTag>()),
    (isNativePlatform(league.platform) ? loadHostedSeries(args) : loadSwitchedSeries(args)).catch(() => null),
  ])
  const pick = (rows: readonly ReserveRow[], rosterId: string): ReservePlayer[] =>
    rows
      .filter((p) => p.rosterId === rosterId)
      .map((p) => ({ playerId: p.playerId, sleeperId: null, name: p.name, position: p.position, team: p.team, imageUrl: p.imageUrl, status: statuses.get(p.playerId) ?? null }))
  const config = resolveRedraftRosterConfig(sport, league.settings)
  return {
    statuses,
    reserve: {
      you: { ir: pick(ir, mine.id), taxi: pick(taxi, mine.id) },
      opponent: { ir: pick(ir, theirs.id), taxi: pick(taxi, theirs.id) },
      irSlots: config.irSlots,
      taxiSlots: config.taxiSlots,
    },
    series,
  }
}

/** A league switched here keeps its old seasons on file under the preview's reader: one answer for both screens. */
async function loadSwitchedSeries(args: { league: LeagueLike; viewerUserId: string; week: number; game: number | null; theirs: Person }): Promise<MatchupSeries | null> {
  const data = await getMatchupDetail(args.league.id, args.viewerUserId, args.week, null, args.game)
  const opponent = data?.teams.available ? data.teams.data.opponent.teamName : null
  // A different opponent there would put another manager's history on this card.
  const same = opponent != null && opponent.trim().toLowerCase() === (args.theirs.teamName ?? '').trim().toLowerCase()
  return same ? data?.series ?? null : null
}

/**
 * Every finished game between these two MANAGERS, found by owner in each season: a roster id lives for one
 * season, and a team someone else took over is not this rivalry.
 */
async function loadHostedSeries(args: { league: LeagueLike; season: number; week: number; mine: Person; theirs: Person }): Promise<MatchupSeries | null> {
  const { league, mine, theirs } = args
  const seasons = await prisma.redraftSeason.findMany({
    where: { leagueId: league.id },
    select: {
      id: true,
      season: true,
      playoffStartWeek: true,
      rosters: { where: { ownerId: { in: [mine.ownerId, theirs.ownerId] } }, select: { id: true, ownerId: true } },
    },
  })
  const pairs = seasons.flatMap((s) => {
    const you = s.rosters.find((r) => r.ownerId === mine.ownerId)?.id
    const them = s.rosters.find((r) => r.ownerId === theirs.ownerId)?.id
    return you && them ? [{ ...s, you, them }] : []
  })
  if (!pairs.length) return null
  const meeting = pairs.flatMap((p) => [
    { seasonId: p.id, homeRosterId: p.you, awayRosterId: p.them },
    { seasonId: p.id, homeRosterId: p.them, awayRosterId: p.you },
  ])
  const [regular, playoff, rounds] = await Promise.all([
    prisma.redraftMatchup.findMany({
      where: { isMedianMatchup: false, status: { in: ['final', 'complete', 'completed'] }, OR: meeting },
      select: { seasonId: true, week: true, homeRosterId: true, homeScore: true, awayScore: true },
    }),
    prisma.redraftPlayoffMatchup.findMany({
      where: { status: 'final', OR: meeting },
      select: { seasonId: true, homeRosterId: true, homeScore: true, awayScore: true, round: { select: { roundNumber: true } } },
    }),
    prisma.redraftPlayoffRound.findMany({
      where: { seasonId: { in: pairs.map((p) => p.id) } },
      select: { seasonId: true, roundNumber: true },
    }),
  ])
  const byId = new Map(pairs.map((p) => [p.id, p]))
  const row = (seasonId: string, week: number, home: string | null, homeScore: number, awayScore: number): SeriesWeekRow[] => {
    const p = byId.get(seasonId)
    if (!p) return []
    const yoursIsHome = home === p.you
    return [{ season: p.season, week, you: yoursIsHome ? homeScore : awayScore, them: yoursIsHome ? awayScore : homeScore }]
  }
  const playoffWeek = (seasonId: string, roundNumber: number): number | null => {
    const p = byId.get(seasonId)
    if (!p) return null
    const title = isChampionshipRoundNumber(roundNumber)
    const titleRounds = rounds.filter((r) => r.seasonId === seasonId && isChampionshipRoundNumber(r.roundNumber)).map((r) => r.roundNumber)
    const weeks = playoffRoundWeeks({
      playoffStartWeek: p.playoffStartWeek,
      roundNumber: title ? roundNumber : roundNumber - CONSOLATION_ROUND_OFFSET,
      weeksPerRound: league.playoffWeeksPerRound ?? null,
      finalRoundNumber: titleRounds.length ? Math.max(...titleRounds) : null,
      championshipLength: readChampionshipLength(league.settings),
      seriesLengths: readPlayoffSeriesLengths(league.settings),
    })
    return weeks[weeks.length - 1] ?? null
  }
  const weekly = [
    ...regular.flatMap((g) => row(g.seasonId, g.week, g.homeRosterId, g.homeScore, g.awayScore)),
    ...playoff.flatMap((g) => {
      const week = playoffWeek(g.seasonId, g.round.roundNumber)
      return week == null || g.homeScore == null || g.awayScore == null ? [] : row(g.seasonId, week, g.homeRosterId, g.homeScore, g.awayScore)
    }),
  ]
  return buildMatchupSeries({
    mine: mine.ownerId,
    facts: [],
    weekly,
    exclude: { season: args.season, week: args.week },
    seasonsOnFile: seasons.map((s) => s.season),
    playoffStartBySeason: new Map(seasons.map((s) => [s.season, s.playoffStartWeek])),
    matchedBy: 'managers',
  })
}
