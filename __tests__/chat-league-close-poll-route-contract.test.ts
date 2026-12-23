import { beforeEach, describe, expect, it, vi } from 'vitest'

const resolvePlatformUserMock = vi.fn()
const resolveLeagueAccessMock = vi.fn()
const closePollMessageMock = vi.fn()
const closeThreadMetadataPollMock = vi.fn()

const prismaMock = {
  leagueChatMessage: { findUnique: vi.fn(), update: vi.fn() },
  /* A change takes its turn on the message (lib/chat-core/messageTurn.ts): lock the row, then work. */
  $queryRaw: async () => [],
  $transaction: async (work: (tx: unknown) => unknown): Promise<unknown> => work(prismaMock),
}

vi.mock('@/lib/platform/current-user', () => ({ resolvePlatformUser: resolvePlatformUserMock }))
vi.mock('@/lib/league-access', () => ({ resolveLeagueAccess: resolveLeagueAccessMock }))
vi.mock('@/lib/platform/chat-service', () => ({
  closePollMessage: closePollMessageMock,
  closeThreadMetadataPoll: closeThreadMetadataPollMock,
}))
vi.mock('@/lib/prisma', () => ({ prisma: prismaMock }))
vi.mock('@/lib/chat-core', () => ({
  isLeagueVirtualRoom: (id: string) => id.startsWith('league:'),
  getLeagueIdFromVirtualRoom: (id: string) => id.replace(/^league:/, ''),
}))

const ROUTE = '../app/api/shared/chat/threads/[threadId]/messages/[messageId]/close-poll/route'
const ctx = { params: { threadId: 'league:l1', messageId: 'm1' } } as never
const req = new Request('http://localhost/close', { method: 'POST' }) as never

/** `LeagueChatMessage` stores its author as `userId` — there is no `senderUserId` column. */
function row(userId: string | null) {
  return {
    id: 'm1',
    leagueId: 'l1',
    userId,
    metadata: { poll: { question: 'Q', options: [{ id: 'a', text: 'x', votes: [] }] } },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  resolvePlatformUserMock.mockResolvedValue({ appUserId: 'u1' })
  resolveLeagueAccessMock.mockResolvedValue({ leagueId: 'l1', isCommissioner: false })
  prismaMock.leagueChatMessage.update.mockResolvedValue({ id: 'm1' })
})

