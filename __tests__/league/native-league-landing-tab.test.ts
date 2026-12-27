import { describe, expect, it } from 'vitest'
import { buildNativeLeagueNavigation, importedPlayoffStartWeek, nativeLeagueLandingTab, nativeLeaguePhase, seasonRaceWeeks, type WorkspaceTab } from '@/lib/league/nativeLeagueNavigation'
import { buildRedraftSeasonTrack } from '@/lib/league-media/redraftSeasonTrack'

const tab = (id: string): WorkspaceTab => ({ id, label: id })
const mainTabs = ['native_home', 'draft', 'roster', 'matchups', 'waivers', 'trades', 'standings', 'legacy', 'news', 'settings'].map(tab)

describe('fresh league entry', () => {
  it('opens a pre-draft keeper league on Keepers while selection is open', () => {
    expect(nativeLeagueLandingTab([tab('keeper'), ...mainTabs], false, true)).toBe('keeper')
  })

  it('opens on Draft after keeper selection closes, even while the Keepers tab is still available', () => {
    const tabs = [tab('keeper'), ...mainTabs]
    expect(nativeLeagueLandingTab(tabs, false, false)).toBe('draft')
  })

  it('opens on Draft if there is no Keepers tab', () => {
    expect(nativeLeagueLandingTab(mainTabs, false, true)).toBe('draft')
  })

  it('opens on Matchup after the draft and drops the top-level Draft tab', () => {
    const tabs = [tab('keeper'), ...mainTabs]
    expect(nativeLeagueLandingTab(tabs, true, true)).toBe('matchups')
    const navigation = buildNativeLeagueNavigation(tabs, true, false, undefined, { draftDone: true })
    expect(navigation[0]?.items.map(({ id }) => id)).not.toContain('draft')
  })

  it('uses the general league matchup id when the league has no Matchups alias', () => {
    expect(nativeLeagueLandingTab([tab('native_home'), tab('matchup')], true)).toBe('matchup')
  })

  it('opens a guillotine league on Chop after the draft', () => {
    expect(nativeLeagueLandingTab([...mainTabs, tab('guillotine')], true)).toBe('guillotine')
  })

  it('leaves the caller to choose a fallback when a format has no draft or matchup screen', () => {
    expect(nativeLeagueLandingTab([tab('native_home')], false)).toBeNull()
    expect(nativeLeagueLandingTab([tab('native_home')], true)).toBeNull()
  })

  it('uses the imported status when the provider says the league has not drafted', () => {
    expect(nativeLeaguePhase({ lifecycleState: 'in_season', status: 'pre_draft', platform: 'sleeper' })).toBe('Setup')
    expect(nativeLeaguePhase({ lifecycleState: 'in_season', status: 'drafting', platform: 'sleeper' })).toBe('Draft')
    expect(nativeLeaguePhase({ lifecycleState: 'in_season', status: 'in_season', platform: 'espn' })).toBe('Regular season')
    expect(nativeLeaguePhase({ lifecycleState: 'in_season', status: 'pre_draft', platform: 'allfantasy' })).toBe('Regular season')
  })

  // Every imported league holds the column default `in_season`, so the host's word has to win (2026-12-25).
  it('shows Playoffs and Offseason when the provider says so', () => {
    const imported = { lifecycleState: 'in_season', platform: 'sleeper' }
    expect(nativeLeaguePhase({ ...imported, status: 'post_season' })).toBe('Playoffs')
    expect(nativeLeaguePhase({ ...imported, status: 'complete' })).toBe('Offseason')
    expect(nativeLeaguePhase({ ...imported, status: 'in_season' })).toBe('Regular season')
  })

  it('leaves a league hosted here on its own lifecycle', () => {
    const hosted = { platform: 'manual', settings: { playoff_start_week: 15, current_week: 16 } }
    expect(nativeLeaguePhase({ ...hosted, lifecycleState: 'in_season', status: 'complete' })).toBe('Regular season')
    expect(nativeLeaguePhase({ ...hosted, lifecycleState: 'in_season', status: 'in_season' })).toBe('Regular season')
    expect(nativeLeaguePhase({ ...hosted, lifecycleState: 'playoffs', status: 'drafting' })).toBe('Playoffs')
  })

  it('uses the playoff week the provider sent when its status never says playoffs', () => {
    const yahoo = (playoff_start_week: unknown, current_week: unknown) =>
      nativeLeaguePhase({ lifecycleState: 'in_season', status: 'in_season', platform: 'yahoo', settings: { playoff_start_week, current_week } })
    expect(yahoo('16', 15)).toBe('Regular season')
    expect(yahoo('16', 16)).toBe('Playoffs')
    expect(yahoo('15', 16)).toBe('Playoffs')
    expect(yahoo('0', 16)).toBe('Regular season') // Yahoo sends 0 for a league with no playoffs
    expect(yahoo(undefined, 16)).toBe('Regular season')
  })

  // The `playoffStartWeek` column is 14 on every import but Sleeper's and Yahoo's, whatever the league plays.
  it('prints the playoff week the imported league set, never the column default', () => {
    const espn = (settings: unknown) => importedPlayoffStartWeek({ platform: 'espn', settings })
    expect(espn({ regular_season_length: 14, playoff_team_count: 6 })).toBe(15)
    expect(espn({ regular_season_length: 17, playoff_team_count: 0 })).toBeNull()
    expect(espn({})).toBeNull()
    expect(importedPlayoffStartWeek({ platform: 'Fantrax', settings: { fantrax_settings: { firstPlayoffPeriod: 20 } } })).toBe(20)
    expect(importedPlayoffStartWeek({ platform: 'fantrax', settings: null })).toBeNull()
    // College football keeps Fantrax's latest answer under a second name.
    expect(importedPlayoffStartWeek({ platform: 'fantrax', settings: { fantrax_playoffs: { used: true, firstPlayoffPeriod: 11 } } })).toBe(11)
    expect(importedPlayoffStartWeek({ platform: 'fantrax', settings: { fantrax_playoffs: { used: false }, fantrax_settings: { firstPlayoffPeriod: 11 } } })).toBeNull()
    // MFL sends the last week of its regular season, and usually no playoff team count. Fleaflicker sends neither.
    expect(importedPlayoffStartWeek({ platform: 'mfl', settings: { regular_season_length: 14 } })).toBe(15)
    expect(importedPlayoffStartWeek({ platform: 'mfl', settings: { regular_season_length: 17, playoff_team_count: 0 } })).toBeNull()
    expect(importedPlayoffStartWeek({ platform: 'mfl', settings: {} })).toBeNull()
    expect(importedPlayoffStartWeek({ platform: 'fleaflicker', settings: {} })).toBeNull()
    // Sleeper, Yahoo and hosted leagues keep their own column, which is real.
    for (const platform of ['sleeper', 'yahoo', 'allfantasy', 'manual', 'allfantasy_test_adp_seed', null]) expect(importedPlayoffStartWeek({ platform, settings: { regular_season_length: 14, playoff_team_count: 6 } })).toBeUndefined()
  })

  // An import's season row holds its regular season (13 by default, 1 with no playoffs). The header read "Week 16 of 13".
  it('never counts an imported league’s weeks against its season row', () => {
    const row = { totalWeeks: 13, playoffStartWeek: 14 }
    const espn = { platform: 'espn', settings: { regular_season_length: 14, playoff_team_count: 6 } }
    const track = buildRedraftSeasonTrack({ ...seasonRaceWeeks(espn, row, 14), currentWeek: 16, draftComplete: true })
    expect(track.weekLabel).toBe('Week 16')
    expect(track.markers.map(m => m.label)).toEqual(['Draft ✓', 'Playoffs · Wk 15', 'Week 16 · now'])
    // Sleeper and Yahoo: the league's own week, not the row's.
    expect(seasonRaceWeeks({ platform: 'sleeper' }, row, 15)).toEqual({ totalWeeks: null, playoffStartWeek: 15 })
    expect(seasonRaceWeeks({ platform: 'yahoo' }, row, null)).toEqual({ totalWeeks: null, playoffStartWeek: null })
  })

  it('keeps the season row of a league AllFantasy runs', () => {
    const row = { totalWeeks: 17, playoffStartWeek: 15 }
    expect(seasonRaceWeeks({ platform: 'allfantasy' }, row, 14)).toEqual(row)
    expect(seasonRaceWeeks({ platform: 'allfantasy' }, null, 14)).toEqual({ totalWeeks: null, playoffStartWeek: 14 })
  })

  // ESPN never names the playoffs. It sends the length of its regular season: 14 weeks here, or 13 with two-week rounds.
  it('starts the ESPN playoffs the week after its regular season ends', () => {
    const espn = (current_week: unknown, regular_season_length: unknown, playoff_team_count: unknown) =>
      nativeLeaguePhase({ lifecycleState: 'in_season', status: 'in_season', platform: 'espn', settings: { current_week, regular_season_length, playoff_team_count } })
    expect(espn(14, 14, 6)).toBe('Regular season')
    expect(espn(15, 14, 6)).toBe('Playoffs')
    expect(espn(15, 13, 4)).toBe('Playoffs')
    expect(espn(16, 17, 2)).toBe('Regular season')
    expect(espn(18, 17, 0)).toBe('Regular season') // no playoff teams: this league plays no playoffs
    expect(espn(16, undefined, 6)).toBe('Regular season')
    expect(espn(undefined, 14, 6)).toBe('Regular season')
  })

  // The stored week stopped at 8 on 2026-12-15, when Fantrax began refusing our reads. The dates still hold.
  it('starts the Fantrax playoffs on the date of the league’s own first playoff period', () => {
    const scoringPeriods = [
      { number: 19, startDate: '2027-03-08T19:00:00.0-0500', endDate: '2027-03-15T18:59:59.0-0400' },
      { number: 20, startDate: '2027-03-15T19:00:00.0-0400', endDate: '2027-03-22T18:59:59.0-0400' },
    ]
    const fantrax = (fantrax_settings: unknown, at: string, current_week = 8) =>
      nativeLeaguePhase({ lifecycleState: 'in_season', status: 'in_season', platform: 'fantrax', settings: { current_week, fantrax_settings } }, Date.parse(at))
    const league = { firstPlayoffPeriod: 20, scoringPeriods }
    expect(fantrax(league, '2027-03-15T22:59:59Z')).toBe('Regular season')
    expect(fantrax(league, '2027-03-15T23:00:00Z')).toBe('Playoffs')
    // Football stores the period without dates, so its week decides.
    expect(fantrax({ firstPlayoffPeriod: 15 }, '2026-12-25T00:00:00Z', 14)).toBe('Regular season')
    expect(fantrax({ firstPlayoffPeriod: 15 }, '2026-12-25T00:00:00Z', 15)).toBe('Playoffs')
    // No playoffs, or nothing stored about them.
    expect(fantrax({ playoffs: { used: false }, scoringPeriods }, '2027-04-01T00:00:00Z', 25)).toBe('Regular season')
    expect(fantrax(null, '2027-04-01T00:00:00Z', 25)).toBe('Regular season')
  })

  it('leaves an imported league made official on AllFantasy on its own season', () => {
    const settings = { current_week: 16, regular_season_length: 14, playoff_team_count: 6 }
    const espn = { lifecycleState: 'in_season', status: 'in_season', platform: 'espn' }
    expect(nativeLeaguePhase({ ...espn, settings })).toBe('Playoffs')
    const official = { ...settings, switching: { official: { at: '2026-12-01T00:00:00Z', byUserId: 'u1' } } }
    expect(nativeLeaguePhase({ ...espn, settings: official })).toBe('Regular season')
    expect(nativeLeaguePhase({ ...espn, lifecycleState: 'playoffs', settings: official })).toBe('Playoffs')
  })

  it('does not trust the playoffStartWeek column, which defaults to 14', () => {
    const espn = { lifecycleState: 'in_season', status: 'in_season', platform: 'espn', playoffStartWeek: 14, settings: { current_week: 16 } }
    expect(nativeLeaguePhase(espn)).toBe('Regular season')
  })
})
