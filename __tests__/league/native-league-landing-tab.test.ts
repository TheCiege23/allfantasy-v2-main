import { describe, expect, it } from 'vitest'
import { buildNativeLeagueNavigation, nativeLeagueLandingTab, nativeLeaguePhase, type WorkspaceTab } from '@/lib/league/nativeLeagueNavigation'

const tab = (id: string): WorkspaceTab => ({ id, label: id }) as WorkspaceTab
const redraftTabs = ['native_home', 'draft', 'roster', 'matchups', 'waivers', 'trades', 'standings', 'legacy', 'news', 'settings'].map(tab)

function firstTop(draftDone: boolean, tabs = redraftTabs) {
  return buildNativeLeagueNavigation(tabs, true, false, undefined, { draftDone })[0]?.items[0]?.id ?? null
}

describe('which tab a league opens on (owner, 2026-11-25)', () => {
  it('opens on Draft before the draft and on Matchup after it, when nothing is remembered', () => {
    expect(nativeLeagueLandingTab({ remembered: null, firstTopTabId: firstTop(false), draftDone: false })).toBe('draft')
    expect(nativeLeagueLandingTab({ remembered: null, firstTopTabId: firstTop(true), draftDone: true })).toBe('matchups')
  })

  it('before the draft, always opens on Draft, whatever was open last (owner, 2026-12-02)', () => {
    for (const remembered of ['draft', 'settings', 'roster', 'matchups', null]) {
      expect(nativeLeagueLandingTab({ remembered, firstTopTabId: 'draft', draftDone: false }), String(remembered)).toBe('draft')
    }
  })

  it('an imported league that has not drafted is not a regular-season league', () => {
    // An import never writes lifecycleState; it sits at the column default.
    expect(nativeLeaguePhase({ lifecycleState: 'in_season', status: 'pre_draft', platform: 'sleeper' })).toBe('Setup')
    expect(nativeLeaguePhase({ lifecycleState: 'in_season', status: 'drafting', platform: 'sleeper' })).toBe('Draft')
    expect(nativeLeaguePhase({ lifecycleState: 'in_season', status: 'in_season', platform: 'espn' })).toBe('Regular season')
    // A league hosted here keeps reading its lifecycle first.
    expect(nativeLeaguePhase({ lifecycleState: 'in_season', status: 'pre_draft', platform: 'allfantasy' })).toBe('Regular season')
  })

  it('after the draft, always opens on the matchup, whatever was open last (owner, 2026-11-28)', () => {
    for (const remembered of ['roster', 'trades', 'waivers', 'settings', 'draft', null]) {
      expect(nativeLeagueLandingTab({ remembered, firstTopTabId: firstTop(true), draftDone: true }), String(remembered)).toBe('matchups')
    }
  })

  it('does not reopen the old League overview, or a Draft tab that is gone after the draft', () => {
    for (const remembered of ['native_home', 'home', 'decide', '  ']) {
      expect(nativeLeagueLandingTab({ remembered, firstTopTabId: 'matchups', draftDone: true })).toBe('matchups')
    }
    expect(nativeLeagueLandingTab({ remembered: 'draft', firstTopTabId: 'matchups', draftDone: true })).toBe('matchups')
  })

  it('opens a guillotine league on Chop after the draft', () => {
    const guilly = [...redraftTabs.filter((t) => t.id !== 'matchups'), tab('guillotine')]
    expect(nativeLeagueLandingTab({ remembered: null, firstTopTabId: firstTop(true, guilly), draftDone: true })).toBe('guillotine')
  })
})
