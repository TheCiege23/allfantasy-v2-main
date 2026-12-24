import 'server-only'

/**
 * The two teams in a deal: their rosters, whether each is contending or rebuilding (`./teamWindow.ts`), and in a
 * King of the Hill league what the King stands to lose with the crown (`lib/king-of-the-hill/tradeRisk.ts`).
 *
 * Read once per grader, and only when a deal is graded from the viewer's side. Never for a completed trade: today's
 * roster and standings are not the ones the trade was made with.
 *
 * ⚠ THE CALLER HAS ALREADY PROVEN MEMBERSHIP, as with `createLeagueTradeGrader`.
 */
import { prisma } from '@/lib/prisma'
import { leagueWeekFromSettings } from '@/lib/core-app/seasonTimeline'
import { isKingOfTheHillLeague } from '@/lib/king-of-the-hill/rules'
import { readPlayoffFormat } from '@/lib/core-app/outlookFormat'
import { nativeWeeklyLeague, weeklyFormat } from '@/lib/core-app/weeklyCapabilities'
import { getTradeManagerStrategy } from '@/lib/league-trade-engine/managerStrategy'
import { resolveSportWeek } from '@/lib/season-week/seasonWeekService'
import { resolveViewerLeagueRoster } from '@/lib/trade-intel/viewerLeagueRoster'
import { adviceTeamSelect, nativeStandings, teamForTradeRoster } from './tradeSeasonOutlook'
import { rosteredIdsOf } from './tradePlayers'
import { windowForManager, windowFromStandings, type TeamWindow } from './teamWindow'
import type { DealTeam, DealTeams } from './teamGrade'

/** Fantasy seasons end here in the NFL, playoffs included. */
export const NFL_FANTASY_WEEKS = 17

export type LeagueTeams = {
  teams: Array<DealTeam & { aliases: readonly string[] }>
  /** How much of the NFL fantasy season is left, 0 to 1. Null outside the NFL, or when the week cannot be told. */
  nflSeasonLeft: number | null
}

const bareId = (id: string) => id.replace(/^sleeper:/, '')

/** The players who can start: everyone on the roster except injured reserve and the taxi squad. */
export function activeRosterIds(playerData: unknown): string[] {
  const pd = (playerData && typeof playerData === 'object' && !Array.isArray(playerData) ? playerData : {}) as Record<string, unknown>
  const parked = new Set(rosteredIdsOf({ reserve: pd.reserve, taxi: pd.taxi, ir: pd.ir }).map(bareId))
  return rosteredIdsOf(playerData).filter((id) => !parked.has(bareId(id)))
}

/** The first week a player acquired now can help, or null when the schedule cannot say. */
async function firstWeekAhead(sport: string, season: number | null): Promise<number | null> {
  if (!season) return null
  const week = await resolveSportWeek(sport, season).catch(() => null)
  if (!week?.ok) return null
  return week.state === 'upcoming' ? week.sportWeek : week.nextSportWeek ?? week.sportWeek + 1
}

const NOT_PLAYING = new Set(['pre_draft', 'drafting', 'setup', 'complete', 'completed'])

export async function loadLeagueTeams(leagueId: string): Promise<LeagueTeams | null> {
  const [league, standingsRows, rosters] = await Promise.all([
    prisma.league.findUnique({
      where: { id: leagueId },
      select: {
        id: true, sport: true, season: true, status: true, leagueType: true, leagueVariant: true, platform: true, platformLeagueId: true,
        settings: true, playoffTeams: true, playoffStartWeek: true, guillotineMode: true,
      },
    }),
    prisma.leagueTeam.findMany({ where: { leagueId, lifecycleState: { not: 'ARCHIVED' } }, select: adviceTeamSelect }),
    prisma.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true, redraftRosterId: true, playerData: true } }),
  ])
  if (!league) return null
  const sport = String(league.sport).toUpperCase()
  const native = nativeWeeklyLeague(league)
  const [current, ahead, crown] = await Promise.all([
    nativeStandings(league, standingsRows, rosters),
    firstWeekAhead(sport, league.season ?? null),
    // A crown that cannot be read leaves every letter as it is in any other league.
    isKingOfTheHillLeague(league)
      ? import('@/lib/king-of-the-hill/tradeRiskLoader').then((m) => m.loadKingTradeRisk(leagueId)).catch((error: unknown) => {
          console.error('[trade grade] king of the hill crown read failed', error)
          return null
        })
      : null,
  ])
  const standings = current.standings
  const format = league.guillotineMode ? 'elimination' as const : weeklyFormat(league)
  const playoffs = readPlayoffFormat(league.settings, standings.length, native ? league.playoffTeams : null)
  const playoffStart = current.season?.playoffStartWeek ?? (native ? league.playoffStartWeek : null)
  const lastWeek = playoffStart && playoffStart > 1 ? playoffStart - 1 : playoffs.regularSeasonEndWeek
  const week = current.season?.currentWeek || ahead || leagueWeekFromSettings(league.settings)
  const playing = !NOT_PLAYING.has(String(league.status ?? '').toLowerCase())
  const windowOf = (teamId: string): TeamWindow | null => playing ? windowFromStandings({
    teams: standings.map((t) => ({ id: t.id, wins: t.wins, losses: t.losses, ties: t.ties, pointsFor: t.pointsFor, rank: t.currentRank })),
    teamId,
    format,
    // With divisions the last spot is not simply the Nth-best record, so the team's own record is read instead.
    playoffSpots: playoffs.playoffTeamsSource === 'league' && !standings.some((t) => t.divisionId) ? playoffs.playoffTeams : null,
    regularSeasonOver: week != null && lastWeek != null && week > lastWeek,
  }) : null

  return {
    teams: rosters.map((roster) => {
      const team = teamForTradeRoster(roster, standings)
      const source = (roster.playerData as { source_team_id?: unknown } | null)?.source_team_id
      return {
        rosterId: roster.id,
        playerData: roster.playerData,
        ids: rosteredIdsOf(roster.playerData),
        activeIds: activeRosterIds(roster.playerData),
        window: team ? windowOf(team.id) : null,
        ...(crown && roster.redraftRosterId === crown.kingRosterId ? { crown } : {}),
        aliases: [roster.id, roster.redraftRosterId, roster.platformUserId, team?.id, team?.externalId, source == null ? null : String(source)]
          .filter((id): id is string => Boolean(id)),
      }
    }),
    nflSeasonLeft: sport === 'NFL' && ahead != null
      ? Math.min(1, Math.max(0, (NFL_FANTASY_WEEKS - ahead + 1) / NFL_FANTASY_WEEKS)) : null,
  }
}

