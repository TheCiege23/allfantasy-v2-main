/**
 * From the NBA draft to a manager's pro roster, with nobody doing it by hand. Runs on every import-players tick, all
 * year: the NBA draft is in late June, and the college roster pass this used to ride on sleeps from May to September.
 *
 *   1. mark the college prospects the NBA drafted (lib/devy/ncaabDraftGraduation.ts);
 *   2. in each NBA devy league holding one, move the rights to "drafted, rights held";
 *   3. match him to his NBA player by ESPN id (lib/devy/nbaProLink.ts) and make him ready to promote;
 *   4. promote him, where the league chose automatic promotion;
 *   5. tell his manager, once: he can be promoted, he needs a roster spot, or he has joined (lifecycle/promotionNotices.ts).
 *
 * Step 4 follows the commissioner's setting. "Manager must choose" (the default) stops at 3: his manager sees Promote.
 * "Right after the pro draft" promotes at once. "At the league new year" waits until the league's own season has
 * reached his draft year.
 *
 * It calls no provider: every fact comes from stored rows. A league that fails is reported and the rest go on.
 */
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { isDevyLeague } from './DevyLeagueConfig'
import { linkDraftedRightsToPros, runAutoPromotionByTiming, syncDraftedStatus } from './lifecycle/DevyLifecycleAutomation'
import { sendPromotionNotices } from './lifecycle/promotionNotices'
import { NCAAB_PROSPECT_ID_PREFIX, type NbaLinkRefusal } from './nbaProLink'
import { markNcaabDraftedProspects, type NcaabDraftGraduationResult } from './ncaabDraftGraduation'
import { DEVY_LIFECYCLE_STATE } from './types'

const OPEN_STATES: string[] = [
  DEVY_LIFECYCLE_STATE.NCAA_DEVY_ACTIVE,
  DEVY_LIFECYCLE_STATE.NCAA_DEVY_TAXI,
  DEVY_LIFECYCLE_STATE.DECLARED,
  DEVY_LIFECYCLE_STATE.DRAFTED_RIGHTS_HELD,
  DEVY_LIFECYCLE_STATE.PROMOTION_ELIGIBLE,
]

export type NbaGraduationSweepResult = {
  marked: NcaabDraftGraduationResult
  /** Leagues where a team holds a prospect the NBA drafted. */
  leagues: number
  drafted: number
  linked: number
  promoted: number
  /** Drafted prospects still waiting on an NBA match, by reason. Expected for a while after the draft. */
  waiting: Partial<Record<NbaLinkRefusal, number>>
  /** Players the league's own rules held back: a full roster, the yearly limit. The manager can still act. */
  blocked: number
  /** Players whose managers were told this run. */
  notified: number
  errors: string[]
  complete: boolean
}

export async function sweepNbaGraduations(input: { now: Date; deadlineAt: number }): Promise<NbaGraduationSweepResult> {
  const marked = await markNcaabDraftedProspects(prisma, input)
  const result: NbaGraduationSweepResult = {
    marked, leagues: 0, drafted: 0, linked: 0, promoted: 0, waiting: {}, blocked: 0, notified: 0, errors: [], complete: marked.complete,
  }

  const rights = await prisma.devyRights.findMany({
    where: { state: { in: OPEN_STATES }, devyPlayerId: { startsWith: NCAAB_PROSPECT_ID_PREFIX } },
    select: { leagueId: true, devyPlayerId: true },
  })
  if (!rights.length) return result
  const players = await prisma.devyPlayer.findMany({
    where: {
      id: { in: [...new Set(rights.map((r) => r.devyPlayerId))] },
      sport: 'NCAAB', draftStatus: 'drafted', devyEligible: false, draftYear: { not: null },
    },
    select: { id: true, draftYear: true },
  })
  const yearOf = new Map(players.map((p) => [p.id, p.draftYear!]))
  const yearsByLeague = new Map<string, Set<number>>()
  for (const r of rights) {
    const year = yearOf.get(r.devyPlayerId)
    if (year == null) continue
    yearsByLeague.set(r.leagueId, (yearsByLeague.get(r.leagueId) ?? new Set()).add(year))
  }
  if (!yearsByLeague.size) return result

  const leagues = await prisma.league.findMany({
    where: { id: { in: [...yearsByLeague.keys()] }, sport: 'NBA' },
    select: { id: true, platform: true, season: true },
    orderBy: { id: 'asc' },
  })
  for (const league of leagues) {
    if (!isNativePlatform(league.platform)) continue
    if (Date.now() >= input.deadlineAt) { result.complete = false; break }
    try {
      if (!(await isDevyLeague(league.id))) continue
      result.leagues++
      // Each prospect's own draft year, not today's: a league whose tick was missed still catches up.
      for (const year of [...yearsByLeague.get(league.id)!].sort()) {
        const synced = await syncDraftedStatus(league.id, 'NBA', year)
        result.drafted += synced.count
        result.errors.push(...synced.errors)
      }
      const linked = await linkDraftedRightsToPros(league.id)
      result.linked += linked.count
      result.errors.push(...linked.errors)
      for (const [reason, n] of Object.entries(linked.waiting) as Array<[NbaLinkRefusal, number]>) {
        result.waiting[reason] = (result.waiting[reason] ?? 0) + n
      }
      const auto = await runAutoPromotionByTiming(league.id, input.now.getFullYear(), { rolloverSeason: league.season })
      result.promoted += auto.promoted
      result.blocked += auto.blocked
      result.errors.push(...auto.errors)
      const notices = await sendPromotionNotices({ leagueId: league.id, now: input.now, justPromoted: auto.promotedRightsIds })
      result.notified += notices.sent
      result.errors.push(...notices.errors)
    } catch (error) {
      result.errors.push(`League ${league.id}: ${error instanceof Error ? error.message.slice(0, 160) : 'failed'}`)
    }
  }
  return result
}
