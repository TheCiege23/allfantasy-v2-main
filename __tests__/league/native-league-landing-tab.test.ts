import { describe, expect, it } from 'vitest'
import { buildNativeLeagueNavigation, nativeLeagueLandingTab, nativeLeaguePhase, type WorkspaceTab } from '@/lib/league/nativeLeagueNavigation'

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

  it('does not trust the playoffStartWeek column, which defaults to 14', () => {
    const espn = { lifecycleState: 'in_season', status: 'in_season', platform: 'espn', playoffStartWeek: 14, settings: { current_week: 16 } }
    expect(nativeLeaguePhase(espn)).toBe('Regular season')
  })
})
