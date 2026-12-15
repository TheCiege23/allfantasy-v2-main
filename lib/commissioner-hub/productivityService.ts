import 'server-only'
import { createHash } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { resolveWriteAuthority } from '@/lib/league/write-authority'
import { readLeagueTasks } from '@/lib/commissioner-workspace/taskStore'
import { previousRecapWeek } from './weeklyAutomationRecap'
import { readAutomationReceipts } from './readAutomationReceipts'
import { trackerWork } from './productivity'

export async function readProductivity(leagueId: string, userId: string, previous: boolean, now = new Date()) {
  if (!leagueId || !userId || !await canCommissionerAct(leagueId, userId, 'view')) return null
  const league = await prisma.league.findUnique({
    where: { id: leagueId }, select: { name: true, platform: true, settings: true },
  })
  if (!league || resolveWriteAuthority(league) !== 'NATIVE') return null

  const last = previousRecapWeek(now)
  const start = previous ? last.start : last.end
  const end = previous ? last.end : now
  const [receipts, tasks] = await Promise.all([
    readAutomationReceipts(leagueId, start, end),
    readLeagueTasks(leagueId),
  ])

  return {
    leagueId, name: league.name, start: start.toISOString(), end: end.toISOString(),
    checked: now.toISOString(), previous,
    // Names, account IDs, and audit payloads never go into browser storage.
    scope: createHash('sha256').update(JSON.stringify([leagueId, userId])).digest('hex'),
    receipts, ...trackerWork(tasks, start, end),
  }
}

export type ProductivityReport = NonNullable<Awaited<ReturnType<typeof readProductivity>>>
