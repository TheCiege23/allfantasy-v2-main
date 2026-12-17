/**
 * Build deterministic context for Zombie AI. PROMPT 355.
 * AI must NEVER decide: infection, serum/weapon/ambush legality, promotion/relegation, trade legality, dangerous drop.
 * Only data for narration and strategy advice.
 */

import { buildHistoricalContext } from '@/lib/ai/historicalContextBuilder'
import { getZombieLeagueConfig } from '../ZombieLeagueConfig'
import { getWhispererRosterId, getAllStatuses } from '../ZombieOwnerStatusService'
import { getWeeklyBoardData } from '../ZombieWeeklyBoardService'
import { getAmbushBalance } from '../ZombieAmbushEngine'
import { getTotalWinningsByRoster } from '../ZombieWeeklyWinningsLedger'
import { evaluateCollusionFlags } from '../ZombieCollusionFlagService'
import { evaluateDangerousDrops } from '../ZombieValuableDropGuard'
import { loadNativeWeekResults } from '../ZombieInfectionEngine'
import { pickChompinBlock, zombieRosterDisplayNames } from '../zombieHomeSummary'
import { canViewerSeeWhisperer } from '../whispererVisibility'
import { prisma } from '@/lib/prisma'

export type ZombieAIType =
  | 'survival_strategy'
  | 'zombie_strategy'
  | 'whisperer_strategy'
  | 'serum_timing_advice'
  | 'weapon_timing_advice'
  | 'ambush_planning_advice'
  | 'stay_alive_framing'
  | 'lineup_zombie_context'
  | 'weekly_zombie_recap'
  | 'most_at_risk'
  | 'chompin_block_explanation'
  | 'serum_weapon_holders_commentary'
  | 'whisperer_pressure_summary'
  | 'commissioner_review_summary'

export type ZombieUniverseAIType =
  | 'promotion_relegation_outlook'
  | 'level_storylines'
  | 'top_survivor_runs'
  | 'fastest_spread_analysis'
  | 'league_health_summary'
  | 'commissioner_anomaly_summary'

export interface ZombieAIDeterministicContext {
  leagueId: string
  sport: string
  week: number
  config: {
    whispererSelection: string
    infectionLossToWhisperer: boolean
    infectionLossToZombie: boolean
    serumReviveCount: number
    zombieTradeBlocked: boolean
  }
  whispererRosterId: string | null
  /** Set when the Whisperer's identity was redacted for this viewer (see lib/zombie/whispererRedaction). */
  whispererHidden?: boolean
  survivors: string[]
  zombies: string[]
  statuses: { rosterId: string; status: string }[]
  movementWatch: { rosterId: string; leagueId: string; reason: string; projectedLevelId: string | null }[]
  rosterDisplayNames: Record<string, string>
  myRosterId: string | null
  myResources: { serums: number; weapons: number; ambush: number }
  winningsByRoster: Record<string, number>
  serumBalanceByRoster: Record<string, number>
  weaponBalanceByRoster: Record<string, number>
  chompinBlockCandidates: string[]
  collusionFlags: { rosterIdA: string; rosterIdB: string; teamNameA?: string; teamNameB?: string; flagType: string; severity?: string; summary?: string }[]
  dangerousDropFlags: { rosterId: string; playerId: string; playerName?: string | null; estimatedValue: number; threshold: number }[]
  historicalContext: string | null
}

/**
 * Build deterministic context for Zombie league AI. No legal outcomes — only data for advice/narrative.
 */
