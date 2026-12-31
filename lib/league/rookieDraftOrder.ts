/**
 * lib/league/rookieDraftOrder.ts
 * Computes rookie draft order for dynasty/C2C/devy leagues (future seasons).
 *
 * Two modes:
 * 1. WORST_TO_FIRST: Non-playoff teams by worst record (fewest wins, then fewest PF).
 *    Playoff teams by seeding. Champion picks last, runner-up picks 2nd to last.
 *
 * 2. REVERSE_MAX_PF: Non-playoff teams by lowest Max PF (points for, last week of
 *    regular season). Playoff teams by seeding. Champion last, runner-up 2nd to last.
 *
 * The system auto-calculates using end-of-regular-season data (before playoffs start)
 * for non-playoff teams and playoff seeding/results for playoff teams.
 *
 * 🛑 ONE RULE, THE ENGINE'S (phase 9, 2026-10-29). This file used to sort teams itself, and it disagreed
 * with the live order (`lib/rookie-order/rookieOrderEngine.ts`): it ordered playoff teams by
 * regular-season rank, so the top seed picked last as "Champion" whoever won the title (a 4th seed who
 * won the final picked 6th of 9 in the dynasty full-season simulation). Now, whenever the league has a
 * season to read (`loadRookieOrderInput`, native and imported alike), the order IS the engine's, with
 * `worst_to_first` → reverse record and `reverse_max_pf` → reverse Max PF for the non-playoff teams and
 * original seed with the finalists last, for the playoff field — the same rule the live order uses by default.
 * The old sort below runs only when there is no season to read, or a team cannot be matched.
 */

import { prisma } from '@/lib/prisma'
import { buildRosterIdResolver } from '@/lib/league/league-settings-draft-sync'
import { computeRookieOrder, type RookieOrderConfig } from '@/lib/rookie-order/rookieOrderEngine'
import { isSeasonTotalBestBallLeague } from '@/lib/bestball/seasonTotalLeague'
import { bestBallSettingsHaveNoPlayoffs } from '@/lib/bestball/noPlayoffSeason'

import { isSpecialRookieOrderMode, type DraftWheel, type RookieLotteryFormat, type RookieLotteryRanking, type SpecialRookieOrderMode } from '@/lib/rookie-order/specialRookieOrder'

export type RookieDraftOrderMode = 'worst_to_first' | 'reverse_max_pf'
type SavedRookieDraftOrderMode = RookieDraftOrderMode | SpecialRookieOrderMode

interface RookieDraftSlot {
  slot: number
  teamId: string
  teamName: string
  ownerName: string
  avatarUrl: string | null
  /** Stat used for ordering: wins (worst_to_first) or maxPF (reverse_max_pf) */
  orderValue: number
  orderLabel: string
  isPlayoffTeam: boolean
  playoffFinish: string | null // 'Champion', 'Runner-Up', 'Seed 3', etc.
}

interface RookieDraftOrderResult {
  mode: RookieDraftOrderMode
  season: number // The season this draft order is FOR (next season)
  basedOnSeason: number // The season data is FROM
  slots: RookieDraftSlot[]
  playoffTeamCount: number
  nonPlayoffTeamCount: number
  warning: string | null
}

/**
 * Compute rookie draft order for the next season.
 * Uses current season's data: end-of-regular-season standings for non-playoff,
 * and playoff results for playoff teams.
 */
