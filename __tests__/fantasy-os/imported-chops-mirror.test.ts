/**
 * Mirroring the provider's chops onto `RedraftRoster.isEliminated` for an imported chopped league.
 *
 * THE REGRESSION (2026-11-29). A Sleeper Chopped league in production had 11 of 18 teams chopped
 * on Sleeper and 0 of 18 marked eliminated here: nothing on the import path ever wrote the flag, and
 * Sleeper's own chop week (`roster.settings.eliminated`) was dropped by the roster mapper.
 */
import { describe, expect, it } from 'vitest'
import { planImportedChops } from '@/lib/import-os/collector/importedChops'
import { SleeperRosterMapper, sleeperEliminatedWeek } from '@/lib/league-import/adapters/sleeper/SleeperRosterMapper'

const stored = [
  { sourceTeamId: '1', redraftRosterId: 'rr-1' },
  { sourceTeamId: '2', redraftRosterId: 'rr-2' },
  { sourceTeamId: '3', redraftRosterId: null },
]

describe('the Sleeper mapper carries the chop week', () => {
  it('🛑 reads roster.settings.eliminated onto eliminated_week', () => {
    const rosters = SleeperRosterMapper.map({
      league: { league_id: 'L', settings: { type: 3 } },
      users: [],
      rosters: [
        { roster_id: 1, owner_id: 'a', players: [], starters: ['0'], settings: { eliminated: 4 } },
        { roster_id: 2, owner_id: 'b', players: ['p1'], starters: ['p1'], settings: {} },
      ],
    } as never)
    expect(rosters.map((r) => [r.source_team_id, r.eliminated_week])).toEqual([['1', 4], ['2', null]])
  })

  it('accepts only a positive integer week', () => {
    expect([0, -1, 2.5, '3', null, undefined].map(sleeperEliminatedWeek)).toEqual([null, null, null, null, null, null])
    expect(sleeperEliminatedWeek(11)).toBe(11)
  })
})

describe('planImportedChops', () => {
  it('🛑 marks a team the provider chopped', () => {
    const plan = planImportedChops({
      rosters: [{ source_team_id: '1', eliminated_week: 3 }, { source_team_id: '2', eliminated_week: null }],
      stored,
      alreadyEliminated: new Set(),
    })
    expect(plan).toEqual({ redraftRosterIdsToMark: ['rr-1'], unlinkedSourceTeamIds: [] })
  })

  it('never infers a chop from an empty roster alone (a team can hold nobody mid-draft)', () => {
    const plan = planImportedChops({
      rosters: [{ source_team_id: '1' }, { source_team_id: '2' }],
      stored,
      alreadyEliminated: new Set(),
    })
    expect(plan.redraftRosterIdsToMark).toEqual([])
  })

  it('skips a team already marked, a failed fetch, and a switched team; reports an unlinked chop', () => {
    const plan = planImportedChops({
      rosters: [
        { source_team_id: '1', eliminated_week: 2 },
        { source_team_id: '2', eliminated_week: 5, fetch_status: 'failed' },
        { source_team_id: '3', eliminated_week: 6 },
      ],
      stored,
      alreadyEliminated: new Set(['rr-1']),
    })
    expect(plan).toEqual({ redraftRosterIdsToMark: [], unlinkedSourceTeamIds: ['3'] })

    const switched = planImportedChops({
      rosters: [{ source_team_id: '2', eliminated_week: 5 }],
      stored,
      alreadyEliminated: new Set(),
      skipSourceTeamIds: new Set(['2']),
    })
    expect(switched.redraftRosterIdsToMark).toEqual([])
  })
})
