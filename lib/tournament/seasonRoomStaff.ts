import 'server-only'
import type { Prisma } from '@prisma/client'

export const ROOM_STAFF_ASSIGNED = 'season_room_staff_assigned'

export async function seasonRoomAssignments(db: Pick<Prisma.TransactionClient, 'tournamentAuditLog'>, tournamentId: string) {
  const events = await db.tournamentAuditLog.findMany({
    where: { tournamentId, action: ROOM_STAFF_ASSIGNED, targetType: 'tournament_room' },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { targetId: true, data: true },
  })
  const assignments = new Map<string, { userId: string; username: string }>()
  for (const event of events) {
    if (!event.targetId) continue
    const value = event.data as { userId?: unknown; username?: unknown } | null
    if (typeof value?.userId === 'string' && typeof value.username === 'string') {
      assignments.set(event.targetId, { userId: value.userId, username: value.username })
    } else {
      assignments.delete(event.targetId)
    }
  }
  return assignments
}
