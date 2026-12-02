import React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  LeagueSettingsHubView,
  type HubCallbacks,
  type HubInlineEditor,
  type HubViewData,
} from '@/components/league-settings/hub/LeagueSettingsHubView'
import { hubTabForSubPage } from '@/components/league-settings/hub/hubEditorRouting'
import { inlineSubPageFor } from '@/components/league-settings/hub/InlineSettingsEditor'
import { SUB_PAGE_TITLES } from '@/components/league-settings/home/LeagueSettingsSubPageTitles'
import type { SettingsSubPageId } from '@/lib/league-settings-home/buildLeagueSettingsHome'
import { buildDraftGroups, buildGeneralGroups, buildNotificationGroups, buildTypeRuleGroups, buildWaiverGroups, type HubKind } from '@/lib/league-settings-hub/hubModel'

/**
 * Every editor opens inside the Settings hub (2026-12-01). Before, only redraft edited in place; every other
 * format, and every request from outside the hub, opened the old full-screen settings center, which looked
 * like another app.
 */

afterEach(cleanup)

function makeData(kind: HubKind, canEdit: boolean): HubViewData {
  const p = {
    league: { teamCount: 12, tradeDeadlineWeek: 11, preventBenchDrops: false, waiverType: 'faab', waiverBudget: 100, playoffTeams: 6 },
    settings: { draftType: 'snake', rounds: 15 },
    settingsSnapshot: {},
  }
  return {
    leagueId: 'L1', kind, leagueName: 'Kingdom North', leagueAvatarUrl: null, sport: 'NFL', season: 2026, teamCount: 12, leagueArt: null,
    canEdit, isHeadCommissioner: canEdit, importedFrom: null,
    myTeam: { name: 'Ghost Protocol', avatarUrl: null },
    notifications: { groups: buildNotificationGroups(kind, canEdit), on: {}, leagueEnabled: true },
    general: buildGeneralGroups(p, kind), waivers: buildWaiverGroups(p, kind), typeRules: buildTypeRuleGroups(p, kind),
    commissionerNote: null, roster: [], scoring: null, draft: buildDraftGroups(p), draftOrder: [],
    members: [], coOwners: null, invite: null, draftHistory: null, seasons: [], standings: [], highScores: [],
    playerHighScores: null, correctionWeeks: null, commissionerTasks: { cards: [], overflow: [] },
  }
}

function cb(): HubCallbacks {
  return {
    onToggleSetting: vi.fn(), onSaveTeamName: vi.fn(async () => null), onSaveNote: vi.fn(async () => null),
    onToggleNotification: vi.fn(), onToggleLeagueNotifications: vi.fn(), onToggleCoCommissioner: vi.fn(),
    onInviteCoOwner: vi.fn(async () => null), onOpenEditor: vi.fn(), onCopy: vi.fn(),
  }
}

const editor: HubInlineEditor = { canInline: () => true, render: (panel) => <div data-testid={`editor-${panel}`}>editor</div> }

describe('no editor is left to the old settings screen', () => {
  it('every settings sub-page can open inside the hub', () => {
    const ids = Object.keys(SUB_PAGE_TITLES) as SettingsSubPageId[]
    expect(ids.length).toBeGreaterThan(20)
    expect(ids.filter((id) => inlineSubPageFor(id) !== id)).toEqual([])
  })

  it('the format pages are among them, and old ids and views still resolve', () => {
    for (const id of ['guillotine-rules', 'guillotine-first-chop', 'guillotine-chop-rules', 'pirate-rules', 'survivor-tribes', 'survivor-rules']) {
      expect(inlineSubPageFor(id)).toBe(id)
    }
    expect(inlineSubPageFor('commissioner-tools:edit-schedule')).toBe('commissioner-tools')
    // Your team and the invite sheet open in place too (2026-12-02); a panel that is not a setting still does not.
    expect(inlineSubPageFor('invite')).toBe('invite')
    expect(inlineSubPageFor('my-team')).toBe('my-team')
    expect(inlineSubPageFor('notifications')).toBeNull()
  })

  it('🛑 the league page no longer mounts the old settings container', () => {
    const src = readFileSync(resolve(__dirname, '../../app/league/[leagueId]/LeagueShell.tsx'), 'utf8')
    expect(src).not.toMatch(/<LeagueSettingsHomeContainer/)
    expect(src).toMatch(/^\s*openHubEditor\(target, initialPanel\)/m)
  })
})

