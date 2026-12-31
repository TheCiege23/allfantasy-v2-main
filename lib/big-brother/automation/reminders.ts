import { createHash } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { createLeagueChatMessage } from '@/lib/league-chat/LeagueChatMessageService'
import { getCurrentCycleForLeague } from '../BigBrotherPhaseStateMachine'
import { formatHouseTime } from '../houseClock'
import { loadBigBrotherRoundTimingFor } from '../roundTiming'
import { BB_DEADLINES, deadlineForPhase } from '../schedule'
import type { BigBrotherWeekPhase } from '../types'
import type { BbReminderSweepInput, BbReminderSweepResult } from './types'

/** What the house is waiting for, by step. A draw and a results step wait for nobody, so they are never reminded. */
const REMINDERS: Partial<Record<BigBrotherWeekPhase, string>> = {
  NOMINATION_OPEN: 'The Head of Household still has to nominate two teams',
  VETO_DECISION_OPEN: 'The Veto winner still has to use the Veto or leave it',
  REPLACEMENT_NOMINATION_OPEN: 'The Head of Household still has to name a replacement',
  VOTING_OPEN: 'The eviction vote is still open',
}

export async function runBbReminderSweep(input: BbReminderSweepInput = {}): Promise<BbReminderSweepResult> {
  const dryRun = input.dryRun === true
  const now = input.now ?? new Date()
  const errors: string[] = []
  let remindersScheduled = 0
  const configs = await prisma.bigBrotherLeagueConfig.findMany({ where: { weekProgressionPaused: false } })
  for (const config of configs) {
    try {
      const cycle = await getCurrentCycleForLeague(config.leagueId)
      if (!cycle || config.weekProgressionPaused) continue
      const event = BB_DEADLINES.find(e => e.phase === cycle.phase && e.action)
      const waitingFor = REMINDERS[cycle.phase as BigBrotherWeekPhase]
      const deadline = deadlineForPhase(config, cycle, cycle.phase as BigBrotherWeekPhase, await loadBigBrotherRoundTimingFor(config.leagueId, cycle))
      if (!event || !waitingFor || !deadline) continue
      const hours = (deadline.getTime() - now.getTime()) / 3_600_000
      if (hours <= 0 || hours > 24) continue
      const threshold = hours <= 1 ? '1h' : '24h'
      const key = 'bb-reminder-' + createHash('sha256').update(`${cycle.id}:${cycle.phase}:${deadline.toISOString()}:${threshold}`).digest('hex')
      if (await prisma.leagueChatMessage.findUnique({ where: { id: key }, select: { id: true } })) continue
      if (dryRun) { remindersScheduled++; continue }
      const league = await prisma.league.findUnique({ where: { id: config.leagueId }, select: { userId: true } })
      if (!league?.userId) throw new Error('League announcer unavailable')
      const sent = await createLeagueChatMessage(config.leagueId, league.userId,
        `⏰ Round ${cycle.week}: ${waitingFor}. ${threshold === '1h' ? 'Less than an hour is left' : 'It is due'}: ${formatHouseTime(deadline)}.`, {
          idempotencyKey: key, source: 'bb_automation', messageSubtype: 'bb_deadline_reminder',
          metadata: { chimmy: true, bigBrother: true, phase: cycle.phase, deadlineAt: deadline.toISOString(), threshold, week: cycle.week },
        })
      if (sent) remindersScheduled++
    } catch (error) { errors.push(`${config.leagueId}: ${error instanceof Error ? error.message : 'Reminder failed'}`) }
  }
  return { ok: errors.length === 0, remindersScheduled, errors, dryRun,
    message: `${dryRun ? '[dryRun] ' : ''}BB reminders: ${remindersScheduled} ${dryRun ? 'would send' : 'sent'}, ${errors.length} errors.` }
}