export async function computeRookieDraftOrder(
  leagueId: string,
  mode: RookieDraftOrderMode
): Promise<RookieDraftOrderResult> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: {
      id: true, season: true, leagueSize: true, settings: true, leagueType: true, bestBallMode: true,
      teams: {
        select: {
          id: true, teamName: true, ownerName: true, avatarUrl: true,
          wins: true, losses: true, ties: true, pointsFor: true,
          currentRank: true, isOrphan: true, claimedByUserId: true, externalId: true, platformUserId: true,
        },
        orderBy: { pointsFor: 'desc' },
      },
    },
  })

  if (!league) {
    return emptyResult(mode, 0, 'League not found')
  }

  const currentSeason = league.season ?? new Date().getFullYear()
  const nextSeason = currentSeason + 1
  const settings = (league.settings as Record<string, unknown>) ?? {}
  // Worst record first, except in a season-total best ball league, whose head-to-head record decides
  // nothing: there it is fewest points first (finding 8 of the best ball season-end audit).
  const seasonTotal = isSeasonTotalBestBallLeague(league)
  const byRecord = mode === 'worst_to_first' && !seasonTotal

  /*
   * 🛑 EVERY TEAM, INCLUDING ONE NOBODY HAS CLAIMED. This used to drop orphan teams, but an unclaimed
   * team still holds a slot in the rookie draft and its picks are still made. With one orphan in the
   * league the engine's order (which seats every team) never matched the shortened list, so the order
   * fell back to the old sort over the claimed teams alone: the Draft tab previewed a league of 4 as
   * one team labelled "Champion" (seen re-walking a dynasty league, 2026-11-19), and
   * `resolveRookieDraftSlotOrderForLeague` got an order that could not seat every roster and applied
   * nothing. Dynasty leagues are where orphan teams are most common.
   */
  const activeTeams = league.teams
  if (activeTeams.length === 0) {
    return emptyResult(mode, nextSeason, 'No active teams')
  }

  // The engine's order, whenever there is a season to read — the one rule both orders follow.
  const fromEngine = await engineRookieDraftOrder(leagueId, mode, byRecord, activeTeams).catch(() => null)
  if (fromEngine) return fromEngine

  // Determine playoff team count from settings. A season-total league with no playoffs has no field.
  const playoffTeamCount =
    seasonTotal && bestBallSettingsHaveNoPlayoffs(settings.best_ball_settings) ? 0 : resolvePlayoffTeamCount(settings, activeTeams.length)

  // Sort all teams by wins desc, then points for desc to determine playoff teams (points alone in a
  // season-total league, whose standings are points).
  const sorted = [...activeTeams].sort((a, b) => {
    if (!seasonTotal && b.wins !== a.wins) return b.wins - a.wins
    return (b.pointsFor ?? 0) - (a.pointsFor ?? 0)
  })

  const playoffTeamIds = new Set(sorted.slice(0, playoffTeamCount).map(t => t.id))

  // Separate into non-playoff and playoff groups
  const nonPlayoff = activeTeams.filter(t => !playoffTeamIds.has(t.id))
  const playoff = activeTeams.filter(t => playoffTeamIds.has(t.id))

  // ─── Sort non-playoff teams ───
  if (byRecord) {
    // Worst record first: fewest wins, then fewest PF as tiebreaker
    nonPlayoff.sort((a, b) => {
      if (a.wins !== b.wins) return a.wins - b.wins
      return (a.pointsFor ?? 0) - (b.pointsFor ?? 0)
    })
  } else {
    // Reverse Max PF: lowest points for first (end of regular season)
    nonPlayoff.sort((a, b) => (a.pointsFor ?? 0) - (b.pointsFor ?? 0))
  }

  // ─── Sort playoff teams by seeding (worst seed first, champion last) ───
  // Use currentRank if available, otherwise wins desc
  playoff.sort((a, b) => {
    const rankA = a.currentRank ?? 999
    const rankB = b.currentRank ?? 999
    // Higher rank number = worse seed = picks earlier
    // Reverse: worst playoff seed picks first, champion (rank 1) picks last
    return rankB - rankA
  })

  // ─── Build ordered slots ───
  const slots: RookieDraftSlot[] = []
  let slotNum = 1

  // Non-playoff teams first
  for (const team of nonPlayoff) {
    slots.push({
      slot: slotNum++,
      teamId: team.id,
      teamName: team.teamName,
      ownerName: team.ownerName,
      avatarUrl: team.avatarUrl,
      orderValue: byRecord ? team.wins : (team.pointsFor ?? 0),
      orderLabel: byRecord
        ? `${team.wins}-${team.losses}${team.ties ? `-${team.ties}` : ''}`
        : `${(team.pointsFor ?? 0).toFixed(1)} PF`,
      isPlayoffTeam: false,
      playoffFinish: null,
    })
  }

  // Playoff teams (champion last, runner-up 2nd to last)
  for (let i = 0; i < playoff.length; i++) {
    const team = playoff[i]
    const playoffFinish = `Projected seed ${team.currentRank ?? (playoffTeamCount - i)}`

    slots.push({
      slot: slotNum++,
      teamId: team.id,
      teamName: team.teamName,
      ownerName: team.ownerName,
      avatarUrl: team.avatarUrl,
      orderValue: byRecord ? team.wins : (team.pointsFor ?? 0),
      orderLabel: playoffFinish,
      isPlayoffTeam: true,
      playoffFinish,
    })
  }

  return {
    mode,
    season: nextSeason,
    basedOnSeason: currentSeason,
    slots,
    playoffTeamCount: playoff.length,
    nonPlayoffTeamCount: nonPlayoff.length,
    warning: null,
  }
}

