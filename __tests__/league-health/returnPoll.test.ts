import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * "Back next season?" (2026-12-02): an AllFantasy league's offseason poll, posted to league chat from the health meter.
 */
vi.mock('server-only', () => ({}))

const db = {
  league: null as null | { id: string; platform: string; settings: Record<string, unknown> },
  messages: new Map<string, { metadata: unknown }>(),
  rosters: [] as Array<{ managerUserId: string | null; platformUserId: string | null }>,
  users: [] as string[],
}
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: async () => (db.league ? { ...db.league } : null) },
    leagueChatMessage: { findUnique: async ({ where }: { where: { id: string } }) => db.messages.get(where.id) ?? null },
    roster: { findMany: async () => db.rosters },
    appUser: { findMany: async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.filter((id) => db.users.includes(id)).map((id) => ({ id })) },
  },
}))
vi.mock('@/lib/league/write-authority', () => ({ resolveWriteAuthority: (l: { platform: string }) => (l.platform === 'manual' ? 'NATIVE' : 'HOST') }))
vi.mock('@/lib/league-health/leagueHealthSummary', () => ({
  updateSettingsLocked: async (_id: string, mutate: (s: unknown) => Record<string, unknown> | null) => {
    if (!db.league) return false
    const next = mutate(db.league.settings)
    if (!next) return false
    db.league.settings = next
    return true
  },
}))
const posted: Array<{ id: string; metadata: Record<string, unknown> }> = []
let postFails = false
vi.mock('@/lib/league-chat/LeagueChatMessageService', () => ({
  createLeagueChatMessage: async (_l: string, _u: string, _m: string, o: { idempotencyKey: string; metadata: Record<string, unknown> }) => {
    if (postFails) throw new Error('chat down')
    posted.push({ id: o.idempotencyKey, metadata: o.metadata })
    db.messages.set(o.idempotencyKey, { metadata: o.metadata })
    return { id: o.idempotencyKey }
  },
}))

import { RETURN_POLL_KEY, readStoredReturnPoll, startReturnPoll, tallyReturnPoll } from '@/lib/league-health/returnPoll'

const NOW = new Date('2026-12-02T12:00:00Z')
beforeEach(() => {
  db.league = { id: 'L1', platform: 'manual', settings: {} }
  db.messages.clear()
  db.rosters = [{ managerUserId: 'a', platformUserId: null }, { managerUserId: null, platformUserId: 'b' }, { managerUserId: 'c', platformUserId: null }, { managerUserId: 'ghost', platformUserId: null }]
  db.users = ['a', 'b', 'c']
  posted.length = 0
  postFails = false
})

describe('tallyReturnPoll', () => {
  it('counts each manager once and says who has not answered', () => {
    const meta = { poll: { options: [{ id: 'back', votes: ['a', 'x'] }, { id: 'maybe', votes: ['a'] }, { id: 'out', votes: ['b'] }] } }
    expect(tallyReturnPoll(meta, ['a', 'b', 'c'])).toEqual({ back: 2, maybe: 0, out: 1, waiting: 1 })
    expect(tallyReturnPoll(null, ['a'])).toEqual({ back: 0, maybe: 0, out: 0, waiting: 1 })
  })
})

describe('startReturnPoll', () => {
  it('posts one chat poll with three answers, records it, and reads back the tally', async () => {
    const r = await startReturnPoll('L1', 'boss', NOW)
    expect(r).toMatchObject({ ok: true, started: true, poll: { open: true, back: 0, maybe: 0, out: 0, waiting: 3 } })
    expect(posted).toHaveLength(1)
    const poll = (posted[0].metadata as { poll: { options: Array<{ id: string }>; closeAt: string } }).poll
    expect(poll.options.map((o) => o.id)).toEqual(['back', 'maybe', 'out'])
    expect(poll.closeAt).toBe('2026-12-16T12:00:00.000Z')
    expect(readStoredReturnPoll(db.league!.settings)?.messageId).toBe(posted[0].id)
  })

  it('an open poll is reused, never posted twice', async () => {
    await startReturnPoll('L1', 'boss', NOW)
    const again = await startReturnPoll('L1', 'co', new Date(NOW.getTime() + 86_400_000))
    expect(again).toMatchObject({ ok: true, started: false })
    expect(posted).toHaveLength(1)
  })

  it('after it closes, a new one can be asked', async () => {
    await startReturnPoll('L1', 'boss', NOW)
    const later = await startReturnPoll('L1', 'boss', new Date(NOW.getTime() + 15 * 86_400_000))
    expect(later).toMatchObject({ ok: true, started: true })
    expect(posted).toHaveLength(2)
  })

  it('a failed post releases the claim, so the next press can try again', async () => {
    postFails = true
    const r = await startReturnPoll('L1', 'boss', NOW)
    expect(r).toMatchObject({ ok: false, status: 502 })
    expect(db.league!.settings[RETURN_POLL_KEY]).toBeUndefined()
    postFails = false
    expect(await startReturnPoll('L1', 'boss', NOW)).toMatchObject({ ok: true, started: true })
  })

  it('an imported league is refused: its chat is on the host', async () => {
    db.league = { id: 'L1', platform: 'sleeper', settings: {} }
    expect(await startReturnPoll('L1', 'boss', NOW)).toMatchObject({ ok: false, status: 400 })
    expect(posted).toHaveLength(0)
  })
})
