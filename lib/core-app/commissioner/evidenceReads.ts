import 'server-only'

import { prisma } from '@/lib/prisma'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { EntitlementResolver } from '@/lib/subscription/EntitlementResolver'
import { readActivityCalendar } from './activityCalendarReads'
import { readReviewSignals } from './signalReads'
import { NO_REVIEW_SIGNALS, reviewSignalCards } from './signals'
import { readParityDecision } from './parityWorkflow'
import { commissionerHubHref } from './hubLinks'
import type { TaskCard } from './tasks'

/** Shared live review cards. Flag status stays in the integrity ledger. */
export async function readCommissionerEvidence(leagueId: string, userId: string, now = new Date(), language = 'en') {
  if (!(await canCommissionerAct(leagueId, userId, 'view'))) return null
  const league = await prisma.league.findUnique({
    where: { id: leagueId },
    select: { id: true, platform: true, status: true, lifecycleState: true, settings: true },
  })
  if (!league) return null
  const paid = await new EntitlementResolver().resolveForUser(userId, 'commissioner_automation').then(({ hasAccess }) => hasAccess).catch(() => false)
  const [{ byLeague, partial }, activity] = await Promise.all([
    readReviewSignals([{ ...league, native: isNativePlatform(league.platform) }], now, userId),
    paid ? readActivityCalendar(leagueId, now).catch(() => null) : null,
  ])
  const cards = reviewSignalCards(leagueId, byLeague.get(leagueId) ?? NO_REVIEW_SIGNALS, language)
    .filter((card) => card.severity !== 'info')
  const inactive: TaskCard[] = (activity?.rows ?? []).filter((row) => row.outstanding).map((row) => ({
    id: 'activity:' + row.id,
    severity: 'warn',
    source: 'health',
    title: language === 'es' ? row.name + ' necesita seguimiento' : row.name + ' needs an inactivity follow-up',
    detail: language === 'es'
      ? 'Última acción ' + row.last + ' · ' + row.daysSinceLast + ' días sin actividad · límite de ' + activity!.inactivityDays + ' días'
      : 'Last action ' + row.last + ' · ' + row.daysSinceLast + ' days quiet · ' + activity!.inactivityDays + '-day threshold',
    due: null,
    action: { label: language === 'es' ? 'Ver calendario de actividad' : 'Open activity calendar',
      href: commissionerHubHref(leagueId, 'ch-activity-calendar'), external: false },
  }))
  const parity = paid && isNativePlatform(league.platform) ? readParityDecision(league.settings) : null
  if (parity?.state === 'poll' && parity.poll) cards.push({
    id: 'league-rule:' + parity.id,
    severity: 'warn', source: 'deadline',
    title: Date.parse(parity.poll.closesAt) <= now.getTime() ? 'League rule vote is ready to settle' : 'League rule vote is open',
    detail: 'Voting closes ' + parity.poll.closesAt.slice(0, 10) + ' UTC. Target season: ' + parity.targetSeason + '.',
    due: parity.poll.closesAt,
    action: { label: 'Review rule vote', href: commissionerHubHref(leagueId, 'ch-parity'), external: false },
  })
  return { cards: [...cards, ...inactive], partial: partial || (paid && activity === null), hasMeasuredActivity: activity?.rows.some((row) => row.state === 'recorded' || row.state === 'inactive') ?? false }
}
