import type { CommissionerHubData } from '@/lib/core-app/commissionerHub'
import type { TaskCard } from './tasks'

export type CommissionerSnapshotData = {
  latestDay: string
  decision: TaskCard | null
  roto: boolean
  native: boolean
}

export function commissionerSnapshotData(data: CommissionerHubData, now: Date): CommissionerSnapshotData {
  const decision = [...data.tasks.cards, ...data.tasks.overflow].find(({ id }) => id.startsWith('review:trade-flag:')) ?? null
  return { latestDay: now.toISOString().slice(0, 10), decision, roto: Boolean(data.roto), native: data.league.native }
}
