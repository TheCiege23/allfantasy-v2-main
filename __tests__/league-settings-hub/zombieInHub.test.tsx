import React from 'react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * Zombie on the one Settings page every format shares (owner, 2026-12-02). Its rules lived only in the Zombie app's
 * "Commissioner" pop-up and the owner-only /zombie-commissioner page; its week-to-week tools on /zombie/[id]/settings.
 * Now League Setup's Zombie Rules opens every rule panel in its card, and the Commissioner Hub's Zombie card opens
 * each tool in place. The pop-up is gone, and the old routes forward or link here.
 */

vi.mock('@/components/i18n/LanguageProviderClient', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/i18n/LanguageProviderClient')>()
  return { ...actual, useLanguage: () => actual.defaultLanguageValue }
})
vi.mock('@/components/league-settings/hub/ZombieEditors', () => ({
  ZombieRulesEditor: ({ canEdit }: { canEdit: boolean }) => <div data-testid="zombie-rules" data-can-edit={String(canEdit)} />,
  ZombieToolsEditor: ({ view }: { view: string | null }) => <div data-testid="zombie-tools" data-view={String(view)} />,
}))

import { LeagueSettingsHubView, rulesEditorFor, zombieToolLinks, type HubCallbacks, type HubViewData } from '@/components/league-settings/hub/LeagueSettingsHubView'
import { InlineSettingsEditor, inlineSubPageFor } from '@/components/league-settings/hub/InlineSettingsEditor'
import { hubTabForSubPage } from '@/components/league-settings/hub/hubEditorRouting'
import { settingsPanelView } from '@/lib/league-settings-home/settingsEntryRouting'
import { zombieToolView } from '@/lib/zombie/zombieToolViews'
import { buildDraftGroups, buildGeneralGroups, buildNotificationGroups, buildTypeRuleGroups, buildWaiverGroups, type HubKind } from '@/lib/league-settings-hub/hubModel'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function makeData(kind: HubKind, extra: Partial<HubViewData> = {}): HubViewData {
  const p = { league: { teamCount: 12, tradeDeadlineWeek: 11, waiverType: 'faab', waiverBudget: 100 }, settings: { draftType: 'snake', rounds: 15 }, settingsSnapshot: {} }
  return {
    leagueId: 'L1', kind, leagueName: 'Outbreak', leagueAvatarUrl: null, sport: 'NFL', season: 2026, teamCount: 12, leagueArt: null,
    canEdit: true, isHeadCommissioner: true, importedFrom: null,
    myTeam: { name: 'Survivors', avatarUrl: null },
    notifications: { groups: buildNotificationGroups(kind, true), on: {}, leagueEnabled: true },
    general: buildGeneralGroups(p, kind), waivers: buildWaiverGroups(p, kind), typeRules: buildTypeRuleGroups(p, kind),
    commissionerNote: null, roster: [], scoring: null, draft: buildDraftGroups(p), draftOrder: [],
    members: [], coOwners: null, invite: null, draftHistory: null, seasons: [], standings: [], highScores: [],
    playerHighScores: null, correctionWeeks: null, commissionerTasks: { cards: [], overflow: [] },
    ...extra,
  }
}

const cb = (): HubCallbacks => ({
  onToggleSetting: vi.fn(), onSaveTeamName: vi.fn(async () => null), onSaveNote: vi.fn(async () => null),
  onToggleNotification: vi.fn(), onToggleLeagueNotifications: vi.fn(), onToggleCoCommissioner: vi.fn(),
  onInviteCoOwner: vi.fn(async () => null), onOpenEditor: vi.fn(), onCopy: vi.fn(),
})

const ctx = (isCommissioner: boolean) =>
  ({ league: { id: 'L1', sport: 'NFL', settings: {}, teams: [] }, displayLeague: { name: 'Outbreak' }, userId: 'u', userTeam: null, sleeperLeagueId: null, platformLeagueId: null, isCommissioner, isHeadCommissioner: isCommissioner, sleeperMemberMap: {}, onGoToDraftTab: () => {}, commissionerToolsView: null }) as never