/**
 * Save the rookie draft order mode to league settings.
 */
export async function saveRookieDraftOrderConfig(
  leagueId: string,
  config: {
    mode: SavedRookieDraftOrderMode
    enabled: boolean
    userId: string
    wheel?: DraftWheel | null
    lottery?: { format: RookieLotteryFormat; ranking: RookieLotteryRanking } | null
  }
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId} FOR UPDATE`
    const league = await tx.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
    const settings = (league?.settings as Record<string, unknown>) ?? {}
    const previous = (settings.rookie_draft_order ?? {}) as Record<string, unknown>

    await tx.league.update({
      where: { id: leagueId },
      data: {
        settings: {
          ...settings,
          rookie_draft_order: {
            ...previous,
            ...(config.wheel && !previous.wheel ? { wheel: config.wheel } : {}),
            ...(config.lottery ? { lotteryFormat: config.lottery.format, lotteryRanking: config.lottery.ranking } : {}),
            mode: config.mode,
            enabled: config.enabled,
            lastUpdatedAt: new Date().toISOString(),
            lastUpdatedBy: config.userId,
          },
        },
      },
    })
  })
}

/**
 * Get saved rookie draft order config from league settings.
 */
export async function getRookieDraftOrderConfig(
  leagueId: string
): Promise<{ mode: SavedRookieDraftOrderMode; enabled: boolean } | null> {
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { settings: true },
  })
  const settings = (league?.settings as Record<string, unknown>) ?? {}
  const config = settings.rookie_draft_order as { mode?: string; enabled?: boolean } | undefined
  if (!config || typeof config.enabled !== 'boolean') return null
  return {
    mode: config.mode === 'worst_to_first' || isSpecialRookieOrderMode(config.mode) ? config.mode : 'reverse_max_pf',
    enabled: Boolean(config.enabled),
  }
}

// ─── Helpers ───

function resolvePlayoffTeamCount(settings: Record<string, unknown>, teamCount: number): number {
  const explicit = settings.playoff_teams ?? settings.playoffTeamCount ?? settings.playoff_team_count
  if (typeof explicit === 'number' && explicit >= 0) return Math.min(explicit, teamCount)
  // Default: top half, max 6
  return Math.min(6, Math.ceil(teamCount / 2))
}

function emptyResult(mode: RookieDraftOrderMode, season: number, warning: string): RookieDraftOrderResult {
  return { mode, season, basedOnSeason: season - 1, slots: [], playoffTeamCount: 0, nonPlayoffTeamCount: 0, warning }
}

type OrderTeamRow = {
  id: string
  teamName: string
  ownerName: string
  avatarUrl: string | null
  wins: number
  losses: number
  ties: number
  pointsFor: number | null
  claimedByUserId: string | null
  externalId: string
  platformUserId: string | null
}

/** The legacy modes as engine settings: they differ only in how the non-playoff teams are ordered. */
const LEGACY_MODE_ENGINE_CONFIG: Record<RookieDraftOrderMode, RookieOrderConfig> = {
  worst_to_first: { nonPlayoff: 'reverse_record', playoff: 'reverse_seed', withinRound: 'worse_seed' },
  reverse_max_pf: { nonPlayoff: 'reverse_max_pf', playoff: 'reverse_seed', withinRound: 'worse_seed' },
}
/** `worst_to_first` in a season-total best ball league: fewest points first. */
const SEASON_TOTAL_ENGINE_CONFIG: RookieOrderConfig = { nonPlayoff: 'reverse_points_for', playoff: 'reverse_seed', withinRound: 'worse_seed' }

/**
 * The engine's order as this file's slots, or null when there is no season to read or any engine team
 * cannot be matched to one of the league's teams (a partial order is never returned).
 */
async function engineRookieDraftOrder(
  leagueId: string,
  mode: RookieDraftOrderMode,
  byRecord: boolean,
  teams: readonly OrderTeamRow[],
): Promise<RookieDraftOrderResult | null> {
  const { loadRookieOrderInput } = await import('@/lib/rookie-order/loadRookieOrderInput')
  const loaded = await loadRookieOrderInput(leagueId)
  if (!loaded || !loaded.input.regularSeasonComplete) return null
  const config = mode === 'worst_to_first' && !byRecord ? SEASON_TOTAL_ENGINE_CONFIG : LEGACY_MODE_ENGINE_CONFIG[mode]
  const result = computeRookieOrder({ ...loaded.input, config })
  if (result.slots.length !== teams.length) return null

  // Engine team → live-draft roster → this league's team.
  const rosters = await prisma.roster.findMany({ where: { leagueId }, select: { id: true, platformUserId: true } })
  const resolveRosterId = buildRosterIdResolver(rosters, teams)
  const teamByRoster = new Map<string, OrderTeamRow>()
  for (const t of teams) {
    const rosterId = resolveRosterId(t.id)
    if (rosterId) teamByRoster.set(rosterId, t)
  }
  const slots: RookieDraftSlot[] = []
  for (const s of result.slots) {
    const rosterId = loaded.rosterIdForTeam.get(s.teamId)
    const team = rosterId ? teamByRoster.get(rosterId) : undefined
    if (!team) return null
    const stat = loaded.input.teams.find(t => t.teamId === s.teamId)
    const max = config.nonPlayoff === 'reverse_max_pf' && result.maxPfSource === 'max_pf' ? stat?.maxPf : null
    const playoff = s.group === 'playoff'
    slots.push({
      slot: s.slot,
      teamId: team.id,
      teamName: team.teamName,
      ownerName: team.ownerName,
      avatarUrl: team.avatarUrl,
      orderValue: byRecord ? team.wins : (max ?? team.pointsFor ?? 0),
      orderLabel: playoff
        ? s.finish ?? 'Playoffs'
        : byRecord
          ? `${team.wins}-${team.losses}${team.ties ? `-${team.ties}` : ''}`
          : `${(max ?? team.pointsFor ?? 0).toFixed(1)} ${max != null ? 'Max PF' : 'PF'}`,
      isPlayoffTeam: playoff,
      playoffFinish: playoff ? s.finish : null,
    })
  }
  if (new Set(slots.map((s) => s.teamId)).size !== slots.length) return null
  const playoffCount = slots.filter((s) => s.isPlayoffTeam).length
  return {
    mode,
    season: loaded.season + 1,
    basedOnSeason: loaded.season,
    slots,
    playoffTeamCount: playoffCount,
    nonPlayoffTeamCount: slots.length - playoffCount,
    warning: result.warnings.length ? result.warnings.join(' ') : null,
  }
}
