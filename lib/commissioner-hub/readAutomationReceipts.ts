import 'server-only'
import { prisma } from '@/lib/prisma'
import { RECAP_ACTIONS } from './weeklyAutomationRecap'
import { completedReceipts } from './productivity'

const actions = Object.keys(RECAP_ACTIONS)
const fields = { id: true, entityId: true, createdAt: true, metadata: true } as const

/** Caller checks league access. Both the weekly notification and the dashboard
 * must count the same successful actions at the time of the read. */
export async function readAutomationReceipts(leagueId: string, start: Date, end: Date) {
  const createdAt = { gte: start, lt: end }
  const [automation, leagueLog, picks] = await Promise.all([
    prisma.automationAuditLog.findMany({
      where: { leagueId, createdAt, action: { in: actions } },
      select: { ...fields, action: true, jobId: true },
    }),
    prisma.leagueAuditLog.findMany({
      where: { leagueId, createdAt, actionType: { in: actions } },
      select: { ...fields, actionType: true },
    }),
    prisma.draftPick.findMany({
      where: { session: { leagueId }, source: 'auto', createdAt },
      select: { id: true, createdAt: true, sessionId: true, overall: true },
    }),
  ])
  // An undo can land AFTER the selected reporting week.
  const reversals = automation.length ? await prisma.leagueAuditLog.findMany({
    where: { leagueId, actionType: 'automatic_lineup_change.undone', entityId: { in: automation.map(r => r.id) } },
    select: { entityId: true },
  }) : []
  return completedReceipts([
    ...automation.map(r => ({ ...r, source: 'automation' as const })),
    ...leagueLog.map(r => ({ ...r, source: 'league' as const, action: r.actionType })),
  ], picks, new Set(reversals.flatMap(r => r.entityId ? [r.entityId] : [])))
}
