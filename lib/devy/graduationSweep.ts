/**
 * From the pro draft to a manager's pro roster, with nobody doing it by hand: every native Devy and Campus to Canton
 * league holding a prospect the pros have taken.
 *
 *   1. move the rights to "drafted, rights held";
 *   2. match him to his NBA player (./nbaProLink) or NFL player (./nflProLink), and make him ready to promote;
 *   3. promote him, where the league chose automatic promotion;
 *   4. tell his manager, once: he can be promoted, he needs a roster spot, or he has joined (./lifecycle/promotionNotices).
 *
 * Step 3 follows the commissioner's setting. "Manager must choose" (the default) stops at 2: his manager sees Promote.
 * "Right after the pro draft" promotes at once. "At the league new year" waits until the league's own season has
 * reached his draft year.
 *
 * Something else decides who turned pro: ./ncaabDraftGraduation for basketball, lib/devy-classification.ts for football.
 * This calls no provider: every fact comes from stored rows. A league that fails is reported and the rest go on.
 */
import { prisma } from '@/lib/prisma'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { C2C_LIFECYCLE_STATE } from '@/lib/merged-devy-c2c/types'
import {
  GRADUATED_PROSPECT, linkDraftedRightsToPros, runAutoPromotionByTiming, syncDraftedStatus, type ProLinkRefusal,
} from './lifecycle/DevyLifecycleAutomation'
import { sendPromotionNotices } from './lifecycle/promotionNotices'
import { latestNbaDraftYear } from './nbaDraftCalendar'
import type { ProSport } from './proPlayerLookup'
import { getPromotionRules } from './promotion/promotionRules'
import { DEVY_LIFECYCLE_STATE } from './types'

const OPEN_STATES: string[] = [
  C2C_LIFECYCLE_STATE.COLLEGE_ACTIVE,
  DEVY_LIFECYCLE_STATE.NCAA_DEVY_ACTIVE,
  DEVY_LIFECYCLE_STATE.NCAA_DEVY_TAXI,
  DEVY_LIFECYCLE_STATE.DECLARED,
  DEVY_LIFECYCLE_STATE.DRAFTED_RIGHTS_HELD,
  DEVY_LIFECYCLE_STATE.PROMOTION_ELIGIBLE,
]

export type GraduationSweepResult = {
  /** Leagues where a team holds a prospect the pros have taken. */
  leagues: number
  drafted: number
  linked: number
  promoted: number
  /** Drafted prospects still waiting on a pro match, by reason. Expected for a while after the draft. */
  waiting: Partial<Record<ProLinkRefusal, number>>
  /** Players the league's own rules held back: a full roster, the yearly limit. The manager can still act. */
  blocked: number
  /** Players whose managers were told this run. */
  notified: number
  errors: string[]
  complete: boolean
}

export async function graduateHeldRights(sport: ProSport, input: { now: Date; deadlineAt: number }): Promise<GraduationSweepResult> {
  const result: GraduationSweepResult = {
    leagues: 0, drafted: 0, linked: 0, promoted: 0, waiting: {}, blocked: 0, notified: 0, errors: [], complete: true,
  }

  const rights = await prisma.devyRights.findMany({
    where: { state: { in: OPEN_STATES }, league: { sport } },
    select: { leagueId: true, devyPlayerId: true },
  })
  if (!rights.length) return result
  const players = await prisma.devyPlayer.findMany({
    where: { id: { in: [...new Set(rights.map((r) => r.devyPlayerId))] }, ...GRADUATED_PROSPECT[sport] },
    select: { id: true, draftYear: true },
  })
  // No draft year: he went undrafted, or (football) Sleeper listed him before the draft results were read. His rights
  // take the pro season under way. An NBA season runs into the next calendar year, so a February signing is last year's.
  const thisYear = sport === 'NBA' ? latestNbaDraftYear(input.now) : input.now.getFullYear()
  const yearOf = new Map(players.map((p) => [p.id, p.draftYear ?? thisYear]))
  const yearsByLeague = new Map<string, Set<number>>()
  for (const r of rights) {
    const year = yearOf.get(r.devyPlayerId)
    if (year == null) continue
    yearsByLeague.set(r.leagueId, (yearsByLeague.get(r.leagueId) ?? new Set()).add(year))
  }
  if (!yearsByLeague.size) return result

  const leagues = await prisma.league.findMany({
    where: { id: { in: [...yearsByLeague.keys()] } },
    select: { id: true, platform: true, season: true },
    orderBy: { id: 'asc' },
  })
  for (const league of leagues) {
    if (!isNativePlatform(league.platform)) continue
    if (Date.now() >= input.deadlineAt) { result.complete = false; break }
    try {
      if (!(await getPromotionRules(league.id))) continue
      result.leagues++
      // Each prospect's own draft year, not today's: a league whose tick was missed still catches up.
      for (const year of [...yearsByLeague.get(league.id)!].sort()) {
        const synced = await syncDraftedStatus(league.id, sport, year, { undrafted: year === thisYear })
        result.drafted += synced.count
        result.errors.push(...synced.errors)
      }
      const linked = await linkDraftedRightsToPros(league.id, sport)
      result.linked += linked.count
      result.errors.push(...linked.errors)
      for (const [reason, n] of Object.entries(linked.waiting) as Array<[ProLinkRefusal, number]>) {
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