export type DealTeamsRequest = {
  /** Price the deal for this roster rather than the grader's user (the nightly trade agent). It grades each side itself. */
  needRoster?: { playerData: unknown; rosterId?: string } | null
  /** The other team, by roster id or team id, when the surface knows it. */
  partner?: string | null
  /**
   * Grade the `give` side as THIS team, by roster id or team id, whoever runs it: a 3 to 5 team deal gives every team
   * its own letter. Null when no single team matches. A goal its manager saved is never applied: the letter is shown
   * to the rest of the league. The other team comes back only when `partner` names it too.
   */
  ownTeam?: string | null
}

export type DealTeamsLoader = (request: DealTeamsRequest) => Promise<(DealTeams & { nflSeasonLeft: number | null }) | null>

type Deps = {
  load: typeof loadLeagueTeams
  viewerRosterId: (leagueId: string, userId: string) => Promise<string | null>
  goal: (leagueId: string, userId: string) => Promise<'win-now' | 'balanced' | 'rebuild' | null>
}

const PROD: Deps = {
  load: loadLeagueTeams,
  viewerRosterId: async (leagueId, userId) => {
    const viewer = await resolveViewerLeagueRoster(leagueId, userId)
    return viewer.ok ? viewer.roster.id : null
  },
  goal: async (leagueId, userId) => (await getTradeManagerStrategy(leagueId, userId))?.active ?? null,
}

/** One loader per grader: the league's teams are read on the first deal that asks and kept. Never throws. */
export function createDealTeams(args: { leagueId: string; userId?: string | null }, deps: Deps = PROD): DealTeamsLoader {
  let league: Promise<LeagueTeams | null> | null = null
  let viewer: Promise<{ rosterId: string | null; goal: Awaited<ReturnType<Deps['goal']>> }> | null = null
  const safely = async <T>(run: () => Promise<T>): Promise<T | null> => { try { return await run() } catch { return null } }

  return async ({ needRoster, partner, ownTeam }) => {
    const named = partner?.trim()
    const partnerIn = (teams: LeagueTeams['teams']): DealTeam | null => {
      const matches = named ? teams.filter((t) => t.aliases.includes(named)) : []
      return matches.length === 1 ? matches[0]! : null
    }
    const own = ownTeam?.trim()
    if (own) {
      const all = await (league ??= safely(() => deps.load(args.leagueId)))
      const mine = all?.teams.filter((t) => t.rosterId === own || t.aliases.includes(own)) ?? []
      if (!all || mine.length !== 1) return null
      return { you: { ...mine[0]!, window: windowForManager(mine[0]!.window, null) }, others: [],
        partner: partnerIn(all.teams.filter((t) => t !== mine[0])), nflSeasonLeft: all.nflSeasonLeft }
    }
    if (!needRoster && !args.userId) return null
    const [loaded, me] = await Promise.all([
      (league ??= safely(() => deps.load(args.leagueId))),
      args.userId
        ? (viewer ??= Promise.all([
            safely(() => deps.viewerRosterId(args.leagueId, args.userId!)),
            safely(() => deps.goal(args.leagueId, args.userId!)),
          ]).then(([rosterId, goal]) => ({ rosterId, goal })))
        : null,
    ])
    if (!loaded) return null
    const wanted = needRoster ? needRoster.rosterId ?? null : me?.rosterId ?? null
    const found = wanted ? loaded.teams.find((t) => t.rosterId === wanted) ?? null : null
    // A goal belongs to the manager who saved it: applied to their own roster, never to the other team's.
    const you: DealTeam | null = found
      ? { ...found, window: windowForManager(found.window, found.rosterId === me?.rosterId ? me?.goal ?? null : null) }
      : needRoster
        ? { rosterId: wanted ?? '', playerData: needRoster.playerData, ids: rosteredIdsOf(needRoster.playerData), activeIds: activeRosterIds(needRoster.playerData), window: null }
        : null
    const others = needRoster ? [] : loaded.teams.filter((t) => t.rosterId !== found?.rosterId)
    return { you, others, partner: partnerIn(others), nflSeasonLeft: loaded.nflSeasonLeft }
  }
}
