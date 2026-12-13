import { getUniverseStandings } from './ZombieUniverseStandingsService'
import { getMovementProjections, upsertMovementProjection } from './ZombieMovementEngine'
import { applyLateEntryPlacement, planUniverseMovement } from './universeMovementPlan'
import { loadLateEntryUserIds } from './lateEntryOwners'
import { prisma } from '@/lib/prisma'

export async function refreshMovementProjections(universeId: string, season?: number): Promise<void> {
  const universe = await prisma.zombieUniverse.findUniqueOrThrow({ where: { id: universeId }, include: { levels: true } })
  const se = season ?? (await prisma.zombieLeague.aggregate({ where: { universeId }, _max: { season: true } }))._max.season ?? new Date().getUTCFullYear()
  const standings = await getUniverseStandings(universeId, se)
  const leagueIds = [...new Set(standings.map(r => r.leagueId))]
  const owners = await prisma.roster.findMany({ where: { leagueId: { in: leagueIds } }, select: { id: true, platformUserId: true } })
  const late = await loadLateEntryUserIds(prisma, leagueIds, se, owners.map(o => o.platformUserId))
  const lateRosters = new Set(owners.filter(o => late.has(o.platformUserId)).map(o => o.id))
  // Week 9+ owners are projected into Gamma; if the plan cannot be balanced, show the plain record-based outlook.
  let plan = planUniverseMovement(standings, universe.levels, universe)
  try { plan = applyLateEntryPlacement(plan, universe.levels, lateRosters) } catch { /* renewal reports it */ }
  for (const row of plan) await upsertMovementProjection(universeId, row.rosterId, row.leagueId, {
    currentLevelId: row.currentLevelId, projectedLevelId: row.projectedLevelId, reason: row.reason, season: se,
  })
}
export async function getMovementOutlook(universeId: string, season?: number) {
  return getMovementProjections(universeId, season)
}
