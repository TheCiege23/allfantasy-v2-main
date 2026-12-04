/**
 * Legacy mock draft chat (/api/draft/chat/send, /api/draft/chat/history). Only `live:` keys were
 * checked, so any signed-in user could read or post in any mock room by id, at any length and rate.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  userId: 'owner',
  room: null as Record<string, unknown> | null,
  roomUpdate: vi.fn(async () => ({})),
  create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'msg1', createdAt: new Date('2026-12-01T00:00:00Z'), ...data })),
  findMany: vi.fn(async () => [] as unknown[]),
  leagueMirror: vi.fn(),
}))

vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: m.userId } }) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    mockDraftRoom: {
      findUnique: async () => m.room,
      findFirst: async () => (m.room ? { id: 'room1', status: 'waiting' } : null),
      update: m.roomUpdate,
    },
    appUser: { findUnique: async () => ({ displayName: 'Sam', username: 'sam', avatarUrl: null }) },
    draftRoomChatMessage: { create: m.create, findMany: m.findMany },
  },
}))
vi.mock('@/lib/draft/access', () => ({ canAccessLeague: async () => false }))
vi.mock('@/lib/league-chat/LeagueChatMessageService', () => ({ createLeagueChatMessage: m.leagueMirror }))
vi.mock('@/lib/moderation/BlockUserService', () => ({
  BlockListUnavailableError: class extends Error {},
  getBlockedSenderSetForRead: async () => new Set<string>(),
}))

import { isMockRoomParticipant, MOCK_ROOM_PARTICIPANTS_KEY } from '@/lib/draft/mockRoomAccess'

const ROOM = {
  createdById: 'owner',
  draftOrder: [{ id: 'owner', label: 'You', isCpu: false }, { id: 'cpu-1', label: 'CPU 2', isCpu: true }],
  settings: {},
}
const send = async (body: Record<string, unknown>) => {
  const { POST } = await import('@/app/api/draft/chat/send/route')
  return POST(new Request('http://localhost/api/draft/chat/send', { method: 'POST', body: JSON.stringify(body) }))
}
const history = async (sessionId: string) => {
  const { GET } = await import('@/app/api/draft/chat/history/route')
  const { NextRequest } = await import('next/server')
  return GET(new NextRequest(`http://localhost/api/draft/chat/history?sessionId=${encodeURIComponent(sessionId)}`))
}

beforeEach(() => {
  vi.clearAllMocks()
  m.userId = 'owner'
  m.room = { ...ROOM }
})

describe('isMockRoomParticipant', () => {
  it('admits the owner, a human seat and a recorded joiner, and nobody else', () => {
    expect(isMockRoomParticipant(ROOM, 'owner')).toBe(true)
    expect(isMockRoomParticipant({ ...ROOM, createdById: null }, 'owner')).toBe(true)
    expect(isMockRoomParticipant({ ...ROOM, settings: { [MOCK_ROOM_PARTICIPANTS_KEY]: ['friend'] } }, 'friend')).toBe(true)
    expect(isMockRoomParticipant(ROOM, 'stranger')).toBe(false)
    expect(isMockRoomParticipant(ROOM, 'cpu-1')).toBe(false)
    expect(isMockRoomParticipant(null, 'owner')).toBe(false)
  })
})

describe('mock room chat', () => {
  it('refuses a signed-in stranger who only knows the room id, to post and to read', async () => {
    m.userId = 'stranger'
    expect((await send({ sessionId: 'mock:room1', message: 'hi' })).status).toBe(403)
    expect(m.create).not.toHaveBeenCalled()
    expect((await history('mock:room1')).status).toBe(403)
    expect(m.findMany).not.toHaveBeenCalled()
  })

  it('refuses a room that does not exist', async () => {
    m.room = null
    expect((await send({ sessionId: 'mock:nope', message: 'hi' })).status).toBe(403)
  })

  it('lets the owner post and read', async () => {
    const res = await send({ sessionId: 'mock:room1', message: 'hi' })
    expect(res.status).toBe(200)
    expect(m.create).toHaveBeenCalledTimes(1)
    expect((await history('mock:room1')).status).toBe(200)
  })

  it('lets someone who joined with the invite code post', async () => {
    m.userId = 'friend'
    const { POST: join } = await import('@/app/api/draft/room/join/route')
    const joined = await join(new Request('http://localhost/api/draft/room/join', { method: 'POST', body: JSON.stringify({ inviteCode: 'abc12345' }) }))
    expect(joined.status).toBe(200)
    expect(m.roomUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { settings: { [MOCK_ROOM_PARTICIPANTS_KEY]: ['friend'] } } }),
    )
    m.room = { ...ROOM, settings: { [MOCK_ROOM_PARTICIPANTS_KEY]: ['friend'] } }
    expect((await send({ sessionId: 'mock:room1', message: 'hi' })).status).toBe(200)
  })

  it('caps the message length', async () => {
    const res = await send({ sessionId: 'mock:room1', message: 'x'.repeat(1001) })
    expect(res.status).toBe(400)
    expect(m.create).not.toHaveBeenCalled()
    expect((await send({ sessionId: 'mock:room1', message: 'x'.repeat(1000) })).status).toBe(200)
  })

  it('rate limits one sender', async () => {
    m.userId = 'chatty'
    m.room = { ...ROOM, createdById: 'chatty' }
    const statuses: number[] = []
    for (let i = 0; i < 25; i++) statuses.push((await send({ sessionId: 'mock:room1', message: `m${i}` })).status)
    expect(statuses.filter((s) => s === 200)).toHaveLength(20)
    expect(statuses.slice(20).every((s) => s === 429)).toBe(true)
  })
})