const src = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8')

describe('Zombie rules on League Setup, Zombie tools on the Commissioner Hub', () => {
  it('routing: the rules card opens zombie-rules on Setup; tools open on the Commissioner Hub with their view', () => {
    expect(rulesEditorFor('zombie')).toBe('zombie-rules')
    expect(inlineSubPageFor('zombie-rules')).toBe('zombie-rules')
    expect(hubTabForSubPage('zombie-rules')).toBe('setup')
    expect(inlineSubPageFor('zombie-tools:overrides')).toBe('zombie-tools')
    expect(hubTabForSubPage('zombie-tools')).toBe('hub')
    expect(settingsPanelView('zombie-tools:overrides')).toBe('overrides')
    expect(zombieToolView('overrides')).toBe('overrides')
    expect(zombieToolView('nonsense')).toBe('status')
    expect(zombieToolView(null)).toBe('status')
  })

  it('the editor draws the rules and the asked-for tool; only commissioners open them', () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })))
    const { unmount } = render(<InlineSettingsEditor ctx={ctx(true)} panel="zombie-rules" />)
    expect(screen.getByTestId('zombie-rules').getAttribute('data-can-edit')).toBe('true')
    unmount()
    const second = render(<InlineSettingsEditor ctx={ctx(true)} panel="zombie-tools:audit" />)
    expect(screen.getByTestId('zombie-tools').getAttribute('data-view')).toBe('audit')
    second.unmount()
    const { container } = render(<InlineSettingsEditor ctx={ctx(false)} panel="zombie-tools:overrides" />)
    expect(container.innerHTML).toBe('')
  })

  it('the Commissioner Hub has a Zombie card for a Zombie league; Universe only when it plays in one', () => {
    const { unmount } = render(<LeagueSettingsHubView data={makeData('zombie')} cb={cb()} initialTab="hub" />)
    expect(screen.getByTestId('hub-zombie-overrides')).toBeTruthy()
    expect(screen.queryByTestId('hub-zombie-universe')).toBeNull()
    unmount()
    expect(zombieToolLinks(true).map((l) => l.panel)).toEqual([
      'zombie-tools:status', 'zombie-tools:updates', 'zombie-tools:automation', 'zombie-tools:overrides', 'zombie-tools:audit', 'zombie-tools:paid', 'zombie-tools:universe',
    ])
    render(<LeagueSettingsHubView data={makeData('redraft')} cb={cb()} initialTab="hub" sleeperLayout={false} />)
    expect(screen.queryByTestId('hub-zombie-overrides')).toBeNull()
  })
})

describe('every old way in lands here', () => {
  it('🛑 the Zombie app no longer opens its own settings pop-up; Commissioner opens the shared hub', () => {
    const shell = src('app/zombie/[leagueId]/ZombieLeagueShell.tsx')
    expect(shell).not.toMatch(/<CommissionerSettingsModal/)
    expect(shell).toMatch(/window\.location\.assign\(`\/league\/\$\{encodeURIComponent\(leagueId\)\}\?view=commissioner`\)/)
  })

  it('/zombie/[id]/settings forwards to the same tool; the checklist links straight there; the dashboard links the rules', () => {
    const route = src('app/zombie/[leagueId]/settings/page.tsx')
    expect(route).toMatch(/redirect\(`\/league\/\$\{encodeURIComponent\(leagueId\)\}\?view=commissioner&settingsPanel=\$\{encodeURIComponent\(`zombie-tools:\$\{view\}`\)\}`\)/)
    expect(src('lib/commissioner/zombieWeeklyChecklist.ts')).toMatch(/\?view=commissioner&settingsPanel=zombie-tools:overrides/)
    const dash = src('app/league/[leagueId]/zombie-commissioner/page.tsx')
    expect(dash).not.toMatch(/<ZombieSetupPanel/)
    expect(dash).toMatch(/settingsPanel=zombie-rules/)
  })
})
