/**
 * The playoff scorer tells a round's story the moment it seals it (lib/redraft/playoffStoryline.ts), and a story
 * can never fail the scores. Before this, a playoff round and the title game had no story at all.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import { scoreActivePlayoffRound } from '@/lib/playoff-runtime/playoffRoundScoring'

type AnyArgs = Record<string, any>

const matchup = (id: string, over: AnyArgs = {}) => ({
  id, homeRosterId: `${id}-home`, awayRosterId: `${id}-away`, homeScore: null, awayScore: null, winnerRosterId: null,
  status: 'scheduled', metadata: { bracketType: 'championship' }, ...over,
})

function run(opts: { sealed: boolean; rounds?: AnyArgs[]; publish?: (...args: any[]) => Promise<unknown> }) {
  const updates: AnyArgs[] = []
  const db = {
    redraftSeason: {
      findFirst: vi.fn(async () => ({ id: 's1', leagueId: 'L1', season: 2026, status: 'playoffs', currentWeek: 15, playoffStartWeek: 15 })),
      update: vi.fn(async (args: AnyArgs) => args),
    },
    redraftPlayoffRound: { findMany: vi.fn(async () => opts.rounds ?? [{ roundNumber: 1, status: 'active', matchups: [matchup('m1')] }]) },
    league: { findFirst: vi.fn(async () => ({ playoffWeeksPerRound: 1 })) },
    redraftPlayoffMatchup: { update: vi.fn(async (args: AnyArgs) => { updates.push(args); return args }) },
  }
  const publish = vi.fn(opts.publish ?? (async () => undefined))
  const result = scoreActivePlayoffRound(
    { seasonId: 's1', calendarWeek: 15 },
    {
      prisma: db as never,
      finalizeWeek: (async () => ({ finalized: opts.sealed, alreadyFinal: false, refusal: opts.sealed ? null : 'games_not_final' })) as never,
      scoreRoster: (async (args: AnyArgs) => ({ rosterId: args.rosterId, points: args.rosterId.endsWith('home') ? 120 : 100, allFinal: true })) as never,
      publishRoundStory: publish,
    },
  )
  return { result, publish, updates, db }
}

describe('the round story hook in the playoff scorer', () => {
  it('a round whose scores were just sealed is told, and not posted to chat through a database the caller supplied', async () => {
    const r = run({ sealed: true })
    expect((await r.result).outcome).toBe('scored')
    expect(r.publish).toHaveBeenCalledTimes(1)
    expect(r.publish).toHaveBeenCalledWith(r.db, 's1', 1, { onlyIfMissing: false, postToChat: false })
  })

  it('a round still being played is not told', async () => {
    const r = run({ sealed: false })
    expect((await r.result).outcome).toBe('live')
    expect(r.publish).not.toHaveBeenCalled()
  })

  it('a round waiting on the roller only fills in a missing story', async () => {
    const r = run({ sealed: true, rounds: [{ roundNumber: 2, status: 'active', matchups: [matchup('f1', { homeScore: 120, awayScore: 100, status: 'final' })] }] })
    expect((await r.result).outcome).toBe('already_scored')
    expect(r.publish).toHaveBeenCalledWith(r.db, 's1', 2, { onlyIfMissing: true, postToChat: false })
  })

  it('a story that throws does not fail the round: the scores are written and the result is returned', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const r = run({ sealed: true, publish: async () => { throw new Error('story failed') } })
    const out = await r.result
    expect(out).toMatchObject({ outcome: 'scored', matchupsScored: 1 })
    expect(r.updates[0].data).toMatchObject({ homeScore: 120, awayScore: 100, status: 'final' })
    expect(error).toHaveBeenCalledTimes(1)
    error.mockRestore()
  })
})