export async function buildZombieAIContext(args: {
  leagueId: string
  week: number
  userId: string
}): Promise<ZombieAIDeterministicContext | null> {
  const { leagueId, week, userId } = args
  const config = await getZombieLeagueConfig(leagueId)
  if (!config) return null

  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: {
      sport: true,
      zombieLeague: {
        select: { universeId: true, season: true, whispererIsPublic: true, whispererRecord: { select: { isPubliclyRevealed: true } } },
      },
    },
  })
  const sport = league?.sport ?? 'NFL'
  const universeId = league?.zombieLeague?.universeId ?? null

  const [
    whispererRosterId,
    statuses,
    board,
    myRosterId,
    rosters,
    teams,
    winnings,
    collusionFlags,
    dangerousDropFlags,
  ] = await Promise.all([
    getWhispererRosterId(leagueId),
    getAllStatuses(leagueId),
    getWeeklyBoardData(leagueId, week, universeId),
    prisma.roster.findFirst({ where: { leagueId, platformUserId: userId }, select: { id: true } }).then((r) => r?.id ?? null),
    prisma.roster.findMany({
      where: { leagueId },
      select: { id: true, platformUserId: true, playerData: true, redraftRoster: { select: { teamName: true, ownerName: true } } },
      orderBy: { id: 'asc' },
    }),
    prisma.leagueTeam.findMany({
      where: { leagueId },
      select: { id: true, teamName: true, ownerName: true, externalId: true, platformUserId: true, claimedByUserId: true },
    }),
    getTotalWinningsByRoster(leagueId),
    evaluateCollusionFlags(leagueId),
    evaluateDangerousDrops(leagueId),
  ])

  /*
   * 🛑 THIS PAIRED THE Nth ROSTER (by id) WITH THE Nth TEAM (by standings rank), so Chimmy gave one manager's
   * role, serums and danger to another's team name, and the pairing changed whenever the standings did. The
   * shared roster-to-team rule is the one every Zombie screen uses.
   */
  const rosterDisplayNames = zombieRosterDisplayNames(rosters, teams)

  // Who scored lowest this week. A Whisperer the league cannot see is ranked with the Survivors: leaving a
  // low score out of the list would point at the one team missing from it.
  const zl = league?.zombieLeague
  const whispererOpenToAll = canViewerSeeWhisperer({
    whispererIsPublic: zl?.whispererIsPublic, isPubliclyRevealed: zl?.whispererRecord?.isPubliclyRevealed,
    viewerIsCommissioner: false, viewerIsWhisperer: false,
  })
  const weekResults = zl ? await loadNativeWeekResults(leagueId, week, zl.season).catch(() => null) : null
  const chompinBlockCandidates = pickChompinBlock(
    weekResults,
    whispererOpenToAll || !whispererRosterId ? board.survivors : [...board.survivors, whispererRosterId],
  )

  const serumBalanceByRoster: Record<string, number> = {}
  const weaponBalanceByRoster: Record<string, number> = {}
  const ledgerRows = await prisma.zombieResourceLedger.findMany({
    where: { leagueId, resourceType: { in: ['serum', 'weapon'] } },
    select: { rosterId: true, resourceType: true, balance: true },
  })
  for (const r of rosters) {
    serumBalanceByRoster[r.id] = ledgerRows.filter((l) => l.rosterId === r.id && l.resourceType === 'serum').reduce((s, l) => s + l.balance, 0)
    weaponBalanceByRoster[r.id] = ledgerRows.filter((l) => l.rosterId === r.id && l.resourceType === 'weapon').reduce((s, l) => s + l.balance, 0)
  }

  if (sport === 'NFL' && await prisma.redraftSeason.findFirst({ where: { leagueId }, select: { id: true } })) {
    const nativeTeams = await prisma.zombieLeagueTeam.findMany({ where: { leagueId }, include: { items: { where: { isUsed: false, isExpired: false }, select: { itemType: true } } } })
    for (const team of nativeTeams) {
      serumBalanceByRoster[team.rosterId] = team.items.filter(i => i.itemType.includes('serum')).length
      weaponBalanceByRoster[team.rosterId] = team.items.filter(i => i.itemType.startsWith('weapon_')).length
    }
  }

  let myResources = { serums: 0, weapons: 0, ambush: 0 }
  if (myRosterId) {
    myResources = {
      serums: serumBalanceByRoster[myRosterId] ?? 0,
      weapons: weaponBalanceByRoster[myRosterId] ?? 0,
      ambush: await getAmbushBalance(leagueId, myRosterId),
    }
  }

  return {
    leagueId,
    sport: String(sport),
    week,
    config: {
      whispererSelection: config.whispererSelection,
      infectionLossToWhisperer: config.infectionLossToWhisperer,
      infectionLossToZombie: config.infectionLossToZombie,
      serumReviveCount: config.serumReviveCount,
      zombieTradeBlocked: config.zombieTradeBlocked,
    },
    whispererRosterId,
    survivors: board.survivors,
    zombies: board.zombies,
    statuses: statuses.map((s) => ({ rosterId: s.rosterId, status: s.status })),
    movementWatch: board.movementWatch,
    rosterDisplayNames,
    myRosterId,
    myResources,
    winningsByRoster: winnings,
    serumBalanceByRoster,
    weaponBalanceByRoster,
    chompinBlockCandidates,
    collusionFlags: collusionFlags.map(({ leagueId: _league, ...flag }) => flag),
    dangerousDropFlags: dangerousDropFlags.map((f) => ({
      rosterId: f.rosterId,
      playerId: f.playerId,
      playerName: f.playerName,
      estimatedValue: f.estimatedValue,
      threshold: f.threshold,
    })),
    // buildHistoricalContext returns a rich HistoricalContext object; the
    // zombie AI context only needs the summary blurb for prompt injection.
    historicalContext: await buildHistoricalContext(leagueId)
      .then((ctx) => ctx?.summaryText ?? null)
      .catch(() => null),
  }
}

export interface ZombieUniverseAIDeterministicContext {
  universeId: string
  sport: string
  standings: {
    leagueId: string
    rosterId: string
    levelName: string
    status: string
    totalPoints: number
    winnings: number
    serums: number
    weapons: number
    weekKilled: number | null
  }[]
  movementProjections: { rosterId: string; leagueId: string; reason: string; projectedLevelId: string | null }[]
  rosterDisplayNames: Record<string, string>
}

/**
 * Build deterministic context for universe-wide Zombie AI. No promotion/relegation decisions — only data.
 */
export async function buildZombieUniverseAIContext(args: {
  universeId: string
  userId: string
}): Promise<ZombieUniverseAIDeterministicContext | null> {
  const { universeId } = args
  const standings = await prisma.zombieUniverse.findUnique({
    where: { id: universeId },
    select: { id: true, sport: true },
  })
  if (!standings) return null

  const { getUniverseStandings } = await import('../ZombieUniverseStandingsService')
  const { getMovementProjections } = await import('../ZombieMovementEngine')

  const [rows, movement] = await Promise.all([
    getUniverseStandings(universeId),
    getMovementProjections(universeId),
  ])

  const rosterDisplayNames: Record<string, string> = {}
  for (const r of rows) {
    rosterDisplayNames[r.rosterId] = r.displayName ?? 'A team' // never the raw id
  }

  return {
    universeId,
    sport: standings.sport ?? 'NFL',
    standings: rows.map((r) => ({
      leagueId: r.leagueId,
      rosterId: r.rosterId,
      levelName: r.levelName,
      status: r.status,
      totalPoints: r.totalPoints,
      winnings: r.winnings,
      serums: r.serums,
      weapons: r.weapons,
      weekKilled: r.weekKilled,
    })),
    movementProjections: movement,
    rosterDisplayNames,
  }
}
