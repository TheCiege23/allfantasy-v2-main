import { describe, expect, it } from 'vitest'
import {
  applyVeteranHistory,
  historyVeteranUserIds,
  veteranUserIdsFromHistory,
} from '@/lib/zombie/whispererVeteranHistory'

/**
 * Whisperer-draw veterans come from the league's own history (2026-12-12). Until then nothing set
 * `isVeteran` except the owner's manual review, so the "veterans first" draw was a plain random draw.
 * The database-backed cases (the real draw order) are in beta-2025-combat.db.integration.test.ts.
 */

type ZL = { leagueId: string; universeId: string | null; season: number; status: string }
type Team = { leagueId: string; rosterId: string; isVeteran: boolean }

/** In-memory stand-in for the handful of delegates the module reads and writes. */
function fakeDb(input: {
  zombieLeagues: ZL[]
  rosters: Array<{ id: string; leagueId: string; platformUserId: string }>
  settings?: Record<string, unknown>
  teams?: Team[]
  ownerReview?: boolean
}) {
  const teams: Team[] = input.teams ?? []
  const audits: Array<{ eventType: string; metadata: unknown }> = []
  const db = {
    zombieLeague: {
      findMany: async ({ where }: any) =>
        input.zombieLeagues.filter((z) => z.universeId === where.universeId && z.season < where.season.lt && z.leagueId !== where.leagueId.not),
      findUnique: async ({ where }: any) => input.zombieLeagues.find((z) => z.leagueId === where.leagueId) ?? null,
    },
    league: { findUnique: async ({ where }: any) => ({ settings: input.settings?.[where.id] ?? null }) },
    roster: {
      findMany: async ({ where }: any) =>
        input.rosters.filter((r) => (typeof where.leagueId === 'string' ? r.leagueId === where.leagueId : where.leagueId.in.includes(r.leagueId))),
    },
    zombieLeagueTeam: {
      findMany: async ({ where }: any) => teams.filter((t) => t.leagueId === where.leagueId && t.isVeteran === where.isVeteran),
      updateMany: async ({ where, data }: any) => {
        for (const t of teams) if (t.leagueId === where.leagueId && where.rosterId.in.includes(t.rosterId)) t.isVeteran = data.isVeteran
        return { count: 1 }
      },
    },
    zombieAuditLog: {
      findFirst: async () => (input.ownerReview ? { id: 'review' } : null),
      create: async ({ data }: any) => { audits.push(data); return data },
    },
  }
  return { db: db as never, teams, audits }
}

const current = { id: 'zl-now', leagueId: 'now', universeId: 'U' as string | null, season: 2026 }
const team = (rosterId: string, isVeteran = false): Team => ({ leagueId: 'now', rosterId, isVeteran })
const nowRosters = [
  { id: 'r-a', leagueId: 'now', platformUserId: 'a' },
  { id: 'r-b', leagueId: 'now', platformUserId: 'b' },
  { id: 'r-c', leagueId: 'now', platformUserId: 'c' },
]

describe('veteranUserIdsFromHistory', () => {
  it('counts only completed seasons before this one', () => {
    const vets = veteranUserIdsFromHistory(['a', 'b', 'c', 'd'], 2026, [
      { leagueId: 'p1', season: 2025, status: 'complete', ownerIds: ['a', 'z'] },
      { leagueId: 'p2', season: 2025, status: 'active', ownerIds: ['b'] },
      { leagueId: 'p3', season: 2026, status: 'complete', ownerIds: ['c'] },
      { leagueId: 'p4', season: 2024, status: 'complete', ownerIds: ['d'] },
    ])
    expect([...vets].sort()).toEqual(['a', 'd'])
  })
})

describe('applyVeteranHistory', () => {
  it('marks managers who finished an earlier season in the same universe, and records why', async () => {
    const f = fakeDb({
      zombieLeagues: [
        { leagueId: 'old-top', universeId: 'U', season: 2025, status: 'complete' },
        { leagueId: 'old-unfinished', universeId: 'U', season: 2025, status: 'paused' },
        { leagueId: 'other-universe', universeId: 'V', season: 2025, status: 'complete' },
      ],
      rosters: [
        ...nowRosters,
        { id: 'x1', leagueId: 'old-top', platformUserId: 'a' },
        { id: 'x2', leagueId: 'old-unfinished', platformUserId: 'b' },
        { id: 'x3', leagueId: 'other-universe', platformUserId: 'c' },
      ],
      teams: [team('r-a'), team('r-b'), team('r-c')],
    })
    const result = await applyVeteranHistory(f.db, current)
    expect(result).toEqual({ applied: true, veteranUserIds: ['a'], priorLeagueIds: ['old-top'] })
    expect(f.teams.filter((t) => t.isVeteran).map((t) => t.rosterId)).toEqual(['r-a'])
    expect(f.audits).toEqual([expect.objectContaining({ eventType: 'whisperer_veteran_history', zombieLeagueId: 'zl-now' })])
  })

  it('follows a standalone league back through its renewals, stopping on a loop', async () => {
    const f = fakeDb({
      zombieLeagues: [
        { leagueId: 'y2025', universeId: null, season: 2025, status: 'complete' },
        { leagueId: 'y2024', universeId: null, season: 2024, status: 'complete' },
      ],
      rosters: [...nowRosters, { id: 'x1', leagueId: 'y2025', platformUserId: 'b' }, { id: 'x2', leagueId: 'y2024', platformUserId: 'c' }],
      settings: {
        now: { zombie_renewal: { previousLeagueId: 'y2025' } },
        y2025: { zombie_renewal: { previousLeagueId: 'y2024' } },
        y2024: { zombie_renewal: { previousLeagueId: 'y2025' } },
      },
      teams: [team('r-a'), team('r-b'), team('r-c')],
    })
    await applyVeteranHistory(f.db, { ...current, universeId: null })
    expect(f.teams.filter((t) => t.isVeteran).map((t) => t.rosterId)).toEqual(['r-b', 'r-c'])
  })

  it('leaves the owner\'s own review alone', async () => {
    const f = fakeDb({
      zombieLeagues: [{ leagueId: 'old', universeId: 'U', season: 2025, status: 'complete' }],
      rosters: [...nowRosters, { id: 'x1', leagueId: 'old', platformUserId: 'a' }],
      teams: [team('r-a'), team('r-b', true), team('r-c')],
      ownerReview: true,
    })
    expect(await applyVeteranHistory(f.db, current)).toEqual({ applied: false, reason: 'owner_review' })
    expect(f.teams.filter((t) => t.isVeteran).map((t) => t.rosterId)).toEqual(['r-b'])
    expect(f.audits).toEqual([])
  })

  it('only adds veterans: a team already marked stays marked', async () => {
    const f = fakeDb({ zombieLeagues: [], rosters: nowRosters, teams: [team('r-a'), team('r-b', true), team('r-c')] })
    await applyVeteranHistory(f.db, current)
    expect(f.teams.filter((t) => t.isVeteran).map((t) => t.rosterId)).toEqual(['r-b'])
    // …and the preview the owner sees includes it.
    expect([...(await historyVeteranUserIds(f.db, current)).veteranUserIds]).toEqual(['b'])
  })

  it('a first season has no veterans', async () => {
    const f = fakeDb({ zombieLeagues: [], rosters: nowRosters, teams: [team('r-a'), team('r-b'), team('r-c')] })
    expect(await applyVeteranHistory(f.db, { ...current, universeId: null })).toEqual({ applied: true, veteranUserIds: [], priorLeagueIds: [] })
    expect(f.teams.some((t) => t.isVeteran)).toBe(false)
  })
})
