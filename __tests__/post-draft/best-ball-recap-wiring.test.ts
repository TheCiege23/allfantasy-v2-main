/**
 * Best ball audit item H, the wiring: the recap service hands each team's picks to the best ball notes and carries them
 * in its sections only for a best ball league, and the saved recap's summary (Draft tab, League page, league chat)
 * carries the league line.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  bestBall: null as null | { headline: string; teams: unknown[] },
  loader: vi.fn(),
  create: vi.fn(async (args: { data: Record<string, unknown> }) => ({ id: 'new', title: 'T', summary: args.data.summary })),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/post-draft/PostDraftAutomationService', () => ({
  buildPostDraftSummary: vi.fn(async () => ({
    leagueId: 'L1', leagueName: 'Ballers', sport: 'NFL', draftType: 'snake', rounds: 2, teamCount: 2, pickCount: 4,
    byPosition: { QB: 2, WR: 2 },
    teamResults: [
      { rosterId: 'r1', displayName: 'Gridiron Gang', slot: 1, pickCount: 2, picks: [{ playerName: 'Pat Arrow', position: 'QB', team: 'KC', overall: 1 }, { playerName: 'Rae Rice', position: 'WR', team: 'KC', overall: 4 }] },
      { rosterId: 'r2', displayName: 'Bench Mob', slot: 2, pickCount: 2, picks: [{ playerName: 'Solo Q', position: 'QB', team: 'BUF', overall: 2 }, { playerName: 'Wr A', position: 'WR', team: 'CHI', overall: 3 }] },
    ],
  })),
}))
vi.mock('@/lib/post-draft-manager-ranking', () => ({ getDraftResults: vi.fn(async () => null) }))
vi.mock('@/lib/post-draft/bestBallRecapLoader', () => ({
  bestBallRecapForLeague: (...args: unknown[]) => {
    h.loader(...args)
    return Promise.resolve(h.bestBall)
  },
}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    draftRecap: { findFirst: vi.fn(async () => null), create: h.create, update: vi.fn() },
    draftSession: { findFirst: vi.fn(async () => ({ id: 'ds1' })) },
    league: { findUnique: vi.fn(async () => ({ userId: 'owner1' })) },
  },
}))
vi.mock('@/lib/league-chat/LeagueChatMessageService', () => ({ createLeagueChatMessage: vi.fn(async () => ({ id: 'm1' })) }))

import { buildDeterministicPostDraftRecap } from '@/lib/post-draft/PostDraftRecapService'
import { generateDraftRecapArtifact } from '@/lib/league/format-artifact-service'

const HEADLINE = 'Best ball: 1 of 2 teams finished short of a depth target, most often QB. 1 of 2 drafted a QB stack.'

beforeEach(() => {
  h.bestBall = null
  h.loader.mockClear()
  h.create.mockClear()
})

describe('the recap service', () => {
  it('hands every team its own picks (name, position, club)', async () => {
    await buildDeterministicPostDraftRecap('L1')
    expect(h.loader).toHaveBeenCalledWith('L1', [
      { rosterId: 'r1', displayName: 'Gridiron Gang', picks: [{ playerName: 'Pat Arrow', position: 'QB', team: 'KC' }, { playerName: 'Rae Rice', position: 'WR', team: 'KC' }] },
      { rosterId: 'r2', displayName: 'Bench Mob', picks: [{ playerName: 'Solo Q', position: 'QB', team: 'BUF' }, { playerName: 'Wr A', position: 'WR', team: 'CHI' }] },
    ])
  })

  it('carries the best ball notes for a best ball league, and no key at all for any other', async () => {
    expect('bestBallRecap' in (await buildDeterministicPostDraftRecap('L1'))!.sections).toBe(false)
    h.bestBall = { headline: HEADLINE, teams: [] }
    expect((await buildDeterministicPostDraftRecap('L1'))!.sections.bestBallRecap).toEqual({ headline: HEADLINE, teams: [] })
  })
})

describe('the saved recap', () => {
  it('🛑 a best ball league’s summary carries the league line, between the draft’s shape and its value', async () => {
    h.bestBall = { headline: HEADLINE, teams: [] }
    await generateDraftRecapArtifact('L1')
    const summary = String(h.create.mock.calls[0]![0].data.summary)
    expect(summary).toMatch(/^Ballers completed a 2-round /)
    expect(summary).toContain(` ${HEADLINE} `)
    expect(summary.endsWith('Value/reach outcomes were stable with no extreme ADP outliers.')).toBe(true)
  })

  it('a redraft league’s summary reads as before', async () => {
    await generateDraftRecapArtifact('L1')
    expect(String(h.create.mock.calls[0]![0].data.summary)).not.toMatch(/Best ball/)
  })
})
