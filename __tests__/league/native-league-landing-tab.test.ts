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
})
