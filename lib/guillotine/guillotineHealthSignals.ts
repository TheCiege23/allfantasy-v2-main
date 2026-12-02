import 'server-only'

/**
 * What the league-health meter must say about a Guilly league that a generic league never has (guillotine audit,
 * 2026-12-02). The meter's score, alerts and manager list knew nothing of the chop itself, so a commissioner whose
 * week-6 chop had been stuck for two days, or whose chopped team's FAAB never reached the survivors, saw a healthy
 * league. Three facts, each read from the record the chop itself writes:
 *
 *   stuck chop       a `chop_stuck` event (./stuckChopEscalation.ts) for a week no chop has settled since — the
 *                    record survives its escalation, so a settled week is told apart by the season's period.
 *   unpaid FAAB      `faab_split_pending` events (./faabOnChopApply.ts): a payout that failed and waits for retry.
 *   chopped holding  an eliminated team that still has players on it. The chop releases them in the same run.
 *
 * Never throws: the meter must render with or without these.
 */
import { prisma } from '@/lib/prisma'
import { CHOP_STUCK_EVENT } from './stuckChopEscalation'
import { FAAB_SPLIT_PENDING_EVENT } from './faabOnChopApply'

export type GuillotineHealthSignals = {
  /** The oldest finished week whose chop has not run, or null. */
  stuckChopWeek: number | null
  /** Chopped teams' FAAB payouts that failed and are waiting to be retried. */
  pendingFaabPayouts: number
  /** Chopped teams that still hold players. */
  choppedTeamsHoldingPlayers: number
}

export type GuillotineHealthAlert = { id: string; text: string; detail: string; href?: string }

/** Pure. The meter's lines for these facts, most urgent first; none when all is well. */
export function guillotineHealthAlerts(leagueId: string, s: GuillotineHealthSignals): GuillotineHealthAlert[] {
  const out: GuillotineHealthAlert[] = []
  if (s.stuckChopWeek != null) {
    out.push({
      id: 'guillotine-chop-stuck',
      text: `Week ${s.stuckChopWeek}'s chop has not run`,
      detail: 'The week is over and nobody has been chopped. Review the chop from the league’s Guilly tools.',
      href: `/league/${leagueId}/guillotine-tiebreak`,
    })
  }
  if (s.pendingFaabPayouts > 0) {
    out.push({
      id: 'guillotine-faab-pending',
      text: s.pendingFaabPayouts === 1 ? 'A chopped team’s FAAB has not been handed out' : `${s.pendingFaabPayouts} chopped teams’ FAAB payouts have not been handed out`,
      detail: 'The payout failed and is retried with each score update. Survivors’ budgets are short until it lands.',
    })
  }
  if (s.choppedTeamsHoldingPlayers > 0) {
    out.push({
      id: 'guillotine-chopped-holding',
      text: s.choppedTeamsHoldingPlayers === 1 ? 'A chopped team still holds players' : `${s.choppedTeamsHoldingPlayers} chopped teams still hold players`,
      detail: 'Those players should be on waivers for the survivors to claim.',
    })
  }
  return out
}

/** The three facts for one Guilly league. Null when they cannot be read. */
export async function loadGuillotineHealthSignals(leagueId: string): Promise<GuillotineHealthSignals | null> {
  try {
    const [events, gSeason, holding] = await Promise.all([
      prisma.guillotineEventLog.findMany({
        where: { leagueId, eventType: { in: [CHOP_STUCK_EVENT, FAAB_SPLIT_PENDING_EVENT] } },
        select: { eventType: true, metadata: true },
      }),
      prisma.guillotineSeason.findFirst({ where: { leagueId }, orderBy: { createdAt: 'desc' }, select: { currentScoringPeriod: true } }),
      prisma.redraftRoster.count({
        where: { leagueId, isEliminated: true, players: { some: { droppedAt: null } } },
      }),
    ])
    const settled = gSeason?.currentScoringPeriod ?? 0
    const stuckWeeks = events
      .filter((e) => e.eventType === CHOP_STUCK_EVENT)
      .map((e) => Number((e.metadata as { week?: unknown } | null)?.week))
      .filter((w) => Number.isInteger(w) && w > settled)
    return {
      stuckChopWeek: stuckWeeks.length ? Math.min(...stuckWeeks) : null,
      pendingFaabPayouts: events.filter((e) => e.eventType === FAAB_SPLIT_PENDING_EVENT).length,
      choppedTeamsHoldingPlayers: holding,
    }
  } catch {
    return null
  }
}
