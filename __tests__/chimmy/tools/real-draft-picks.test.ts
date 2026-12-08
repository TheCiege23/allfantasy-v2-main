import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const findMany = vi.hoisted(() => vi.fn())
vi.mock('@/lib/prisma', () => ({ prisma: { sportsDataCache: { findMany } } }))

import { buildRealDraftPickContext } from '@/lib/chimmy/tools/realDraftPicks'

const archive = (prefix: string, year: number, picks: unknown[]) => ({
  cacheKey: prefix + year,
  data: { year, fetchedAt: '2026-05-01T00:00:00Z', picks },
})

beforeEach(() => findMany.mockReset())

describe('stored professional draft picks', () => {
  it('uses the recorded drafting team by overall NFL pick', async () => {
    findMany.mockResolvedValue([archive('cfbd:draft-picks:v1:', 2026, [
      { name: 'Test Player', round: 1, overall: 4, position: 'WR', collegeTeam: 'Test College', nflTeam: 'Drafting Club' },
    ])])
    const answer = await buildRealDraftPickContext({ sport: 'NFL', year: 2026, overall: 4 })
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { cacheKey: 'cfbd:draft-picks:v1:2026' }, take: 1 }))
    expect(answer).toContain('2026 NFL draft, overall pick 4')
    expect(answer).toContain('selected by Drafting Club')
    expect(answer).toContain('source CollegeFootballData')
  })

  it('normalizes names while preserving suffixes and matches the separate NBA archive', async () => {
    findMany.mockResolvedValue([archive('cbbd:draft-history:v1:', 2025, [
      { name: 'A.J. Ríos Jr.', round: 1, overall: 6, draftTeam: 'Junior Club' },
      { name: 'A.J. Rios Sr.', round: 1, overall: 7, draftTeam: 'Senior Club' },
    ])])
    const answer = await buildRealDraftPickContext({ sport: 'NBA', player: 'AJ Rios Jr' })
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { cacheKey: { startsWith: 'cbbd:draft-history:v1:' } }, take: 30 }))
    expect(answer).toContain('selected by Junior Club')
    expect(answer).not.toContain('Senior Club')
    expect(answer).toContain('source CollegeBasketballData')
  })

  it('asks for clarification when the same player name has several stored matches', async () => {
    findMany.mockResolvedValue([archive('cfbd:draft-picks:v1:', 2026, [
      { name: 'Test Player', round: 2, overall: 52, position: 'DB', nflTeam: 'Club One' },
      { name: 'Test Player', round: 4, overall: 107, position: 'WR', nflTeam: 'Club Two' },
    ])])
    const answer = await buildRealDraftPickContext({ sport: 'NFL', player: 'Test Player' })
    expect(answer).toContain('Multiple stored picks match')
    expect(answer).toContain('52')
    expect(answer).toContain('107')
  })

  it('does not infer an undrafted player from missing history or a mislabeled archive', async () => {
    findMany.mockResolvedValue([{ ...archive('cbbd:draft-history:v1:', 2026, []),
      data: archive('cbbd:draft-history:v1:', 2025, [{ name: 'Test Player', round: 1, overall: 5 }]).data,
    }])
    const answer = await buildRealDraftPickContext({ sport: 'NBA', overall: 5, year: 2026 })
    expect(answer).toContain('No NBA draft records are stored for 2026')
    expect(answer).toContain('Do not infer that a player went undrafted')
  })

  it('does not query the archives for an unsupported sport or an unqualified pick number', async () => {
    expect(await buildRealDraftPickContext({ sport: 'NHL', player: 'Test Player' })).toContain('covers the NFL and NBA')
    expect(await buildRealDraftPickContext({ sport: 'NBA', overall: 5 })).toContain('both the draft year and overall pick number')
    expect(findMany).not.toHaveBeenCalled()
  })
})
