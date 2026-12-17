import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * A chop announcement is authored by the league owner — `LeagueChatMessage.userId` must be a real
 * user and there is no system user — so it must be TAGGED as a host announcement. As a plain `text`
 * message it read as the owner typing "Bravo has been chopped".
 */

const create = vi.hoisted(() => vi.fn())
vi.mock('@/lib/league-chat/LeagueChatMessageService', () => ({ createLeagueChatMessage: create }))

import { postChopToLeagueChat } from '@/lib/guillotine/guillotineChat'

beforeEach(() => create.mockReset().mockResolvedValue({ id: 'msg-1' }))

describe('postChopToLeagueChat', () => {
  it('posts as a host announcement, never as the owner typing', async () => {
    await postChopToLeagueChat({
      leagueId: 'L1',
      weekOrPeriod: 3,
      choppedRosterIds: ['R-b'],
      displayNames: { 'R-b': 'Bravo' },
      userId: 'owner-1',
    })
    expect(create).toHaveBeenCalledWith(
      'L1',
      'owner-1',
      'Week 3 — Bravo has been chopped. Their roster has been released to waivers.',
      {
        type: 'host_announcement',
        idempotencyKey: 'guillotine-chop-post:L1:na:w3:R-b',
        metadata: expect.objectContaining({
          senderIsHost: true,
          guillotineChop: true,
          weekOrPeriod: 3,
          choppedRosterIds: ['R-b'],
        }),
      },
    )
  })

  /* Guilly audit, 2026-12-15: an auction league's post sent everyone to a waiver run that would never hold them. */
  it('🛑 says how the players can be had when it is not a waiver run', async () => {
    const post = (claim: Parameters<typeof postChopToLeagueChat>[0]['claim']) =>
      postChopToLeagueChat({ leagueId: 'L1', weekOrPeriod: 3, choppedRosterIds: ['R-b'], displayNames: { 'R-b': 'Bravo' }, userId: 'owner-1', claim })
    create.mockClear()
    await post({ kind: 'auction', startDelayMinutes: 30 })
    await post({ kind: 'free_agents' })
    await post({ kind: 'bye_day', awardAt: new Date('2026-12-15T12:00:00Z') })
    await post({ kind: 'waivers' })
    expect(create.mock.calls.map((c) => String(c[2]).replace('Week 3 — Bravo has been chopped. ', ''))).toEqual([
      'Their players go up in a live auction, starting in about 30 minutes.',
      'Their players are free agents now.',
      'You can put in claims on their players until Tuesday at 7 AM ET.',
      'Their roster has been released to waivers.',
    ])
  })

  it('names every team when more than one is chopped', async () => {
    await postChopToLeagueChat({
      leagueId: 'L1',
      weekOrPeriod: 9,
      choppedRosterIds: ['R-b', 'R-c'],
      displayNames: { 'R-b': 'Bravo', 'R-c': 'Charlie' },
      userId: 'owner-1',
    })
    expect(create.mock.calls[0]![2]).toBe('Week 9 — Chopped: Bravo, Charlie. Their rosters have been released to waivers.')
  })

  it('names the margin and links the Chop page when the engine passes the line', async () => {
    await postChopToLeagueChat({
      leagueId: 'L1',
      weekOrPeriod: 5,
      season: 2026,
      choppedRosterIds: ['R-b'],
      displayNames: { 'R-b': 'Bravo' },
      userId: 'owner-1',
      line: { margin: 3.45, survivorName: 'Charlie' },
    })
    expect(create.mock.calls[0]![2]).toBe('Week 5 — Bravo has been chopped, 3.5 points behind Charlie. Their roster has been released to waivers.')
    expect(create.mock.calls[0]![3].metadata).toMatchObject({ chopMargin: 3.5, chopLineTeam: 'Charlie', chopPageHref: '/league/L1?tab=guillotine' })
  })

  it('🛑 one post per chop: the same chop twice writes under the same message id, so the second is a no-op', async () => {
    const args = { leagueId: 'L1', weekOrPeriod: 5, season: 2026, choppedRosterIds: ['R-c', 'R-b'], displayNames: {}, userId: 'owner-1' }
    await postChopToLeagueChat(args)
    await postChopToLeagueChat({ ...args, choppedRosterIds: ['R-b', 'R-c'] })
    const keys = create.mock.calls.map((c) => c[3].idempotencyKey)
    expect(keys[0]).toBe('guillotine-chop-post:L1:2026:w5:R-b,R-c')
    expect(keys[1]).toBe(keys[0])
    // A different chop of the same week (undone and re-run on another team) is its own post.
    await postChopToLeagueChat({ ...args, choppedRosterIds: ['R-d'] })
    expect(create.mock.calls[2]![3].idempotencyKey).not.toBe(keys[0])
  })
})
