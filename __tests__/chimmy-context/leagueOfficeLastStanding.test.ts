/**
 * What Chimmy is told about Last team standing (lib/chimmy-context/leagueOfficeSummary.ts): the same
 * teams the standings card names, and nothing when the commissioner has not switched it on.
 */
import { describe, expect, it } from 'vitest'
import { buildLeagueOfficeSummary, type LeagueOfficeInput } from '@/lib/chimmy-context/leagueOfficeSummary'

const OFF = { high_score: { enabled: false, prizeCents: 0 }, closest_loss: { enabled: false, prizeCents: 0 } }
const WEEKLY = { high_score: { enabled: true, prizeCents: 2000 }, closest_loss: { enabled: false, prizeCents: 0 } }
const GAME = {
  alive: [{ rosterId: 'C', teamName: 'Cats' }, { rosterId: 'D', teamName: 'Dogs' }],
  out: [
    { week: 1, rosterId: 'B', teamName: 'Bees', points: 99 },
    { week: 3, rosterId: 'A', teamName: 'Aces', points: 90.5 },
  ],
  skipped: [{ week: 2, reason: 'tie' as const }],
}
const input = (prizes: LeagueOfficeInput['prizes']): LeagueOfficeInput => ({
  viewerRole: 'member', prizes, trades: [], correction: null, inactive: null, viewerTeamManaged: false, log: null,
})

describe('league office summary: last team standing', () => {
  it('says who is still in and who went out, with the rule', () => {
    const text = buildLeagueOfficeSummary(input({ config: OFF, weeks: [], totals: [], lastStanding: { enabled: true, game: GAME } }))!
    expect(text).toContain('Last team standing is on')
    expect(text).toContain('It has no weekly prize.')
    expect(text).toContain('Still in (2): Cats and Dogs.')
    expect(text).toContain('Out so far: week 1 Bees (99); week 3 Aces (90.50).')
    // No weekly contest is on, so it does not claim weekly prizes.
    expect(text).not.toContain('Weekly prizes:')
  })

  it('names the winner once one team is left', () => {
    const game = { ...GAME, alive: [{ rosterId: 'D', teamName: 'Dogs' }] }
    const text = buildLeagueOfficeSummary(input({ config: OFF, weeks: [], totals: [], lastStanding: { enabled: true, game } }))!
    expect(text).toContain('Last team standing winner: Dogs.')
    expect(text).not.toContain('Still in')
  })

  it('before a week is final it says everyone is still in, and names no one', () => {
    const text = buildLeagueOfficeSummary(input({ config: OFF, weeks: [], totals: [], lastStanding: { enabled: true, game: null } }))!
    expect(text).toContain('No week has finished yet, so everyone is still in.')
    expect(text).not.toContain('Out so far')
  })

  it('rides with the weekly prizes when both are on', () => {
    const text = buildLeagueOfficeSummary(input({ config: WEEKLY, weeks: [], totals: [], lastStanding: { enabled: true, game: GAME } }))!
    expect(text).toContain('Weekly prizes: weekly high score')
    expect(text).toContain('Still in (2): Cats and Dogs.')
  })

  it('off, or absent from an older view: not a word about it', () => {
    const off = buildLeagueOfficeSummary(input({ config: WEEKLY, weeks: [], totals: [], lastStanding: { enabled: false, game: GAME } }))!
    expect(off).not.toMatch(/last team standing/i)
    expect(off).not.toContain('Cats')
    const absent = buildLeagueOfficeSummary(input({ config: WEEKLY, weeks: [], totals: [] }))!
    expect(absent).not.toMatch(/last team standing/i)
    // Nothing on at all: nothing to say.
    expect(buildLeagueOfficeSummary(input({ config: OFF, weeks: [], totals: [], lastStanding: { enabled: false, game: null } }))).toBeNull()
  })
})
