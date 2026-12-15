// @vitest-environment jsdom
/**
 * League Docs and Lore is reachable from where a commissioner works (2026-12-15).
 *
 * The card lives in the Record Book, where every member reads it. A commissioner also gets:
 *  - a row in the Commissioner Hub tab that switches to the Record Book and opens the card;
 *  - a "Docs and lore" area in the all-leagues Commissioner hub, whose link lands on the same card.
 */
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LeagueSettingsHubView, type HubCallbacks, type HubViewData } from '@/components/league-settings/hub/LeagueSettingsHubView'
import { hubText } from '@/lib/league-settings-hub/hubI18n'
import { buildDraftGroups, buildGeneralGroups, buildNotificationGroups, buildTypeRuleGroups, buildWaiverGroups, type HubKind } from '@/lib/league-settings-hub/hubModel'
import { buildLeagueAreas } from '@/lib/core-app/commissioner/areas'

// jsdom has no layout, so the jump itself is recorded: which elements were asked to scroll into view.
let scrolled: Element[] = []
beforeEach(() => {
  scrolled = []
  Element.prototype.scrollIntoView = function scrollIntoView(this: Element) { scrolled.push(this) }
})
afterEach(() => {
  cleanup()
  window.location.hash = ''
})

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
    playerHighScores: null, correctionWeeks: null,
    commissionerTasks: { cards: [], overflow: [] },
  }
}

function cb(): HubCallbacks {
  return {
    onToggleSetting: vi.fn(), onSaveTeamName: vi.fn(async () => null), onSaveNote: vi.fn(async () => null),
    onToggleNotification: vi.fn(), onToggleLeagueNotifications: vi.fn(), onToggleCoCommissioner: vi.fn(),
    onInviteCoOwner: vi.fn(async () => null), onOpenEditor: vi.fn(), onCopy: vi.fn(),
  }
}

const docsSlot = { leagueDocs: <div data-testid="docs-slot">the docs</div> }

describe('the Commissioner Hub tab', () => {
  it('has a "League docs and lore" row that opens the card in the Record Book', async () => {
    const onTabChange = vi.fn()
    render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} initialTab="hub" slots={docsSlot} onTabChange={onTabChange} />)
    // On the hub tab the Record Book's card is not drawn yet.
    expect(document.getElementById('af-lsh-league-docs')).toBeNull()
    const row = screen.getByTestId('hub-league-docs-link')
    expect(row.textContent).toContain('League docs and lore')
    fireEvent.click(row)
    await waitFor(() => expect(document.getElementById('af-lsh-league-docs')).not.toBeNull())
    expect(onTabChange).toHaveBeenCalledWith('record')
    await waitFor(() => {
      const card = document.getElementById('af-lsh-league-docs')!
      const fold = card.querySelector<HTMLDetailsElement>(':scope > details.af-lsh-fold')
      // This layout folds the card, so the link has to open it. (Asserted, not assumed: no fold fails here.)
      expect(fold).not.toBeNull()
      expect(fold!.open).toBe(true)
      expect(screen.getByTestId('docs-slot')).toBeTruthy()
      // The page jumps to the card, and focus goes with it.
      expect(scrolled).toContain(card)
      expect(document.activeElement).toBe(fold!.querySelector(':scope > summary'))
    })
  })

  it('has no such row when the league page did not give the hub a docs card', () => {
    render(<LeagueSettingsHubView data={makeData('redraft', true)} cb={cb()} initialTab="hub" />)
    expect(screen.queryByTestId('hub-league-docs-link')).toBeNull()
  })

  it('a member never sees the row: the Commissioner Hub tab is not theirs', () => {
    render(<LeagueSettingsHubView data={makeData('redraft', false)} cb={cb()} initialTab="hub" slots={docsSlot} />)
    expect(screen.queryByTestId('hub-league-docs-link')).toBeNull()
  })

  it('the row has Spanish', () => {
    expect(hubText('es', 'League docs and lore')).toBe('Documentos e historias de la liga')
    expect(hubText('es', 'Write the league’s rules and stories once. Every member can read them.')).not.toBe(
      'Write the league’s rules and stories once. Every member can read them.',
    )
    expect(hubText('en', 'League docs and lore')).toBe('League docs and lore')
  })
})

describe('a link that names the card', () => {
  it('lands on League Docs and Lore whichever tab the hub opens on', async () => {
    window.location.hash = '#af-lsh-league-docs'
    const onTabChange = vi.fn()
    render(<LeagueSettingsHubView data={makeData('redraft', false)} cb={cb()} initialTab="setup" slots={docsSlot} onTabChange={onTabChange} />)
    await waitFor(() => expect(document.getElementById('af-lsh-league-docs')).not.toBeNull())
    expect(onTabChange).toHaveBeenCalledWith('record')
    await waitFor(() => expect(scrolled).toContain(document.getElementById('af-lsh-league-docs')))
  })

  it('does nothing for any other address', async () => {
    window.location.hash = '#af-lsh-members'
    const onTabChange = vi.fn()
    render(<LeagueSettingsHubView data={makeData('redraft', false)} cb={cb()} initialTab="setup" slots={docsSlot} onTabChange={onTabChange} />)
    await new Promise((r) => setTimeout(r, 60))
    expect(onTabChange).not.toHaveBeenCalled()
    expect(document.getElementById('af-lsh-league-docs')).toBeNull()
  })
})

describe('the all-leagues Commissioner hub', () => {
  const league = { id: 'a/b', name: 'K', platform: 'allfantasy', native: true } as never

  it('lists "Docs and lore" for a league, linking to its card', () => {
    const area = buildLeagueAreas(league).find((a) => a.key === 'docs')!
    expect(area.label).toBe('Docs and lore')
    expect(area.link.href).toBe('/league/a%2Fb?view=settings#af-lsh-league-docs')
    expect(area.link.external).toBe(false)
    expect(area.changeOn).toBeNull()
  })

  it('in Spanish too', () => {
    const area = buildLeagueAreas(league, 'es').find((a) => a.key === 'docs')!
    expect(area.label).toBe('Documentos e historias')
    expect(area.link.label).toBe('Abrir documentos e historias')
  })
})
