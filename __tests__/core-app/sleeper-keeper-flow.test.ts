import { describe, expect, it } from 'vitest'
import { resolveSleeperKeeperFlow } from '@/lib/league/sleeperKeeperFlow'
import { SleeperLeagueMapper } from '@/lib/league-import/adapters/sleeper/SleeperLeagueMapper'
import { createSleeperScopeFetcher } from '@/lib/import-os/collector/sleeperScopeFetcher'
import type { NormalizedImportResult } from '@/lib/league-import/types'

const now = Date.parse('2027-08-10T18:00:00Z')
const draftStart = Date.parse('2027-08-20T18:00:00Z')
const base = { platform: 'sleeper', leagueType: 'keeper', status: 'pre_draft', lifecycleState: 'in_season' }
const settings = (deadline: string | number | null, previousLeagueId: string | null = '100') => ({
  sleeper_league_type: 1,
  sleeper_keeper_window: { previousLeagueId, deadline, draftStartsAt: draftStart },
})

describe('Sleeper keeper league landing', () => {
  it('opens Keepers until a confirmed deadline', () => {
    const league = { ...base, settings: settings('2027-08-12T18:00:00Z') }
    expect(resolveSleeperKeeperFlow(league, now)).toEqual({
      landing: 'keepers', deadlineAt: '2027-08-12T18:00:00.000Z',
    })
    expect(resolveSleeperKeeperFlow(league, Date.parse('2027-08-12T18:00:00Z'))?.landing).toBe('draft-hq')
  })

  it.each(['7', 604_800, '604800000'])('uses the synced schedule for a lead time of %s', (deadline) => {
    const league = { ...base, settings: settings(deadline) }
    const lastMoment = Date.parse('2027-08-13T18:00:00Z')
    expect(resolveSleeperKeeperFlow(league, lastMoment - 1)?.landing).toBe('keepers')
    expect(resolveSleeperKeeperFlow(league, lastMoment)?.landing).toBe('draft-hq')
  })

  it('uses Draft for a new league or one that has disabled keepers', () => {
    expect(resolveSleeperKeeperFlow({ ...base, settings: settings('0', null) }, now)?.landing).toBe('draft-hq')
    expect(resolveSleeperKeeperFlow({ ...base, settings: { ...settings('0'), max_keepers: 0 } }, now)?.landing).toBe('draft-hq')
  })

  it('keeps the window open until the draft starts in a renewed league without an earlier deadline', () => {
    const league = { ...base, settings: settings('0') }
    expect(resolveSleeperKeeperFlow(league, now)?.landing).toBe('keepers')
    expect(resolveSleeperKeeperFlow({ ...league, status: 'drafting' }, now)?.landing).toBe('draft-hq')
  })

  it('gives the current Sleeper status priority over the stored league lifecycle and deadline', () => {
    const league = { ...base, status: 'in_season', lifecycleState: 'pre_draft', settings: settings('2027-08-17T18:00:00Z') }
    expect(resolveSleeperKeeperFlow(league, now)?.landing).toBe('matchup')
    expect(resolveSleeperKeeperFlow({ ...league, status: 'complete' }, now)?.landing).toBe('matchup')
    // Sleeper's word for the playoffs. It used to read as Setup, so 41 keeper leagues opened on Draft HQ or Keepers.
    expect(resolveSleeperKeeperFlow({ ...league, status: 'post_season' }, now)?.landing).toBe('matchup')
  })

  it('supports the raw settings already on file for older imports', () => {
    const league = { ...base, settings: { raw_settings: { type: 1 }, metadata: { keeper_deadline: '0' }, previous_league_id: '100' } }
    expect(resolveSleeperKeeperFlow(league, now)?.landing).toBe('keepers')
  })

  it('leaves other providers and Sleeper formats on their existing flow', () => {
    expect(resolveSleeperKeeperFlow({ ...base, platform: 'allfantasy' }, now)).toBeNull()
    expect(resolveSleeperKeeperFlow({ ...base, settings: { sleeper_league_type: 2, max_keepers: 3 } }, now)).toBeNull()
  })
})

describe('Sleeper keeper window sync', () => {
  function mapped(deadline: string) {
    return SleeperLeagueMapper.map({
      league: {
        league_id: '200', name: 'Keeper league', sport: 'nfl', season: '2027', total_rosters: 12,
        status: 'pre_draft', previous_league_id: '100', draft_id: '210',
        settings: { type: 1 }, metadata: { keeper_deadline: deadline },
      },
      drafts: [{ draft_id: '211', start_time: draftStart - 60_000 }, { draft_id: '210', start_time: draftStart }],
    })!
  }

  it('captures the deadline and the schedule of the league’s own draft', () => {
    expect(mapped('7').sleeper_keeper_window).toEqual({ previousLeagueId: '100', deadline: '7', draftStartsAt: draftStart })
  })

  it('refreshes league state when only the keeper deadline changes', async () => {
    const load = (deadline: string) => createSleeperScopeFetcher({
      loadNormalized: async () => ({ league: mapped(deadline), source: { source_league_id: '200' } }) as NormalizedImportResult,
    })('league_state', null, new Date(now))
    expect((await load('7')).nextCheckpoint).not.toBe((await load('14')).nextCheckpoint)
  })
})
