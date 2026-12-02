/**
 * POST /api/leagues/[leagueId]/dynasty-projections with caller-supplied `teamInputs` (2026-11-30).
 * Before: each input kept its own `leagueId` and was SAVED by default, and the save upserts on
 * leagueId + teamId — so any member of league L1 could write projections into another league's rows,
 * or store invented numbers every L1 member then reads. No screen sends these inputs.
 */
import { describe, expect, it, vi } from 'vitest'

const calls = vi.hoisted(() => [] as Array<{ input: { leagueId: string; teamId: string }; options: { persist?: boolean } }>)
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/api/require-league-access', () => ({ requireLeagueApiAccess: vi.fn(async () => ({ ok: true })) }))
vi.mock('@/lib/dynasty-engine/DynastyQueryService', () => ({ getDynastyProjectionsForLeague: vi.fn(async () => []) }))
vi.mock('@/lib/dynasty-engine/DynastyProjectionGenerator', () => ({
  generateDynastyProjection: vi.fn(async (input: { leagueId: string; teamId: string }, options: { persist?: boolean }) => {
    calls.push({ input, options })
    return { projectionId: 'p', teamId: input.teamId, leagueId: input.leagueId, rosterStrength3Year: 1, createdAt: new Date().toISOString() }
  }),
}))

import { POST } from '@/app/api/leagues/[leagueId]/dynasty-projections/handler'

const ctx = { params: Promise.resolve({ leagueId: 'L1' }) }
const post = (body: unknown) =>
  POST(new Request('http://x/api/leagues/L1/dynasty-projections', { method: 'POST', body: JSON.stringify(body) }) as never, ctx)

describe('caller-supplied projection inputs', () => {
  it('are scored for THIS league and never saved, even when they name another league', async () => {
    const res = await post({
      teamInputs: [{ leagueId: 'SOMEONE_ELSES_LEAGUE', teamId: 't9', players: [], leagueContext: { sport: 'NFL' } }],
      persist: true,
    })
    expect(res.status).toBe(200)
    expect(calls).toHaveLength(1)
    expect(calls[0]!.input.leagueId).toBe('L1')
    expect(calls[0]!.options.persist).toBe(false)
  })
})
