import { prisma } from '@/lib/prisma'
import { hasClassException } from '@/lib/class-rating/exceptions'
import { getLevelFromXp, RANK_LEVELS } from '@/lib/rank/levels'
import { isFantasyLeagueDiscoverable } from '@/lib/public-discovery/DiscoveryQueryLayer'

export const CAREER_JOIN_DISTANCE = 3

export type CareerJoinDecision = {
  userLevel: number
  leagueLevel: number
  band: [number, number]
  canJoin: boolean
}

type LeagueRank = { userId: string; settings: unknown }
type RankReader = Pick<typeof prisma, 'userProfile' | 'league'>

function settingsOf(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

export function savedLeagueCareerLevel(settings: unknown): number | null {
  const root = settingsOf(settings)
  const value = settingsOf(root.league_finder_rank_window).creatorRankLevel ?? root.creatorRankLevel
  const level = typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN
  return RANK_LEVELS.some((row) => row.level === level) ? level : null
}

export function decideCareerJoin(userLevel: number, leagueLevel: number, approved = false): CareerJoinDecision {
  const max = RANK_LEVELS[RANK_LEVELS.length - 1].level
  return {
    userLevel,
    leagueLevel,
    band: [Math.max(1, leagueLevel - CAREER_JOIN_DISTANCE), Math.min(max, leagueLevel + CAREER_JOIN_DISTANCE)],
    canJoin: approved || Math.abs(userLevel - leagueLevel) <= CAREER_JOIN_DISTANCE,
  }
}

export function careerXpLevel(profile?: { xpTotal?: bigint | number | null; xpLevel?: number | null } | null): number {
  if (profile?.xpTotal != null) return getLevelFromXp(Number(profile.xpTotal)).level
  return RANK_LEVELS.find((row) => row.level === profile?.xpLevel)?.level ?? 1
}

export async function loadCareerXpLevels(userIds: string[], db: RankReader = prisma): Promise<Map<string, number>> {
  const ids = [...new Set(userIds.filter(Boolean))]
  if (!ids.length) return new Map()
  const profiles = await db.userProfile.findMany({
    where: { userId: { in: ids } },
    select: { userId: true, xpLevel: true, xpTotal: true },
  })
  return new Map(profiles.map((p) => [p.userId, careerXpLevel(p)]))
}

export function leagueCareerLevel(league: LeagueRank, levels: ReadonlyMap<string, number>): number {
  return savedLeagueCareerLevel(league.settings) ?? levels.get(league.userId) ?? 1
}

/** Compare the two levels without applying discovery exceptions. Invite alerts use the actual gap. */
export async function compareLeagueCareerLevels(
  userId: string,
  league: LeagueRank,
  db: RankReader = prisma,
): Promise<CareerJoinDecision> {
  const levels = await loadCareerXpLevels(savedLeagueCareerLevel(league.settings) == null ? [userId, league.userId] : [userId], db)
  return decideCareerJoin(levels.get(userId) ?? 1, leagueCareerLevel(league, levels))
}

/**
 * Whether a link into this league reached the joiner because the commissioner shared it (owner, 2026-12-02).
 *
 * Discovery uses this rule for its separate Career Level approval requests. Valid invite links
 * admit managers at any level and use compareLeagueCareerLevels to inform the commissioner.
 */
export function linkSkipsCareerGate(settings: unknown): boolean {
  return !isFantasyLeagueDiscoverable(settingsOf(settings))
}

export async function evaluateCareerJoinGate(
  userId: string,
  leagueId: string,
  league?: LeagueRank,
  db: RankReader = prisma,
): Promise<CareerJoinDecision | null> {
  const target = league ?? await db.league.findUnique({ where: { id: leagueId }, select: { userId: true, settings: true } })
  if (!target) return null
  const comparison = await compareLeagueCareerLevels(userId, target, db)
  return {
    ...comparison,
    canJoin: comparison.canJoin || target.userId === userId || hasClassException(target.settings, userId) || linkSkipsCareerGate(target.settings),
  }
}

export function careerJoinRefusal(gate: CareerJoinDecision, leagueId: string) {
  return {
    ...gate,
    code: 'CAREER_LEVEL_GATE_BLOCKED' as const,
    leagueId,
    canRequest: true as const,
    error: `You are Career Level ${gate.userLevel}. Direct joins for this league are open to levels ${gate.band[0]}–${gate.band[1]}. You can ask the commissioner to approve your request.`,
  }
}
