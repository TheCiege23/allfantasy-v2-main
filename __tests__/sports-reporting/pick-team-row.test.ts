import { describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
import { pickTeamRow } from '@/lib/sports-reporting/PlayerGameLogImportService'

/** SportsTeam keeps one row per source; the same team twice is one answer (work order 2026-12-12 §2e). */
describe('pickTeamRow', () => {
  const ri = { id: 'b-ri', name: 'Boston Bruins', source: 'rolling_insights' }
  const tsdb = { id: 'a-tsdb', name: 'Boston Bruins', source: 'thesportsdb' }
  it("prefers the provider's own row when two sources hold the same team", () => {
    expect(pickTeamRow([tsdb, ri], 'rolling_insights')).toBe(ri)
  })
  it('takes the first by source when the provider has no row of its own', () => {
    expect(pickTeamRow([tsdb, ri], 'espn')).toBe(ri)
  })
  it('stays ambiguous when the rows name different teams', () => {
    expect(pickTeamRow([{ id: '1', name: 'USC Trojans', source: 'x' }, { id: '2', name: 'South Carolina Gamecocks', source: 'x' }], 'x')).toBe('ambiguous')
  })
  it('returns null for no rows and the row itself for one', () => {
    expect(pickTeamRow([], 'x')).toBeNull()
    expect(pickTeamRow([ri], 'x')).toBe(ri)
  })
})
