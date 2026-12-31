import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/dashboard/platform-label'
import { getFinaleDeadline } from './BigBrotherFinaleService'
import { readBigBrotherSeasonPlan, type BigBrotherSeasonPlan } from './seasonPlan'

/**
 * Where the game stands, for a screen to say. Read only: the game itself is started by the house clock and the score
 * job (./startBigBrotherSeason.ts), never by somebody opening a page.
 *   - `waiting_for_draft`: no players on teams yet, so there is no round to show.
 *   - `starting_soon`: drafted; the next pass of the clock opens round 1.
 *   - `playing`: a season plan is saved.
 *   - `by_hand`: a house the commissioner moves (an imported league, or one from before the season plan).
 */
export type BigBrotherHouseStage = 'waiting_for_draft' | 'starting_soon' | 'playing' | 'by_hand'

export interface BigBrotherHouseState {
  stage: BigBrotherHouseStage
  plan: BigBrotherSeasonPlan | null
  /** When the jury's vote closes; null until the finale opens. */
  finaleClosesAt: Date | null
  /** The published winner. */
  winnerRosterId: string | null
}

export async function readBigBrotherHouseState(leagueId: string, configId: string): Promise<BigBrotherHouseState> {
  const [league, season, session, finaleClosesAt, winner] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId }, select: { platform: true, settings: true } }),
    prisma.redraftSeason.findFirst({ where: { leagueId }, orderBy: [{ season: 'desc' }, { createdAt: 'desc' }], select: { id: true, season: true, status: true } }),
    prisma.draftSession.findFirst({ where: { leagueId }, select: { id: true } }),
    getFinaleDeadline(leagueId, configId),
    prisma.bigBrotherAuditLog.findFirst({ where: { leagueId, configId, eventType: 'finale_vote' }, orderBy: { createdAt: 'desc' }, select: { metadata: true } }),
  ])
  const winnerId = (winner?.metadata as { winnerRosterId?: unknown } | null)?.winnerRosterId
  const base = { finaleClosesAt, winnerRosterId: typeof winnerId === 'string' ? winnerId : null }
  const plan = readBigBrotherSeasonPlan(league?.settings)
  if (plan && (!season || season.season === plan.season)) return { ...base, stage: 'playing', plan }
  if (!league || !isNativePlatform(league.platform) || (!season && !session)) return { ...base, stage: 'by_hand', plan: null }
  const drafted = season != null && season.status !== 'setup' &&
    (await prisma.redraftRosterPlayer.findFirst({ where: { roster: { seasonId: season.id } }, select: { id: true } })) != null
  if (!drafted) return { ...base, stage: 'waiting_for_draft', plan: null }
  // Drafted, with rounds already played and no plan: a house that was being run by hand carries on that way.
  const played = await prisma.bigBrotherCycle.findFirst({ where: { leagueId, configId, evictedRosterId: { not: null } }, select: { id: true } })
  return { ...base, stage: played && !plan ? 'by_hand' : 'starting_soon', plan: null }
}
