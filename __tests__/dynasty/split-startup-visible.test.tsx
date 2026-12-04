/**
 * A split dynasty startup says what it is (owner's test, 2026-12-01: "Dynasty Split Draft Test", NBA).
 *
 * The league was created right: one draft, `startup_veteran`, veterans only, the rookie draft pending. But nothing on
 * screen said so — the draft room's kind lookup returned null for `startup_veteran`, Draft HQ called it a "Rookie
 * draft", and the settings box said only "Draft rounds", which the commissioner set to 4 (the rookie count) a minute
 * after creating the league, shrinking the veterans draft to 4 rounds. Draft HQ also called every unlabelled native
 * dynasty startup (5 open in production) a rookie draft.
 */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'

vi.mock('@/components/i18n/LanguageProviderClient', async () => {
  const { translations: dict } = await import('@/lib/i18n/translations')
  const t = (k: string) => dict.en[k] ?? k
  return { useLanguage: () => ({ language: 'en', t, setLanguage: () => {} }), useOptionalLanguage: () => ({ language: 'en', t }) }
})

import { formatDynastyDraftKindLabel, resolveDynastyDraftKind } from '@/lib/draft-room/dynastyDraftIdentity'
import { buildRookieDraftRoom, type RookieRoomSession } from '@/lib/core-app/draftHqRookieRoom'
import { draftHqRookieRoomMessages } from '@/lib/core-app/messages/draftHqRookieRoom'
import { DraftSettingsPanel } from '@/app/league/[leagueId]/components/settings/DraftSettingsPanel'
import { translations } from '@/lib/i18n/translations'

afterEach(() => cleanup())

const t = (k: string) => (translations.en as Record<string, string>)[k] ?? k

describe('the draft room names the veterans draft', () => {
  it('startup_veteran is the veteran startup, labelled as such; the other kinds are unchanged', () => {
    expect(resolveDynastyDraftKind('startup_veteran', true)).toBe('veteran_startup')
    expect(formatDynastyDraftKindLabel('veteran_startup', 2026, t)).toBe('Veteran startup draft · rookie draft next')
    expect(resolveDynastyDraftKind(null, true)).toBe('startup')
    expect(resolveDynastyDraftKind('rookie', true)).toBe('rookie')
    expect(resolveDynastyDraftKind('startup_veteran', false)).toBeNull()
  })

  it('Spanish has the key too', () => {
    expect((translations.es as Record<string, string>)['draftRoom.dynasty.kind.veteran_startup']).toBeTruthy()
  })
})

describe('Draft HQ names the draft', () => {
  const order = ['A', 'B', 'C', 'D'].map((displayName, i) => ({ slot: i + 1, rosterId: `r${i + 1}`, displayName }))
  const session = (modeLabel: string | null): RookieRoomSession => ({
    status: 'pre_draft', draftType: 'snake', rounds: 20, teamCount: 4, thirdRoundReversal: false, modeLabel, slotOrder: order, tradedPicks: [], myRosterId: 'r1',
  })
  const base = { leagueSeason: 2026, draftDateUtc: null, leagueSettings: {}, inventory: null, taxi: null, now: new Date('2026-12-01T00:00:00Z') }

  it('a split startup\'s first draft is the veteran startup, with the rookie draft to follow', () => {
    const room = buildRookieDraftRoom({ ...base, session: session('startup_veteran'), nativeLeague: true })
    expect(room.kind).toBe('veteran_startup')
    expect(draftHqRookieRoomMessages.en.title(room.kind, null)).toBe('Veteran startup draft')
    expect(draftHqRookieRoomMessages.en.tagline(room.kind)).toContain('Draft 1 of 2: veterans only')
  })

  it('an unlabelled draft in OUR league is the startup; in an imported league it stays a rookie draft', () => {
    expect(buildRookieDraftRoom({ ...base, session: session(null), nativeLeague: true }).kind).toBe('startup')
    expect(buildRookieDraftRoom({ ...base, session: session(null), nativeLeague: false }).kind).toBe('rookie')
    expect(buildRookieDraftRoom({ ...base, session: session('rookie'), nativeLeague: true }).kind).toBe('rookie')
  })
})

describe('draft settings say which draft the rounds belong to', () => {
  const props = { draftRow: { rounds: 20 }, canEdit: true, save: async () => {}, debouncedSave: () => {}, league: null }

  it('while the split is pending: "Veteran draft rounds" and a note naming the rookie draft', () => {
    const r = render(<DraftSettingsPanel {...props} splitStartup={{ rookieRounds: 4, status: 'pending' }} />)
    expect(r.getByText('Veteran draft rounds')).toBeTruthy()
    expect(r.getByTestId('draft-settings-split-startup-note').textContent).toContain('a 4-round rookie draft opens')
  })

  it('an ordinary league, or once the rookie draft is open, keeps "Draft rounds" and no note', () => {
    for (const split of [null, { rookieRounds: 4, status: 'open' as const }]) {
      const r = render(<DraftSettingsPanel {...props} splitStartup={split} />)
      expect(r.getByText('Draft rounds')).toBeTruthy()
      expect(r.queryByTestId('draft-settings-split-startup-note')).toBeNull()
      cleanup()
    }
  })
})
