/**
 * Best ball gets its own AF ADP board (owner, 2026-12-04: best ball audit section 4, "split it").
 *
 * A league created as best ball stores `leagueType: 'best_ball'` and `bestBallMode: true` with no variant, so the ADP
 * key read it as `redraft`; an import carries the provider's flag in `settings` and read as `redraft` or `dynasty`.
 * Best ball has no kickers or defenses and a deeper bench, so its picks pulled the redraft board toward best ball and
 * the best ball room read redraft numbers.
 *
 * Pins: the key for every best ball signal, that NO other league's key moves (so no existing board loses its rows),
 * that the AllFantasy writer, the league reader and the imported-draft writer land on the same best ball hash, and that
 * every production caller passes the two new fields.
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockDraftPickFindMany = vi.hoisted(() => vi.fn().mockResolvedValue([] as unknown[]))
const mockAdpUpsert = vi.hoisted(() => vi.fn().mockResolvedValue({}))
const mockAdpFindMany = vi.hoisted(() => vi.fn().mockResolvedValue([] as unknown[]))
const mockDraftFactFindMany = vi.hoisted(() => vi.fn().mockResolvedValue([] as unknown[]))
const mockLeagueFindMany = vi.hoisted(() => vi.fn().mockResolvedValue([] as unknown[]))
const mockLeagueFindUnique = vi.hoisted(() => vi.fn().mockResolvedValue(null))
const mockIdentityFindMany = vi.hoisted(() => vi.fn().mockResolvedValue([] as unknown[]))
const mockSportsPlayerFindMany = vi.hoisted(() => vi.fn().mockResolvedValue([] as unknown[]))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    draftPick: { findMany: mockDraftPickFindMany },
    allFantasyAdpSnapshot: { upsert: mockAdpUpsert, findMany: mockAdpFindMany },
    draftFact: { findMany: mockDraftFactFindMany },
    league: { findMany: mockLeagueFindMany, findUnique: mockLeagueFindUnique },
    playerIdentityMap: { findMany: mockIdentityFindMany },
    sportsPlayer: { findMany: mockSportsPlayerFindMany },
  },
}))

import { buildDraftContext, type DraftContextLeague } from '@/lib/adp/draftContextKey'
import { buildContextHash } from '@/lib/adp/computeAllFantasyAdp'
import { recomputeAllFantasyAdp } from '@/lib/adp/recomputeAllFantasyAdp'
import { readAllFantasyAdpForLeague } from '@/lib/adp/readSnapshotForLeague'
import { collectDraftFactSamples } from '@/lib/adp/draftFactSamples'

const league = (over: Partial<DraftContextLeague> = {}): DraftContextLeague => ({
  sport: 'NFL',
  season: 2026,
  scoring: 'ppr',
  isDynasty: false,
  leagueVariant: null,
  leagueSize: 12,
  settings: null,
  bestBallMode: null,
  leagueType: null,
  ...over,
})
const typeOf = (over: Partial<DraftContextLeague>, session: { draftType: string; teamCount: number; playerPool?: string } = { draftType: 'snake', teamCount: 12 }) =>
  buildDraftContext({ league: league(over), session }).leagueType

describe('the best ball board key', () => {
  it('a league created as best ball (leagueType column + bestBallMode, no variant) is best_ball, not redraft', () => {
    expect(typeOf({ leagueType: 'best_ball', bestBallMode: true })).toBe('best_ball')
  })

  it('either column alone is enough', () => {
    expect(typeOf({ bestBallMode: true })).toBe('best_ball')
    expect(typeOf({ leagueType: 'best_ball' })).toBe('best_ball')
  })

  it('an import flagged in settings (Sleeper best_ball: 1) is best_ball', () => {
    expect(typeOf({ settings: { best_ball: 1 } })).toBe('best_ball')
  })

  it('dynasty best ball has its own board, apart from dynasty and from redraft best ball', () => {
    expect(typeOf({ isDynasty: true, settings: { best_ball: 1 } })).toBe('dynasty:best_ball')
  })

  it('a variant keeps its name and gains best_ball', () => {
    expect(typeOf({ leagueVariant: 'idp', bestBallMode: true })).toBe('idp:best_ball')
  })

  it('a league whose variant already says best ball keeps the key it always had', () => {
    expect(typeOf({ leagueVariant: 'best_ball' })).toBe('best_ball')
    expect(typeOf({ leagueVariant: 'best_ball', bestBallMode: true })).toBe('best_ball')
  })

  it('a rookie draft stays on the rookie board', () => {
    expect(typeOf({ isDynasty: true, bestBallMode: true }, { draftType: 'snake', teamCount: 12, playerPool: 'rookies_only' })).toBe('dynasty:rookie')
  })

  it('🛑 no other league moves: redraft, dynasty, a variant, superflex — the exact tuple they always hashed', () => {
    const tuple = (leagueType: string, rosterFormat = 'standard') => ({
      sport: 'NFL', leagueType, draftType: 'snake', scoringFormat: 'ppr', rosterFormat, teamCount: 12, season: '2026',
    })
    expect(buildDraftContext({ league: league(), session: { draftType: 'snake', teamCount: 12 } })).toEqual(tuple('redraft'))
    expect(buildDraftContext({ league: league({ isDynasty: true, leagueType: 'dynasty', bestBallMode: false }), session: { draftType: 'snake', teamCount: 12 } })).toEqual(tuple('dynasty'))
    expect(buildDraftContext({ league: league({ leagueVariant: 'guillotine', leagueType: 'guillotine' }), session: { draftType: 'snake', teamCount: 12 } })).toEqual(tuple('guillotine'))
    expect(
      buildDraftContext({ league: league({ settings: { roster_positions: ['QB', 'SUPER_FLEX'] } }), session: { draftType: 'snake', teamCount: 12 } }),
    ).toEqual(tuple('redraft', 'superflex'))
    // And a best ball league does NOT land on the redraft hash.
    const redraft = buildContextHash(tuple('redraft'))
    expect(buildContextHash(buildDraftContext({ league: league({ bestBallMode: true }), session: { draftType: 'snake', teamCount: 12 } }))).not.toBe(redraft)
  })
})

/* A best ball league created in AllFantasy: the concept column and the mode column, no variant. */
const BB_LEAGUE = {
  sport: 'NFL',
  season: 2026,
  scoring: 'ppr',
  isDynasty: false,
  leagueVariant: null,
  leagueSize: 12,
  settings: {},
  bestBallMode: true,
  leagueType: 'best_ball',
  draftSessions: [{ draftType: 'snake', teamCount: 12 }],
}
const BB_PICK = {
  playerName: 'Ja’Marr Chase', position: 'WR', overall: 2, round: 1, roundPick: 2, pickedAt: null, source: 'live', assetType: 'player', pickMetadata: null,
  session: {
    sessionKind: 'live', status: 'completed', teamCount: 12, draftType: 'snake', sportType: null,
    league: { sport: 'NFL', season: 2026, scoring: 'ppr', isDynasty: false, leagueVariant: null, settings: {}, bestBallMode: true, leagueType: 'best_ball' },
  },
}
const BEST_BALL_HASH = buildContextHash({
  sport: 'NFL', leagueType: 'best_ball', draftType: 'snake', scoringFormat: 'ppr', rosterFormat: 'standard', teamCount: 12, season: '2026',
})

