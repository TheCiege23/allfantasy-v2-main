// @vitest-environment node
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * Twelve people tapping one poll at the same moment, against a real Postgres (2026-12-23).
 *
 * A poll's votes live inside the message, so each vote is "read the message, change it, write it all
 * back". Two at once both read the same copy and the second write erased the first vote, silently.
 * Only a real database can show that the row lock fixes it; the in-memory twin of this file
 * (poll-vote-race.test.ts) is what runs in CI.
 *
 * Off unless asked for, and it DELETES rows in three chat tables: name a throwaway database.
 *   RUN_CHAT_RACE_DB=1 DATABASE_URL=postgresql://…@127.0.0.1:5499/chat_race npx vitest run __tests__/chat/poll-vote-race.db.test.ts
 */
const LOCAL = /@?(127\.0\.0\.1|localhost):/.test(process.env.DATABASE_URL ?? '')
const RUN = process.env.RUN_CHAT_RACE_DB === '1' && process.env.VITEST_NO_DATABASE !== '1' && LOCAL

vi.mock('@/lib/platform/current-user', async () => {
  const { AsyncLocalStorage } = await import('node:async_hooks')
  const store = new AsyncLocalStorage<string>()
  ;(globalThis as Record<string, unknown>).__asUser = store
  return { resolvePlatformUser: async () => ({ appUserId: store.getStore() ?? null }) }
})
vi.mock('@/lib/league-access', () => ({ resolveLeagueAccess: async () => ({ leagueId: 'l1', isCommissioner: true }) }))
vi.mock('@/lib/live-draft-engine/auth', () => ({ canAccessLeagueDraft: async () => true }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next-auth', () => ({
  getServerSession: async () => ({
    user: { id: ((globalThis as Record<string, any>).__asUser as { getStore(): string }).getStore() },
  }),
}))

const PEOPLE = Array.from({ length: 12 }, (_, i) => `u${i}`)
const as = <T,>(user: string, fn: () => Promise<T>): Promise<T> =>
  ((globalThis as Record<string, any>).__asUser as { run(u: string, f: () => Promise<T>): Promise<T> }).run(user, fn)
