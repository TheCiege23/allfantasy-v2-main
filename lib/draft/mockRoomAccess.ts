/**
 * Who belongs to a legacy mock draft room (`MockDraftRoom`, session key `mock:<roomId>`).
 *
 * The room row has an owner and a pick order but no member table, and `/api/draft/room/join` used to
 * hand the room id to anyone holding the invite code without recording them. So "participant" is:
 * the owner, a human seat in the pick order, or someone who joined with the invite code, which the
 * join route now records in `settings.participantIds`. Nobody else may read or post in its chat.
 */
import { prisma } from '@/lib/prisma'

export const MOCK_ROOM_PARTICIPANTS_KEY = 'participantIds'
/** A mock room is one draft among friends; the list is capped so the JSON cannot grow without bound. */
export const MOCK_ROOM_MAX_PARTICIPANTS = 64

function plainObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

export function readMockRoomParticipantIds(settings: unknown): string[] {
  const raw = plainObject(settings)[MOCK_ROOM_PARTICIPANTS_KEY]
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string' && v.length > 0) : []
}

/** Pure: is this user the owner, a human seat, or a recorded joiner of this room? */
export function isMockRoomParticipant(
  room: { createdById?: string | null; draftOrder?: unknown; settings?: unknown } | null | undefined,
  userId: string,
): boolean {
  if (!room || !userId) return false
  if (room.createdById === userId) return true
  if (Array.isArray(room.draftOrder)) {
    const seated = room.draftOrder.some((slot) => {
      const s = plainObject(slot)
      return s.id === userId && s.isCpu !== true
    })
    if (seated) return true
  }
  return readMockRoomParticipantIds(room.settings).includes(userId)
}

export async function canAccessMockRoom(roomId: string, userId: string): Promise<boolean> {
  if (!roomId || !userId) return false
  const room = await prisma.mockDraftRoom.findUnique({
    where: { id: roomId },
    select: { createdById: true, draftOrder: true, settings: true },
  })
  return isMockRoomParticipant(room, userId)
}

/**
 * Record someone who joined with the invite code. Returns false when the room is full, in which case
 * they are not a participant. Already a participant is a no-op that returns true.
 */
export async function recordMockRoomParticipant(roomId: string, userId: string): Promise<boolean> {
  const room = await prisma.mockDraftRoom.findUnique({
    where: { id: roomId },
    select: { createdById: true, draftOrder: true, settings: true },
  })
  if (!room) return false
  if (isMockRoomParticipant(room, userId)) return true
  const current = readMockRoomParticipantIds(room.settings)
  if (current.length >= MOCK_ROOM_MAX_PARTICIPANTS) return false
  await prisma.mockDraftRoom.update({
    where: { id: roomId },
    data: { settings: { ...plainObject(room.settings), [MOCK_ROOM_PARTICIPANTS_KEY]: [...current, userId] } },
  })
  return true
}
