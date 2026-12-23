// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * Two people vote on one poll at the same moment, and both votes count (2026-12-23).
 *
 * The votes live inside the message, so a vote is read, change, write it all back; two at once kept
 * one. The database here is a stand-in that behaves like Postgres in the two ways that matter: every
 * query takes a moment, and `SELECT … FOR UPDATE` waits for whoever holds that row. The first test
 * proves it can lose a vote, or the rest would prove nothing. poll-vote-race.db.test.ts asks the same
 * of a real one.
 */

const db = vi.hoisted(() => {
  const rows = new Map<string, any>()
  const held = new Map<string, Promise<void>>()
  const moment = () => new Promise<void>((r) => setTimeout(r, 1))
  const table = () => ({
    async findUnique({ where }: any) {
      await moment()
      return structuredClone(rows.get(where.id) ?? null)
    },
    async findFirst({ where }: any) {
      await moment()
      return structuredClone(rows.get(where.id) ?? null)
    },
    async update({ where, data }: any) {
      await moment()
      rows.set(where.id, { ...rows.get(where.id), ...structuredClone(data) })
      return structuredClone(rows.get(where.id))
    },
  })
  const tables = {
    leagueChatMessage: table(),
    platformChatMessage: table(),
    bracketLeagueMessage: table(),
    platformChatThreadMember: { findFirst: async () => ({ id: 'member' }) },
    bracketLeagueMember: { findUnique: async (q: any) => (q.where.leagueId_userId.leagueId === 'pool' ? { id: 'member' } : null) },
  }
  const prisma = {
    ...tables,
    async $transaction(work: (tx: unknown) => Promise<unknown>) {
      const release: Array<() => void> = []
      const tx = {
        ...tables,
        async $queryRaw(sql: TemplateStringsArray, id: string) {
          if (!/FOR UPDATE\s*$/.test(sql.join('?'))) throw new Error('not a row lock')
          const before = held.get(id)
          let done = () => {}
          held.set(id, new Promise<void>((r) => (done = r)).then(() => before))
          release.push(done)
          await before
          await moment()
          return [{ id }]
        },
      }
      try {
        return await work(tx)
      } finally {
        release.forEach((r) => r())
      }
    },
  }
  return { rows, prisma }
})

