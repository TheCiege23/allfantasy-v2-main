import 'server-only'

import { prisma } from '@/lib/prisma'

export const COMMISSIONER_JOBS = {
  parity: 'cron-commissioner-rule-settlement',
  storylines: 'cron-storyline-autopost',
  integrity: 'cron-commissioner-transaction-patterns',
} as const

export async function readCommissionerAutomationStatus() {
  return Promise.all(Object.entries(COMMISSIONER_JOBS).map(async ([phase, jobName]) => {
    const last = await prisma.syncJobRun.findFirst({
      where: { jobName }, orderBy: { startedAt: 'desc' },
      select: { startedAt: true, completedAt: true, status: true },
    })
    return { phase, last }
  }))
}
