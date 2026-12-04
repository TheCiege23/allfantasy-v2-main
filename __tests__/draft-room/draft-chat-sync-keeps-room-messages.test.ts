/**
 * With "sync draft chat with league chat" on, the room showed its own messages before the draft and
 * while paused, but league chat plus only the pick cards while the draft ran, so every status change
 * hid what had just been on screen. The synced read now carries the draft-room messages too.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  status: 'in_progress' as string,
  getMessages: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({ prisma: { draftSession: { findFirst: async () => ({ status: m.status }) } } }))
vi.mock('@/lib/draft-defaults/DraftUISettingsResolver', () => ({
  getDraftUISettingsForLeague: async () => ({ liveDraftChatSyncEnabled: true }),
}))
vi.mock('@/lib/league-chat/LeagueChatMessageService', () => ({ getLeagueChatMessages: m.getMessages }))
vi.mock('@/lib/moderation/BlockUserService', () => ({ getBlockedUserIdsForRead: async () => [] }))
vi.mock('@/lib/draft-room/draft-chat-contract', () => ({ buildDraftChatWireMessage: (row: { id: string }) => ({ id: row.id }) }))

import { loadDraftChatWireMessages } from '@/lib/draft-room/draftRoomChatWireLoad'

const row = (id: string, at: string) => ({ id, createdAt: at, senderUserId: 'u1' })
const ROOM_TALK = row('room-talk', '2026-12-01T10:00:00Z')
const PICK_CARD = row('pick-card', '2026-12-01T10:05:00Z')
const LEAGUE_TALK = row('league-talk', '2026-12-01T10:02:00Z')

beforeEach(() => {
  m.getMessages.mockReset()
  m.getMessages.mockImplementation(async (_leagueId: string, opts: { source?: string; messageTypeIn?: string[] }) => {
    if (opts.source === 'draft') return opts.messageTypeIn ? [PICK_CARD] : [ROOM_TALK, PICK_CARD]
    return [LEAGUE_TALK]
  })
})

describe('draft room chat with league sync on', () => {
  it('shows the room messages before the draft', async () => {
    m.status = 'pre_draft'
    const { messages } = await loadDraftChatWireMessages('L1', 'u1', {})
    expect(messages.map((x) => x.id)).toEqual(['room-talk', 'pick-card'])
  })

  it('keeps those same messages when the draft starts, with league chat added', async () => {
    m.status = 'in_progress'
    const { messages, syncActive } = await loadDraftChatWireMessages('L1', 'u1', {})
    expect(syncActive).toBe(true)
    expect(messages.map((x) => x.id)).toEqual(['room-talk', 'league-talk', 'pick-card'])
  })

  it('and still shows them when the draft is paused', async () => {
    m.status = 'paused'
    const { messages } = await loadDraftChatWireMessages('L1', 'u1', {})
    expect(messages.map((x) => x.id)).toContain('room-talk')
  })
})