const user = vi.hoisted(() => ({ store: null as any }))
vi.mock('@/lib/prisma', () => ({ prisma: db.prisma }))
vi.mock('@/lib/platform/current-user', async () => {
  const { AsyncLocalStorage } = await import('node:async_hooks')
  user.store = new AsyncLocalStorage<string>()
  return { resolvePlatformUser: async () => ({ appUserId: user.store.getStore() }) }
})
vi.mock('@/lib/league-access', () => ({ resolveLeagueAccess: async () => ({ leagueId: 'l1', isCommissioner: true }) }))
vi.mock('@/lib/live-draft-engine/auth', () => ({ canAccessLeagueDraft: async () => true }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next-auth', () => ({ getServerSession: async () => ({ user: { id: user.store.getStore() } }) }))

import '@/lib/platform/current-user'
import { POST as vote } from '@/app/api/shared/chat/threads/[threadId]/messages/[messageId]/vote/route'
import { POST as close } from '@/app/api/shared/chat/threads/[threadId]/messages/[messageId]/close-poll/route'
import { POST as react } from '@/app/api/shared/chat/threads/[threadId]/messages/[messageId]/reactions/route'
import { PATCH as edit } from '@/app/api/shared/chat/threads/[threadId]/messages/[messageId]/route'
import { POST as draftVote } from '@/app/api/leagues/[leagueId]/draft/chat/poll-vote/route'
import { POST as poolVote } from '@/app/api/bracket/leagues/[leagueId]/chat/vote/route'
import { votePollMessage } from '@/lib/platform/chat-service'

const PEOPLE = Array.from({ length: 12 }, (_, i) => `u${i}`)
const as = <T,>(who: string, fn: () => Promise<T>): Promise<T> => user.store.run(who, fn)
const req = (body: unknown = {}) =>
  new Request('http://x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) as never
const at = (threadId: string, messageId: string) => ({ params: Promise.resolve({ threadId, messageId }) })
const votesIn = (id: string): string[] => db.rows.get(id).metadata.poll.options.flatMap((o: any) => o.votes)

beforeEach(() => {
  const poll = () => ({ question: 'Q', options: [{ id: 'a', text: 'A', votes: [] }, { id: 'b', text: 'B', votes: [] }] })
  db.rows.clear()
  db.rows.set('m1', { id: 'm1', leagueId: 'l1', userId: 'u0', type: 'poll', message: 'Q', metadata: { poll: poll(), options: ['A', 'B'] } })
  db.rows.set('p1', { id: 'p1', threadId: 't1', senderUserId: 'u0', metadata: { poll: poll() }, body: JSON.stringify({ question: 'Q', options: ['A', 'B'] }) })
  db.rows.set('b1', { id: 'b1', leagueId: 'pool', type: 'poll', metadata: { options: ['A', 'B'] } })
})

describe('everybody votes at once', () => {
  it('(the stand-in database really does lose a vote without a turn)', async () => {
    const careless = async (who: string) => {
      const row = await db.prisma.leagueChatMessage.findUnique({ where: { id: 'm1' } })
      row.metadata.poll.options[0].votes.push(who)
      await db.prisma.leagueChatMessage.update({ where: { id: 'm1' }, data: { metadata: row.metadata } })
    }
    await Promise.all(PEOPLE.map(careless))
    expect(votesIn('m1').length).toBeLessThan(12)
  })

  it.each([['League chat', 'league:l1', 'm1'], ['a DM or huddle', 't1', 'p1']])('%s keeps every vote', async (_name, thread, id) => {
    const res = await Promise.all(PEOPLE.map((u, i) => as(u, () => vote(req({ optionId: i % 2 ? 'a' : 'b' }), at(thread, id)))))
    expect(res.map((r) => r.status)).toEqual(PEOPLE.map(() => 200))
    expect(votesIn(id).sort()).toEqual([...PEOPLE].sort())
  })

  it('the older DM poll, the draft room and a bracket pool do too', async () => {
    await Promise.all(
      PEOPLE.flatMap((u, i) => [
        votePollMessage(u, 't1', 'p1', i % 2),
        as(u, () => draftVote(req({ messageId: 'm1', optionIndex: i % 2 }), { params: Promise.resolve({ leagueId: 'l1' }) })),
        as(u, () => poolVote(req({ messageId: 'b1', optionIndex: i % 2 }), { params: Promise.resolve({ leagueId: 'pool' }) })),
      ]),
    )
    for (const votes of [JSON.parse(db.rows.get('p1').body).votes, db.rows.get('m1').metadata.votes, db.rows.get('b1').metadata.votes]) {
      expect(Object.values(votes).flat().sort()).toEqual([...PEOPLE].sort())
    }
  })

  it.each([['League chat', 'league:l1', 'm1'], ['a DM or huddle', 't1', 'p1']])(
    '%s: a reaction, an edit or closing the poll never costs a vote',
    async (_name, thread, id) => {
      const others = PEOPLE.slice(0, 6)
      const later = (ms: number) => new Promise((r) => setTimeout(r, ms))
      const res = await Promise.all([
        // Half vote before the poll closes and half while it is closing.
        ...others.map((u, i) =>
          as(u, async () => {
            if (i > 2) await later(14)
            return vote(req({ optionId: 'a' }), at(thread, id))
          }),
        ),
        ...others.map((u) => as(u, () => react(req({ emoji: '🔥' }), at(thread, id)))),
        as('u0', () => edit(req({ body: 'New question' }), at(thread, id))),
        as('u0', async () => {
          await later(12)
          return close(req(), at(thread, id))
        }),
      ])
      const counted = res.slice(0, 6).filter((r) => r.status === 200).length
      expect(counted).toBeGreaterThan(0)
      expect(votesIn(id)).toHaveLength(counted)
      const { metadata } = db.rows.get(id)
      expect(metadata.reactions).toEqual([{ emoji: '🔥', count: 6, userIds: expect.arrayContaining(others) }])
      expect(metadata.editedByUserId).toBe('u0')
      expect(metadata.poll.closed).toBe(true)
    },
  )
})