describe('writer and reader agree on the best ball board', () => {
  beforeEach(() => {
    mockDraftPickFindMany.mockReset().mockResolvedValue([BB_PICK])
    mockAdpUpsert.mockReset().mockResolvedValue({})
    mockAdpFindMany.mockReset().mockResolvedValue([])
    mockLeagueFindUnique.mockReset().mockResolvedValue(BB_LEAGUE)
  })

  it('the AllFantasy recompute writes the best ball hash, and the league reader queries that same hash', async () => {
    await recomputeAllFantasyAdp({ sport: 'NFL', apply: true })
    const written = String(mockAdpUpsert.mock.calls[0]?.[0]?.create?.contextHash ?? '')
    mockAdpFindMany.mockClear()
    await readAllFantasyAdpForLeague('lg1')
    const queried = String(mockAdpFindMany.mock.calls[0]?.[0]?.where?.contextHash ?? '')
    expect(written).toBe(BEST_BALL_HASH)
    expect(queried).toBe(BEST_BALL_HASH)
  })

  it('both sides ask the database for the two best ball columns', async () => {
    await recomputeAllFantasyAdp({ sport: 'NFL', apply: true })
    const pickSelect = mockDraftPickFindMany.mock.calls[0]?.[0]?.select?.session?.select?.league?.select ?? {}
    expect(pickSelect).toMatchObject({ bestBallMode: true, leagueType: true })
    await readAllFantasyAdpForLeague('lg1')
    expect(mockLeagueFindUnique.mock.calls[0]?.[0]?.select).toMatchObject({ bestBallMode: true, leagueType: true })
  })
})