describe('an editor asked for from outside the hub opens on the tab it belongs on', () => {
  it.each([
    ['general', 'setup'], ['trades', 'setup'], ['divisions', 'setup'], ['guillotine-rules', 'setup'], ['delete-league', 'setup'],
    ['team-settings', 'members'], ['co-commissioners', 'members'],
    ['previous-leagues', 'record'],
    ['commissioner-tools', 'hub'], ['dues', 'hub'], ['ai', 'hub'],
  ] as const)('%s → %s', (id, tab) => {
    expect(hubTabForSubPage(id)).toBe(tab)
  })

  it('opening Settings with no editor lands on League Setup', () => {
    expect(hubTabForSubPage(null)).toBe('setup')
  })

  it('draws it in a card of its own at the top of that tab, until Done', () => {
    render(
      <LeagueSettingsHubView
        data={makeData('dynasty', true)}
        cb={cb()}
        inlineEditor={editor}
        sleeperLayout={false}
        initialTab="setup"
        directEditor={{ panel: 'team-settings', title: 'Team settings', tab: 'members', nonce: 1 }}
      />,
    )
    expect(screen.getByTestId('league-settings-hub-tab-members').getAttribute('aria-selected')).toBe('true')
    const card = document.getElementById('af-lsh-direct-editor')!
    expect(card.querySelector('h2')?.textContent).toBe('Team settings')
    expect(document.querySelector('.af-lsh-stack')?.firstElementChild).toBe(card)
    expect(screen.getByTestId('editor-team-settings')).toBeTruthy()
    fireEvent.click(screen.getByTestId('league-settings-inline-done'))
    expect(document.getElementById('af-lsh-direct-editor')).toBeNull()
  })
})

describe('every format edits in place; only redraft takes the Sleeper layout', () => {
  it('a dynasty league gets the same Commissioner Hub as redraft (2026-12-02), and keeps League Setup\u2019s folds', () => {
    const { unmount } = render(<LeagueSettingsHubView data={makeData('dynasty', true)} cb={cb()} inlineEditor={editor} sleeperLayout={false} initialTab="hub" />)
    expect(screen.getByTestId('league-settings-hub-commissioner').getAttribute('data-layout')).toBe('native')
    unmount()
    render(<LeagueSettingsHubView data={makeData('dynasty', true)} cb={cb()} inlineEditor={editor} sleeperLayout={false} initialTab="setup" />)
    const fold = document.querySelector<HTMLDetailsElement>('[data-testid="league-settings-fold-waivers"]')!
    expect(fold.open).toBe(false)
  })

  it('Edit on a folded card opens the editor inside it, and unfolds the card so it shows', () => {
    const c = cb()
    render(<LeagueSettingsHubView data={makeData('dynasty', true)} cb={c} inlineEditor={editor} sleeperLayout={false} initialTab="setup" />)
    const fold = document.querySelector<HTMLDetailsElement>('[data-testid="league-settings-fold-waivers"]')!
    fireEvent.click(fold.querySelector('summary button')!)
    expect(c.onOpenEditor).not.toHaveBeenCalled()
    expect(screen.getByTestId('editor-waivers')).toBeTruthy()
    expect(fold.open).toBe(true)
  })

  it('redraft (sleeperLayout) keeps every card open, as before', () => {
    render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} inlineEditor={editor} sleeperLayout initialTab="setup" />)
    expect(document.querySelector('[data-testid="league-settings-fold-waivers"]')).toBeNull()
  })
})