const req = (body: unknown = {}) =>
  new Request('http://x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) as never
const POLL = { question: 'Q', options: [{ id: 'a', text: 'A', votes: [] }, { id: 'b', text: 'B', votes: [] }] }
const R = '@/app/api/shared/chat/threads/[threadId]/messages/[messageId]'

describe.skipIf(!RUN)('everyone votes at once', () => {
  let prisma: any
  const league = async () => (await prisma.leagueChatMessage.findUnique({ where: { id: 'm1' }, select: { message: true, metadata: true } }))!
  const platform = async () => (await prisma.platformChatMessage.findUnique({ where: { id: 'p1' }, select: { body: true, metadata: true } }))!
  const count = (poll: any) => poll.options.reduce((n: number, o: any) => n + o.votes.length, 0)

  beforeEach(async () => {
    prisma = (await import('@/lib/prisma')).prisma
    await import('@/lib/platform/current-user')
    await prisma.$executeRawUnsafe('truncate league_chat_messages, platform_chat_messages, platform_chat_thread_members')
    await prisma.$executeRaw`insert into league_chat_messages (id, "leagueId", "userId", message, type, metadata)
      values ('m1','l1','u0','poll','poll', ${{ poll: POLL, options: ['A', 'B'], votes: {} }}::jsonb)`
    await prisma.$executeRaw`insert into platform_chat_messages (id, "threadId", "senderUserId", "messageType", body, metadata)
      values ('p1','t1','u0','poll', ${JSON.stringify({ question: 'Q', options: ['A', 'B'] })}, ${{ poll: POLL }}::jsonb)`
    for (const u of PEOPLE) {
      await prisma.$executeRaw`insert into platform_chat_thread_members (id, "threadId", "userId") values (${`tm-${u}`}, 't1', ${u})`
    }
  })
  afterAll(async () => prisma?.$disconnect())

  it('league chat keeps every vote', async () => {
    const { POST } = await import(`${R}/vote/route`)
    const ctx = { params: Promise.resolve({ threadId: 'league:l1', messageId: 'm1' }) }
    const res = await Promise.all(PEOPLE.map((u, i) => as(u, () => POST(req({ optionId: i % 2 ? 'a' : 'b' }), ctx))))
    expect(res.map((r: Response) => r.status)).toEqual(PEOPLE.map(() => 200))
    expect(count((await league()).metadata.poll)).toBe(12)
  })

  it('a DM or huddle keeps every vote', async () => {
    const { voteThreadMetadataPoll } = await import('@/lib/platform/chat-service')
    const res = await Promise.all(PEOPLE.map((u, i) => voteThreadMetadataPoll(u, 't1', 'p1', i % 2 ? 'a' : 'b')))
    expect(res).toEqual(PEOPLE.map(() => 'ok'))
    expect(count((await platform()).metadata.poll)).toBe(12)
  })

  it('so does the older DM poll, kept in the message text', async () => {
    const { votePollMessage } = await import('@/lib/platform/chat-service')
    expect(await Promise.all(PEOPLE.map((u, i) => votePollMessage(u, 't1', 'p1', i % 2)))).toEqual(PEOPLE.map(() => true))
    expect(Object.values(JSON.parse((await platform()).body).votes).flat()).toHaveLength(12)
  })

  it('and the draft room’s poll', async () => {
    const { POST } = await import('@/app/api/leagues/[leagueId]/draft/chat/poll-vote/route')
    const ctx = { params: Promise.resolve({ leagueId: 'l1' }) }
    await Promise.all(PEOPLE.map((u, i) => as(u, () => POST(req({ messageId: 'm1', optionIndex: i % 2 }), ctx))))
    expect(Object.values((await league()).metadata.votes).flat()).toHaveLength(12)
  })

  it('reactions landing between the votes cost neither, in either place', async () => {
    const vote = (await import(`${R}/vote/route`)).POST
    const react = (await import(`${R}/reactions/route`)).POST
    const at = (threadId: string, messageId: string) => ({ params: Promise.resolve({ threadId, messageId }) })
    prisma.bracketLeagueMember.findUnique = async () => null
    await Promise.all(
      PEOPLE.flatMap((u) => [
        as(u, () => vote(req({ optionId: 'a' }), at('league:l1', 'm1'))),
        as(u, () => react(req({ emoji: '🔥' }), at('league:l1', 'm1'))),
        as(u, () => vote(req({ optionId: 'a' }), at('t1', 'p1'))),
        as(u, () => react(req({ emoji: '🔥' }), at('t1', 'p1'))),
      ]),
    )
    for (const { metadata } of [await league(), await platform()]) {
      expect(count(metadata.poll)).toBe(12)
      expect(metadata.reactions).toHaveLength(1)
      expect(metadata.reactions[0].count).toBe(12)
    }
  })

  it('nobody votes after it closes: the close is never undone by a vote in flight', async () => {
    const vote = (await import(`${R}/vote/route`)).POST
    const close = (await import(`${R}/close-poll/route`)).POST
    const at = (threadId: string, messageId: string) => ({ params: Promise.resolve({ threadId, messageId }) })
    for (const [thread, id] of [['league:l1', 'm1'], ['t1', 'p1']] as const) {
      const votes = PEOPLE.map((u) => as(u, () => vote(req({ optionId: 'a' }), at(thread, id))))
      votes.splice(6, 0, as('u0', () => close(req(), at(thread, id))))
      const saved = (await Promise.all(votes)).filter((r: Response, i) => i !== 6 && r.status === 200).length
      const { metadata } = id === 'm1' ? await league() : await platform()
      expect(metadata.poll.closed).toBe(true)
      expect(count(metadata.poll)).toBe(saved)
    }
  })
})
