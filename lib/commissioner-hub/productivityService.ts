import 'server-only'
import { createHash } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { resolveWriteAuthority } from '@/lib/league/write-authority'
import { readLeagueTasks } from '@/lib/commissioner-workspace/taskStore'
import { previousRecapWeek, RECAP_ACTIONS } from './weeklyAutomationRecap'
import { completedReceipts, trackerWork } from './productivity'

const actions = Object.keys(RECAP_ACTIONS)
const fields = { id: true, entityId: true, createdAt: true, metadata: true } as const

export async function readProductivity(leagueId: string, userId: string, previous: boolean, now = new Date()) {
  if (!leagueId || !userId || !await canCommissionerAct(leagueId, userId, 'view')) return null
  const league = await prisma.league.findUnique({
    where: { id: leagueId }, select: { name: true, platform: true, settings: true },
  })
  if (!league || resolveWriteAuthority(league) !== 'NATIVE') return null

  const last = previousRecapWeek(now)
  const start = previous ? last.start : last.end
  const end = previous ? last.end : now
  const createdAt = { gte: start, lt: end }
  const [automation, leagueLog, picks, tasks] = await Promise.all([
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
    readLeagueTasks(leagueId),
  ])
  // An undo can land AFTER the selected reporting week.
  const reversals = automation.length ? await prisma.leagueAuditLog.findMany({
    where: { leagueId, actionType: 'automatic_lineup_change.undone', entityId: { in: automation.map(r => r.id) } },
    select: { entityId: true },
  }) : []
  const receipts = completedReceipts([
    ...automation.map(r => ({ ...r, source: 'automation' as const })),
    ...leagueLog.map(r => ({ ...r, source: 'league' as const, action: r.actionType })),
  ], picks, new Set(reversals.flatMap(r => r.entityId ? [r.entityId] : [])))

  return {
    leagueId, name: league.name, start: start.toISOString(), end: end.toISOString(),
    checked: now.toISOString(), previous,
    // Names, account IDs, and audit payloads never go into browser storage.
    scope: createHash('sha256').update(JSON.stringify([leagueId, userId])).digest('hex'),
    receipts, ...trackerWork(tasks, start, end),
  }
}

export type ProductivityReport = NonNullable<Awaited<ReturnType<typeof readProductivity>>>
