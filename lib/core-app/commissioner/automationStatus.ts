import 'server-only'

import { prisma } from '@/lib/prisma'
import { readStorylineSettings } from '@/lib/storyline-studio/storylineSettings'
import { object, readParityDecision } from './parityWorkflow'

export const COMMISSIONER_JOBS = {
  parity: 'cron-commissioner-rule-settlement',
  storylines: 'cron-storyline-autopost',
  integrity: 'cron-commissioner-transaction-patterns',
} as const

export async function readCommissionerAutomationStatus(leagueId: string) {
  const [league, integritySettings, integrityScan, storyPost, scheduler] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId }, select: { settings: true } }),
    prisma.leagueIntegritySettings.findUnique({ where: { leagueId }, select: { collusionMonitoringEnabled: true } }),
    prisma.leagueAuditLog.findFirst({
      where: { leagueId, actionType: 'commissioner_transaction_scan' },
      orderBy: { createdAt: 'desc' }, select: { createdAt: true, afterState: true },
    }),
    prisma.leagueChatMessage.findFirst({
      where: { leagueId, messageSubtype: 'storyline', metadata: { path: ['storyline', 'auto'], equals: true } },
      orderBy: { createdAt: 'desc' }, select: { id: true, createdAt: true },
    }),
    Promise.all(Object.entries(COMMISSIONER_JOBS).map(async ([phase, jobName]) => {
      const result = await prisma.syncJobRun.findFirst({
        where: { jobName }, orderBy: { startedAt: 'desc' },
        select: { startedAt: true, completedAt: true, status: true, metadata: true },
      })
      const last = result ? { startedAt: result.startedAt, completedAt: result.completedAt, status: result.status,
        budgetStopped: object(result.metadata).budgetStopped === true } : null
      return { phase, last }
    })),
  ])
  const decisions = readParityDecision(league?.settings)
  const story = readStorylineSettings(league?.settings)
  const scan = object(integrityScan?.afterState)
  return {
    scheduler,
    parity: decisions ? { state: decisions.state, season: decisions.targetSeason, closesAt: decisions.poll?.closesAt ?? null } : null,
    storylines: { weekly: story.autoPost, offseason: Boolean(story.offseasonAutoPostAt), lastPost: storyPost,
      paused: String(process.env.STORYLINE_AUTOPOST ?? '').trim().toLowerCase() === 'off' },
    integrity: { enabled: integritySettings?.collusionMonitoringEnabled === true, lastScan: integrityScan?.createdAt ?? null,
      newFlags: typeof scan.written === 'number' ? scan.written : null },
  }
}
