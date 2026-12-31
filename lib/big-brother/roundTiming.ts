import { prisma } from '@/lib/prisma'
import { isDoubleEvictionRound, readBigBrotherSeasonPlan, type BigBrotherSeasonPlan } from './seasonPlan'
import type { BigBrotherRoundTiming } from './schedule'
import type { BigBrotherWeekPhase } from './types'

export async function loadBigBrotherSeasonPlan(leagueId: string): Promise<BigBrotherSeasonPlan | null> {
  const league = await prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } })
  return readBigBrotherSeasonPlan(league?.settings)
}

/**
 * When each step of these rounds opened, read from the phase log the state machine writes. Null for a league with no
 * season plan: its deadlines stay counted from the round's creation, as they always were. A step that was reopened
 * counts from its latest opening.
 */
export async function loadBigBrotherRoundTiming(
  leagueId: string,
  cycles: ReadonlyArray<{ id: string; week: number }>,
  knownPlan?: BigBrotherSeasonPlan | null,
): Promise<Map<string, BigBrotherRoundTiming> | null> {
  if (cycles.length === 0) return null
  const plan = knownPlan === undefined ? await loadBigBrotherSeasonPlan(leagueId) : knownPlan
  if (!plan) return null
  const byId = new Map<string, BigBrotherRoundTiming>(
    cycles.map((c) => [c.id, { opened: {}, doubleEviction: isDoubleEvictionRound(plan, c.week) }]),
  )
  const rows = await prisma.bigBrotherAuditLog.findMany({
    where: { leagueId, eventType: 'phase_transition', createdAt: { gte: new Date(plan.startedAt) } },
    orderBy: { createdAt: 'asc' },
    select: { metadata: true, createdAt: true },
  })
  for (const row of rows) {
    const m = row.metadata as { cycleId?: unknown; toPhase?: unknown } | null
    if (!m || typeof m.cycleId !== 'string' || typeof m.toPhase !== 'string') continue
    const timing = byId.get(m.cycleId)
    if (timing) timing.opened[m.toPhase as BigBrotherWeekPhase] = row.createdAt
  }
  return byId
}

export async function loadBigBrotherRoundTimingFor(
  leagueId: string,
  cycle: { id: string; week: number },
  knownPlan?: BigBrotherSeasonPlan | null,
): Promise<BigBrotherRoundTiming | null> {
  return (await loadBigBrotherRoundTiming(leagueId, [cycle], knownPlan))?.get(cycle.id) ?? null
}
