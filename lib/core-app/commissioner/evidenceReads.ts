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
import { commissionerToolsMessages } from '@/lib/core-app/messages/commissionerTools'
import { messagesFor } from '@/lib/i18n/messages'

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
  const messages = messagesFor(commissionerToolsMessages, language)
  const cards = reviewSignalCards(leagueId, byLeague.get(leagueId) ?? NO_REVIEW_SIGNALS, language)
    .filter((card) => card.severity !== 'info')
  const inactive: TaskCard[] = (activity?.rows ?? []).filter((row) => row.outstanding).map((row) => ({
    id: 'activity:' + row.id,
    severity: 'warn',
    source: 'health',
    title: messages.inactivityReviewTitle(row.name),
    detail: messages.inactivityReviewDetail(row.last, row.daysSinceLast, activity?.inactivityDays ?? 0),
    due: null,
    action: { label: messages.inactivityReviewAction,
      href: commissionerHubHref(leagueId, 'ch-activity-calendar'), external: false },
  }))
  const parity = paid && isNativePlatform(league.platform) ? readParityDecision(league.settings) : null
  if (parity?.state === 'poll' && parity.poll) cards.push({
    id: 'league-rule:' + parity.id,
    severity: 'warn', source: 'deadline',
    title: Date.parse(parity.poll.closesAt) <= now.getTime() ? messages.parityVoteReady : messages.parityVoteOpen,
    detail: messages.parityVoteCloses(parity.poll.closesAt.slice(0, 10), parity.targetSeason),
    due: parity.poll.closesAt,
    action: { label: messages.parityVoteAction, href: commissionerHubHref(leagueId, 'ch-parity'), external: false },
  })
  return { cards: [...cards, ...inactive], partial: partial || (paid && activity === null), hasMeasuredActivity: activity?.rows.some((row) => row.state === 'recorded' || row.state === 'inactive') ?? false }
}
