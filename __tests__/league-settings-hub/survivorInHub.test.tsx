import React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LeagueSettingsHubView, rulesEditorFor, survivorToolLinks, type HubCallbacks, type HubViewData } from '@/components/league-settings/hub/LeagueSettingsHubView'
import { inlineSubPageFor } from '@/components/league-settings/hub/InlineSettingsEditor'
import { resolveLegacySettingsPanel, settingsPanelView } from '@/lib/league-settings-home/settingsEntryRouting'
import { hubTabForSubPage } from '@/components/league-settings/hub/hubEditorRouting'
import { buildDraftGroups, buildGeneralGroups, buildNotificationGroups, buildTypeRuleGroups, buildWaiverGroups, type HubKind } from '@/lib/league-settings-hub/hubModel'

/**
 * Survivor's settings on the one Settings page every format shares (owner, 2026-12-02: "all league settings should
 * look exactly the same outside of league specific changes"). Survivor had its own settings screen
 * (/survivor/[id]/settings), its own Commissioner screen as the home's "Commissioner hub", and a separate three-tab
 * settings pop-up in its app. Now:
 *   - League Setup's Survivor Rules card opens that screen in its card (`survivor-rules`); "Idols" opens it at the idols;
 *   - the home's Settings and Commissioner hub buttons, /core's edit links and the app's Settings go to this page;
 *   - /survivor/[id]/settings forwards here;
 *   - the Commissioner Hub carries a Survivor island card leading into the live game's tools.
 */

vi.mock('@/components/i18n/LanguageProviderClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/i18n/LanguageProviderClient')>()
  return { ...actual, useLanguage: () => actual.defaultLanguageValue }
})

afterEach(cleanup)

function makeData(kind: HubKind): HubViewData {
  const p = { league: { teamCount: 16, tradeDeadlineWeek: 11, waiverType: 'faab', waiverBudget: 100 }, settings: { draftType: 'snake', rounds: 15 }, settingsSnapshot: {} }
  return {
    leagueId: 'L1', kind, leagueName: 'Island League', leagueAvatarUrl: null, sport: 'NFL', season: 2026, teamCount: 16, leagueArt: null,
    canEdit: true, isHeadCommissioner: true, importedFrom: null,
    myTeam: { name: 'Castaways', avatarUrl: null },
    notifications: { groups: buildNotificationGroups(kind, true), on: {}, leagueEnabled: true },
    general: buildGeneralGroups(p, kind), waivers: buildWaiverGroups(p, kind), typeRules: buildTypeRuleGroups(p, kind),
    commissionerNote: null, roster: [], scoring: null, draft: buildDraftGroups(p), draftOrder: [],
    members: [], coOwners: null, invite: null, draftHistory: null, seasons: [], standings: [], highScores: [],
    playerHighScores: null, correctionWeeks: null, commissionerTasks: { cards: [], overflow: [] },
  }
}

const cb = (): HubCallbacks => ({
  onToggleSetting: vi.fn(), onSaveTeamName: vi.fn(async () => null), onSaveNote: vi.fn(async () => null),
  onToggleNotification: vi.fn(), onToggleLeagueNotifications: vi.fn(), onToggleCoCommissioner: vi.fn(),
  onInviteCoOwner: vi.fn(async () => null), onOpenEditor: vi.fn(), onCopy: vi.fn(),
})

const src = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8')

describe('Survivor rules open in their card on League Setup', () => {
  it('the rules card, the Idols link and old panel names all reach `survivor-rules`, inline, on League Setup', () => {
    expect(rulesEditorFor('survivor')).toBe('survivor-rules')
    for (const panel of ['survivor-rules', 'survivor-settings', 'idols', 'survivor-rules:idols']) {
      expect(inlineSubPageFor(panel)).toBe('survivor-rules')
    }
    expect(resolveLegacySettingsPanel('survivor-rules:idols')).toBe('survivor-rules')
    expect(settingsPanelView('survivor-rules:idols')).toBe('idols')
    expect(hubTabForSubPage('survivor-rules')).toBe('setup')
  })

  it('the editor draws the Survivor screen embedded, scrolled to the asked-for section', () => {
    expect(src('components/league-settings/hub/InlineSettingsEditor.tsx')).toMatch(/<SurvivorSettingsScreen leagueId=\{leagueId\} embedded section=\{view\} \/>/)
    const screenSrc = src('components/survivor/SurvivorSettingsScreen.tsx')
    // Embedded: no back link, no full-page height.
    expect(screenSrc).toMatch(/\{embedded \|\| !backHref \? null : <Link href=\{backHref\}/)
    expect(screenSrc).toMatch(/style=\{embedded \? undefined : \{ minHeight: '100vh' \}\}/)
    expect(screenSrc).toMatch(/document\.getElementById\(`svt-\$\{section\}`\)\?\.scrollIntoView/)
  })
})

describe('every Survivor settings entry lands on this page', () => {
  it('the home buttons, /core, the war room, the checklist and the old route', () => {
    const home = src('components/survivor/SurvivorNativeHome.tsx')
    expect(home).toMatch(/href=\{`\/league\/\$\{encodeURIComponent\(league\.id\)\}\?view=commissioner`\} data-testid="survivor-home-commissioner-hub"/)
    expect(home).toMatch(/href=\{`\/league\/\$\{encodeURIComponent\(league\.id\)\}\?view=settings&settingsPanel=survivor-rules`\} data-testid="survivor-home-settings"/)
    const island = src('components/core-app/survivor/SurvivorIslandControl.tsx')
    expect(island).not.toMatch(/\/survivor\/\$\{encodeURIComponent\(leagueId\)\}\/settings/)
    expect(src('components/survivor/SurvivorCommissionerDashboard.tsx')).toMatch(/\?view=settings&settingsPanel=survivor-rules/)
    expect(src('components/survivor/SurvivorCommissionerChecklist.tsx')).toMatch(/\?view=commissioner`\}>Open the commissioner hub/)
    expect(src('app/survivor/[leagueId]/settings/page.tsx')).toMatch(/redirect\(`\/league\/\$\{encodeURIComponent\(leagueId\)\}\?view=settings&settingsPanel=survivor-rules`\)/)
  })

  it('🛑 the Survivor app no longer opens its own settings pop-up', () => {
    const shell = src('app/survivor/[leagueId]/SurvivorAppShell.tsx')
    expect(shell).not.toMatch(/<LeagueSettingsShell/)
    expect(shell).not.toMatch(/setSettingsOpen/)
    expect(shell).toMatch(/href: `\/league\/\$\{encodeURIComponent\(leagueId\)\}\?view=settings`,\s*label: 'Settings'/)
  })
})

describe('the Commissioner Hub runs the island', () => {
  it('a Survivor league gets the Survivor island card; other formats do not', () => {
    const { unmount } = render(<LeagueSettingsHubView data={makeData('survivor')} cb={cb()} initialTab="hub" />)
    for (const l of survivorToolLinks('L1')) expect(screen.getByTestId(l.testid).getAttribute('href')).toBe(l.href)
    expect(survivorToolLinks('L1').map((l) => l.href)).toEqual([
      '/survivor/L1/commissioner', '/survivor/L1/tribal', '/survivor/L1/challenges', '/survivor/L1/exile', '/survivor/L1/jury',
    ])
    unmount()
    render(<LeagueSettingsHubView data={makeData('redraft')} cb={cb()} initialTab="hub" sleeperLayout={false} />)
    expect(screen.queryByTestId('hub-survivor-command')).toBeNull()
  })
})
