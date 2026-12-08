import 'server-only'

import { prisma } from '@/lib/prisma'
import type { CommissionerHubData } from '@/lib/core-app/commissionerHub'
import type { TaskCard } from './tasks'

export type CommissionerHealthPoint = { day: string; score: number }

export type CommissionerSnapshotData = {
  score: CommissionerHubData['health']['score']
  history: CommissionerHealthPoint[]
  latestDay: string
  decision: TaskCard | null
  roto: boolean
  native: boolean
}

export async function readCommissionerSnapshot(data: CommissionerHubData, now: Date): Promise<CommissionerSnapshotData> {
  const score = data.health.score
  const history = data.grant.userId
    ? await readCommissionerHealthHistory(data.grant.leagueId, score.available ? score.data.score : null, now).catch(() => [])
    : []
  const decision = [...data.tasks.cards, ...data.tasks.overflow].find(({ id }) => id.startsWith('review:trade-flag:')) ?? null
  return { score, history, latestDay: now.toISOString().slice(0, 10), decision, roto: Boolean(data.roto), native: data.league.native }
}

/** Same league-health score as the Hub. A day with no measured score has no point. */
export async function readCommissionerHealthHistory(
  leagueId: string,
  current: number | null,
  now = new Date(),
): Promise<CommissionerHealthPoint[]> {
  const day = now.toISOString().slice(0, 10)
  if (current !== null && Number.isFinite(current) && current >= 0 && current <= 100) {
    await prisma.$executeRaw`
      INSERT INTO commissioner_health_history ("leagueId", day, score)
      VALUES (${leagueId}, ${day}::date, ${Math.round(current)})
      ON CONFLICT ("leagueId", day) DO NOTHING
    `
  }
  const history = await prisma.$queryRaw<CommissionerHealthPoint[]>`
    SELECT day::text, score FROM commissioner_health_history
    WHERE "leagueId" = ${leagueId} AND day <= ${day}::date AND day >= ${day}::date - 90
    ORDER BY day DESC LIMIT 14
  `
  return history.reverse()
}
