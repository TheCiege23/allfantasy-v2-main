import 'server-only'

/**
 * What the league-health meter must say about a Guilly league that a generic league never has (guillotine audit,
 * 2026-12-02). The meter's score, alerts and manager list knew nothing of the chop itself, so a commissioner whose
 * week-6 chop had been stuck for two days, or whose chopped team's FAAB never reached the survivors, saw a healthy
 * league. Four facts, each read from the record the chop itself writes:
 *
 *   waiting tie      a tied chop held for the commissioner (./commissionerTiebreak.ts), while their window is open.
 *   stuck chop       a `chop_stuck` event (./stuckChopEscalation.ts) for a week no chop has settled since — the
 *                    record survives its escalation, so a settled week is told apart by the season's period.
 *   unpaid FAAB      `faab_split_pending` events (./faabOnChopApply.ts): a payout that failed and waits for retry.
 *   chopped holding  an eliminated team that still has players on it. The chop releases them in the same run.
 *
 * 🛑 THIS SEASON ONLY (2026-12-16). The stuck records and team rows of every past season stay on file, so last
 * season's week-9 record outranked a new season still in week 2 and the meter said "Week 9's chop has not run".
 *
 * Never throws: the meter must render with or without these.
 */
import { prisma } from '@/lib/prisma'
import { CHOP_STUCK_EVENT } from './stuckChopEscalation'
import { FAAB_SPLIT_PENDING_EVENT } from './faabOnChopApply'
import { waitingChopTiebreak } from './commissionerTiebreak'
import { easternClock } from './chopClaimRoute'

export type GuillotineHealthSignals = {
  /** A tied chop waiting for the commissioner's pick: its week, and when the next rule decides instead (ISO). */
  tiebreak?: { week: number; deadline: string } | null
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
  if (s.tiebreak) {
    out.push({
      id: 'guillotine-tiebreak-waiting',
      text: `Week ${s.tiebreak.week}'s chop is tied. You pick who goes.`,
      detail: `The chop is waiting for you. Pick by ${easternClock(new Date(s.tiebreak.deadline))}, or your league’s next tiebreak rule decides.`,
      href: `/league/${leagueId}/guillotine-tiebreak`,
    })
  }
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

/** The four facts for one Guilly league's current season. Null when they cannot be read. */
export async function loadGuillotineHealthSignals(leagueId: string, now = new Date()): Promise<GuillotineHealthSignals | null> {
  try {
    const season = await prisma.redraftSeason.findFirst({ where: { leagueId }, orderBy: { season: 'desc' }, select: { id: true, season: true } })
    const [league, events, gSeason, holding] = await Promise.all([
      prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } }),
      prisma.guillotineEventLog.findMany({
        where: { leagueId, eventType: { in: [CHOP_STUCK_EVENT, FAAB_SPLIT_PENDING_EVENT] } },
        select: { eventType: true, metadata: true },
      }),
      prisma.guillotineSeason.findFirst({ where: { leagueId }, orderBy: { createdAt: 'desc' }, select: { currentScoringPeriod: true } }),
      prisma.redraftRoster.count({
        where: { leagueId, ...(season ? { seasonId: season.id } : {}), isEliminated: true, players: { some: { droppedAt: null } } },
      }),
    ])
    const settled = gSeason?.currentScoringPeriod ?? 0
    const stuckWeeks = events
      .filter((e) => e.eventType === CHOP_STUCK_EVENT)
      .map((e) => e.metadata as { week?: unknown; seasonId?: unknown } | null)
      .filter((m) => !season || m?.seasonId === season.id)
      .map((m) => Number(m?.week))
      .filter((w) => Number.isInteger(w) && w > settled)
    const tie = season ? waitingChopTiebreak(league?.settings, season.season, now) : null
    return {
      tiebreak: tie ? { week: tie.week, deadline: tie.deadline.toISOString() } : null,
      stuckChopWeek: stuckWeeks.length ? Math.min(...stuckWeeks) : null,
      pendingFaabPayouts: events.filter((e) => e.eventType === FAAB_SPLIT_PENDING_EVENT).length,
      choppedTeamsHoldingPlayers: holding,
    }
  } catch {
    return null
  }
}
