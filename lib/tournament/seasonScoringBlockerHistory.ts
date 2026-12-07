import 'server-only'
import type { Prisma } from '@prisma/client'
import { newestSeasonEvent } from './seasonRecoveryState'

const BLOCKER_OPENED = 'season_scoring_blocker_opened'
const BLOCKER_CLEARED = 'season_scoring_blocker_cleared'
type BlockedRoom = { key: string; periods: number[]; needsReview: boolean }
type BlockerDetail = { roomKey: string; period: number; needsReview: boolean }

export async function loadSeasonScoringBlockerHistory(
  db: Pick<Prisma.TransactionClient, 'tournamentAuditLog'>, tournamentId: string, stage?: number,
) {
  const records = await db.tournamentAuditLog.findMany({
    where: { tournamentId, roundNumber: stage, action: { in: [BLOCKER_OPENED, BLOCKER_CLEARED] } },
    select: { id: true, action: true, targetId: true, createdAt: true, data: true },
    orderBy: newestSeasonEvent,
  })
  const cleared = new Map(records.filter(row => row.action === BLOCKER_CLEARED).map(row => [row.targetId, row.createdAt]))
  return records.filter(row => row.action === BLOCKER_OPENED).map(row => ({
    ...(row.data as BlockerDetail), id: row.id, openedAt: row.createdAt.toISOString(),
    clearedAt: cleared.get(row.id)?.toISOString() ?? null,
  }))
}

/** Call under the tournament shell lock so a retry cannot open the same blocker twice. */
export async function reconcileSeasonScoringBlockers(
  tx: Prisma.TransactionClient, tournamentId: string, stage: number, now: Date, blockers: BlockedRoom[],
) {
  const history = await loadSeasonScoringBlockerHistory(tx, tournamentId, stage)
  const key = (item: BlockerDetail) => item.roomKey + ':' + item.period
  const open = new Map(history.filter(item => !item.clearedAt).map(item => [key(item), item]))
  const current = blockers.flatMap(room => room.periods.map(period =>
    ({ roomKey: room.key, period, needsReview: room.needsReview })))
  const currentKeys = new Set(current.map(key))
  const event = { tournamentId, roundNumber: stage, actorType: 'system', createdAt: now }
  const changes: Prisma.TournamentAuditLogCreateManyInput[] = [
    ...current.filter(item => !open.has(key(item))).map(item => ({
      ...event, action: BLOCKER_OPENED, targetType: 'scoring-blocker', targetId: key(item), data: item,
    })),
    ...[...open].filter(([id]) => !currentKeys.has(id)).map(([, item]) => ({
      ...event, action: BLOCKER_CLEARED, targetType: 'scoring-blocker', targetId: item.id,
    })),
  ]
  if (changes.length) await tx.tournamentAuditLog.createMany({ data: changes })
}
