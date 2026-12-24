import { prisma } from '@/lib/prisma'
import { notApplicableTrigger } from '@/lib/specialty-automation/conceptHandlerUtils'
import type { HandlerContext, HandlerResult } from '@/lib/specialty-automation/types'

const ALLOWED = new Set([
  'onManualRun',
  'onScheduledPass',
  'onWeekFinalized',
  'onStandingsUpdated',
  'onPhaseTransition',
])

/**
 * King of the Hill. The crown is decided by `lib/king-of-the-hill/service.ts`, which the weekly score sync
 * runs for every sport once a week is final: who is King, the bonus on next week's score, a dethroned King's
 * players to waivers, the league chat post, the playoffs and the champion.
 *
 * This handler only asks that service to catch up, so a commissioner's manual automation run does the same
 * thing the cron does. It writes no phase state of its own: the service owns `SpecialtyPhaseState` for the
 * league (the crown record lives in its metadata), and a second writer would overwrite that record.
 */
export async function runKingOfTheHillHandler(ctx: HandlerContext): Promise<HandlerResult> {
  if (!ALLOWED.has(ctx.trigger)) {
    return notApplicableTrigger(ctx, 'King of the Hill')
  }

  const season = await prisma.redraftSeason.findUnique({
    where: { leagueId_season: { leagueId: ctx.leagueId, season: ctx.season } },
    select: { id: true },
  })
  if (!season) {
    return { skipped: true, skipReason: 'no_season', actions: [], events: [], summary: 'No season to run the crown for yet.' }
  }

  const { runKingOfTheHillForSeason } = await import('@/lib/king-of-the-hill/service')
  const run = await runKingOfTheHillForSeason(season.id)
  if (run.outcome !== 'ok') {
    return { skipped: true, skipReason: `crown_${run.outcome}`, actions: [], events: [], summary: `Crown not run: ${run.outcome.replace(/_/g, ' ')}.` }
  }
  return {
    summary: run.decided > 0
      ? `Crown decided for ${run.decided} week${run.decided === 1 ? '' : 's'}.`
      : run.pending > 0 ? 'Crown up to date. Some follow-ups are still being retried.' : 'Crown up to date.',
    actions: [],
    events: [],
  }
}