describe('imported best ball drafts', () => {
  beforeEach(() => {
    const facts = Array.from({ length: 8 * 18 }, (_, i) => ({
      leagueId: 'imp1', season: 2025, round: Math.floor(i / 8) + 1, pickNumber: i + 1, playerId: `sleeper-${(i % 8) + 1}`,
    }))
    mockDraftFactFindMany.mockReset().mockResolvedValue(facts)
    mockLeagueFindMany.mockReset().mockResolvedValue([
      { id: 'imp1', scoring: 'ppr', isDynasty: false, leagueVariant: null, platform: 'sleeper', settings: { best_ball: 1 }, bestBallMode: null, leagueType: 'redraft' },
    ])
    mockIdentityFindMany.mockReset().mockResolvedValue(
      Array.from({ length: 8 }, (_, i) => ({ sleeperId: `sleeper-${i + 1}`, canonicalName: `Player ${i + 1}`, position: 'WR' })),
    )
    mockSportsPlayerFindMany.mockReset().mockResolvedValue([])
  })

  it('a Sleeper best ball league’s draft is filed on the best ball board', async () => {
    const { picks } = await collectDraftFactSamples({ sport: 'NFL' })
    expect(picks.length).toBeGreaterThan(0)
    expect(picks[0]!.context.leagueType).toBe('best_ball')
    expect(mockLeagueFindMany.mock.calls[0]?.[0]?.select).toMatchObject({ bestBallMode: true, leagueType: true })
  })
})

describe('every production caller passes the best ball columns', () => {
  const ROOT = resolve(__dirname, '../..')
  const CALLERS = [
    'lib/adp/readSnapshotForLeague.ts',
    'lib/adp/recomputeAllFantasyAdp.ts',
    'lib/adp/draftFactSamples.ts',
    'lib/draft-room/getResolvedDraftPoolForLeague.ts',
    'lib/mock-draft/mockPoolAfAdp.ts',
    'scripts/audit-allfantasy-adp-readiness.ts',
  ]

  it('each `buildDraftContext({` call names bestBallMode and leagueType', () => {
    let calls = 0
    for (const file of CALLERS) {
      const src = readFileSync(join(ROOT, file), 'utf8')
      const starts = [...src.matchAll(/buildDraftContext\(\{/g)].map((m) => m.index ?? 0)
      expect(starts.length, file).toBeGreaterThan(0)
      for (const start of starts) {
        calls += 1
        // Up to the call's own `session:` field (not `row.session.sportType` inside league).
        const rest = src.slice(start)
        const block = rest.slice(0, rest.search(/\n\s*session:/))
        expect(block, file).toMatch(/bestBallMode:/)
        expect(block, file).toMatch(/\bleagueType:/)
      }
    }
    expect(calls).toBeGreaterThanOrEqual(7)
  })

  it('the draft room pool selects them from the league', () => {
    const src = readFileSync(join(ROOT, 'lib/draft-room/getResolvedDraftPoolForLeague.ts'), 'utf8')
    const select = src.slice(src.indexOf('prisma.league.findUnique({'), src.indexOf('leagueSettings: { select: { draftType: true } }'))
    expect(select).toMatch(/bestBallMode: true/)
    expect(select).toMatch(/leagueType: true/)
  })
})