describe('closing a league poll', () => {
  /*
   * Same gap as the vote route beside it: no league branch, so `closePollMessage`
   * looked for a PlatformChatMessage that a league poll is not. All 15 platform
   * chat threads in production are 'ai'.
   */
  it('lets the author close their own poll', async () => {
    const { POST } = await import(ROUTE)
    prismaMock.leagueChatMessage.findUnique.mockResolvedValue(row('u1'))

    const res = await POST(req, ctx)

    expect(res.status).toBe(200)
    expect(prismaMock.leagueChatMessage.update.mock.calls[0][0].data.metadata.poll.closed).toBe(true)
    expect(closePollMessageMock).not.toHaveBeenCalled()
  })

  it('lets a commissioner close somebody else\u2019s poll', async () => {
    const { POST } = await import(ROUTE)
    resolveLeagueAccessMock.mockResolvedValue({ leagueId: 'l1', isCommissioner: true })
    prismaMock.leagueChatMessage.findUnique.mockResolvedValue(row('someone-else'))

    expect((await POST(req, ctx)).status).toBe(200)
  })

  /* Reading gets you a vote; ending everyone else's says otherwise. */
  it('refuses an ordinary member closing somebody else\u2019s poll', async () => {
    const { POST } = await import(ROUTE)
    prismaMock.leagueChatMessage.findUnique.mockResolvedValue(row('someone-else'))

    const res = await POST(req, ctx)

    expect(res.status).toBe(403)
    expect(prismaMock.leagueChatMessage.update).not.toHaveBeenCalled()
  })

  it('refuses somebody with no access to the league', async () => {
    const { POST } = await import(ROUTE)
    resolveLeagueAccessMock.mockResolvedValue(null)

    expect((await POST(req, ctx)).status).toBe(403)
  })

  it('keeps the options and the rest of the metadata', async () => {
    const { POST } = await import(ROUTE)
    prismaMock.leagueChatMessage.findUnique.mockResolvedValue({
      ...row('u1'),
      metadata: {
        gif: { url: 'g' },
        poll: { question: 'Q', options: [{ id: 'a', text: 'x', votes: ['u2'] }] },
      },
    })

    await POST(req, ctx)

    const written = prismaMock.leagueChatMessage.update.mock.calls[0][0].data.metadata
    expect(written.gif).toEqual({ url: 'g' })
    expect(written.poll.options[0].votes).toEqual(['u2'])
  })

  /* Two commissioners tapping at once is not a failure worth surfacing. */
  it('is a no-op on an already closed poll', async () => {
    const { POST } = await import(ROUTE)
    prismaMock.leagueChatMessage.findUnique.mockResolvedValue({
      ...row('u1'),
      metadata: { poll: { question: 'Q', options: [{ id: 'a', text: 'x', votes: [] }], closed: true } },
    })

    expect((await POST(req, ctx)).status).toBe(200)
  })

  it('refuses a message that is not a poll', async () => {
    const { POST } = await import(ROUTE)
    prismaMock.leagueChatMessage.findUnique.mockResolvedValue({
      id: 'm1',
      leagueId: 'l1',
      userId: 'u1',
      metadata: {},
    })

    expect((await POST(req, ctx)).status).toBe(400)
  })

  it('refuses a message from another league', async () => {
    const { POST } = await import(ROUTE)
    prismaMock.leagueChatMessage.findUnique.mockResolvedValue({ ...row('u1'), leagueId: 'other' })

    expect((await POST(req, ctx)).status).toBe(404)
  })

  it('leaves the older platform poll (JSON in the message body) on its own path', async () => {
    const { POST } = await import(ROUTE)
    closeThreadMetadataPollMock.mockResolvedValue('not_a_poll')
    closePollMessageMock.mockResolvedValue(true)

    const res = await POST(req, { params: { threadId: 'thread-abc', messageId: 'm1' } } as never)

    expect(res.status).toBe(200)
    expect(closePollMessageMock).toHaveBeenCalledWith('u1', 'thread-abc', 'm1')
  })

  /* A poll sent from the drawer into a DM or huddle keeps its state in `metadata.poll` (2026-12-23). */
  describe('a poll in a DM or huddle', () => {
    const dm = { params: { threadId: 'thread-abc', messageId: 'm1' } } as never

    it('is closed where it lives, without touching the older path', async () => {
      const { POST } = await import(ROUTE)
      closeThreadMetadataPollMock.mockResolvedValue('ok')

      expect((await POST(req, dm)).status).toBe(200)
      expect(closeThreadMetadataPollMock).toHaveBeenCalledWith('u1', 'thread-abc', 'm1')
      expect(closePollMessageMock).not.toHaveBeenCalled()
    })

    it.each([
      ['forbidden', 403],
      ['not_member', 403],
      ['not_found', 404],
      ['failed', 500],
    ])('answers %s with %i and does not fall through to the older path', async (result, status) => {
      const { POST } = await import(ROUTE)
      closeThreadMetadataPollMock.mockResolvedValue(result)

      expect((await POST(req, dm)).status).toBe(status)
      expect(closePollMessageMock).not.toHaveBeenCalled()
    })
  })
})

describe('the row it reads', () => {
  it('selects the author by the column the table has (userId), not senderUserId', async () => {
    const { POST } = await import(ROUTE)
    prismaMock.leagueChatMessage.findUnique.mockResolvedValue(row('u1'))
    await POST(req, ctx)
    const select = prismaMock.leagueChatMessage.findUnique.mock.calls[0][0].select
    expect(select.userId).toBe(true)
    expect(select.senderUserId).toBeUndefined()
  })
})
