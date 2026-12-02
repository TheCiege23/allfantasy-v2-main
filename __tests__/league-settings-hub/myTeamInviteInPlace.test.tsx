import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Your team (name, avatar) and the invite sheet open on the Settings page (2026-12-02), in their cards, for every
 * member, instead of the old settings pop-up that looked like no other part of the page. "Change avatar" on My
 * Settings, the member menu's "Edit team" and a new league's invite all land here on an AllFantasy league.
 */

// The two panels are the old pop-up's own; stand-ins keep this test to who may open them and where.
vi.mock('@/app/league/[leagueId]/components/LeagueSettingsSubPanels', () => ({
  SettingsSubPanelBody: ({ panelId }: { panelId: string }) => <div data-testid={`panel-${panelId}`} />,
}))
vi.mock('@/components/league-settings/home/LeagueSettingsSubPageBody', () => ({ LeagueSettingsSubPageBody: ({ id }: { id: string }) => <div data-testid={`subpage-${id}`} /> }))

import { InlineSettingsEditor, inlineSubPageFor } from '@/components/league-settings/hub/InlineSettingsEditor'
import { hubTabForSubPage } from '@/components/league-settings/hub/hubEditorRouting'
import { resolveLegacySettingsPanel } from '@/lib/league-settings-home/settingsEntryRouting'

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, json: async () => ({}) })))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const ctx = (isCommissioner: boolean) =>
  ({
    league: { id: 'L1', sport: 'NFL', settings: {}, teams: [] },
    displayLeague: { name: 'Kingdom North' },
    userId: 'u1',
    userTeam: null,
    sleeperLeagueId: null,
    platformLeagueId: null,
    isCommissioner,
    isHeadCommissioner: isCommissioner,
    sleeperMemberMap: {},
    onGoToDraftTab: () => {},
    commissionerToolsView: null,
  }) as never

describe('my team and the invite open in place', () => {
  it('route to their own tabs: My Settings and Members', () => {
    expect(resolveLegacySettingsPanel('my-team')).toBe('my-team')
    expect(resolveLegacySettingsPanel('invite')).toBe('invite')
    expect(hubTabForSubPage('my-team')).toBe('my')
    expect(hubTabForSubPage('invite')).toBe('members')
    expect(inlineSubPageFor('my-team')).toBe('my-team')
    expect(inlineSubPageFor('invite')).toBe('invite')
  })

  it('a member who is not a commissioner can open both, with the same panels the pop-up drew', () => {
    const { unmount } = render(<InlineSettingsEditor ctx={ctx(false)} panel="my-team" />)
    expect(screen.getByTestId('panel-my-team')).toBeTruthy()
    unmount()
    render(<InlineSettingsEditor ctx={ctx(false)} panel="invite" />)
    expect(screen.getByTestId('panel-invite')).toBeTruthy()
  })

  it('🛑 and still cannot open a commissioner editor', () => {
    const { container } = render(<InlineSettingsEditor ctx={ctx(false)} panel="roster" />)
    expect(container.innerHTML).toBe('')
  })
})
