/**
 * #graveyard (lib/league-chat/leagueChatChannels.ts, lib/guillotine/graveyardChat.ts): a native Guilly league's chat
 * room for chopped managers. Everyone reads it; only a chopped manager posts (the POST check is in
 * __tests__/league-chat/league-chat-channels-post.test.ts).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  roster: null as { id: string } | null,
  state: null as { leagueId: string; choppedAt: Date | null } | null,
  throws: false,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/guillotine/guillotineCurrentWeek', () => ({
  findViewerRosterId: vi.fn(async () => {
    if (db.throws) throw new Error('db down')
    return db.roster?.id ?? null
  }),
}))
vi.mock('@/lib/prisma', () => ({
  prisma: { guillotineRosterState: { findUnique: vi.fn(async () => db.state) } },
}))

import { leagueChatChannelsFor, messageInLeagueChannel, parseLeagueChatChannel, withLeagueChannel } from '@/lib/league-chat/leagueChatChannels'
import { canPostInGraveyard } from '@/lib/guillotine/graveyardChat'

describe('the room', () => {
  it('🛑 offered only in a Guilly league', () => {
    expect(leagueChatChannelsFor({ guillotine: true }).map((c) => c.id)).toEqual(['general', 'trash-talk', 'trades', 'waivers', 'graveyard'])
    expect(leagueChatChannelsFor({ guillotine: false }).map((c) => c.id)).toEqual(['general', 'trash-talk', 'trades', 'waivers'])
  })

  it('a #graveyard post stays out of #general and shows in #graveyard', () => {
    expect(parseLeagueChatChannel('graveyard')).toBe('graveyard')
    const message = { metadata: withLeagueChannel({}, 'graveyard'), messageType: 'text' }
    expect(messageInLeagueChannel(message, 'graveyard')).toBe(true)
    expect(messageInLeagueChannel(message, 'general')).toBe(false)
  })
})

describe('who may post', () => {
  beforeEach(() => {
    db.roster = { id: 'r1' }
    db.state = null
    db.throws = false
  })

  it('a manager whose team has been chopped', async () => {
    db.state = { leagueId: 'L1', choppedAt: new Date('2026-11-01') }
    expect(await canPostInGraveyard('L1', 'u1')).toBe(true)
  })

  it('not a manager still alive, one with no team, one in another league, or when the read fails', async () => {
    db.state = { leagueId: 'L1', choppedAt: null }
    expect(await canPostInGraveyard('L1', 'u1')).toBe(false)
    db.state = { leagueId: 'L2', choppedAt: new Date() }
    expect(await canPostInGraveyard('L1', 'u1')).toBe(false)
    db.roster = null
    db.state = { leagueId: 'L1', choppedAt: new Date() }
    expect(await canPostInGraveyard('L1', 'u1')).toBe(false)
    db.roster = { id: 'r1' }
    db.throws = true
    expect(await canPostInGraveyard('L1', 'u1')).toBe(false)
  })
})
