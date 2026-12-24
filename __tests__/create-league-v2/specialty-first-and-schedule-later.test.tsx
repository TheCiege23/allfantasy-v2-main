import React from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_V2_STATE } from '@/lib/create-league-v2/state'
import { analyzeCreateLeagueCompletion, survivorAvailabilityForWizard } from '@/lib/create-league-v2/form-completion'

vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useLanguage: () => ({ t: (key: string) => key }) }))
vi.mock('@/components/create-league-v2/CreateLeagueVideoTile', () => ({
  CreateLeagueVideoTile: ({ testId, onSelect, title, hint, disabled }: { testId: string; onSelect: () => void; title: string; hint: string; disabled?: boolean }) => (
    <button data-testid={testId} onClick={onSelect} disabled={disabled}>{title} {hint}</button>
  ),
}))

import { DraftStep, LeagueBasicsStep, ReviewCreateStep, freshCreateLeagueState, nextStateForKingOfTheHill, nextStateForSport } from '@/components/create-league-v2/CreateLeagueWizard'
import { submitCreateLeagueV2 } from '@/lib/create-league-v2/submit'
import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'

// Format tiles only — the group heading also carries a "?" help button.
const ids = (group: HTMLElement) =>
  within(group).getAllByRole('button')
    .map((b) => b.getAttribute('data-testid') ?? '')
    .filter((id) => id.startsWith('g30-league-type-'))
    .map((id) => id.replace('g30-league-type-', ''))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-20T16:00:00Z'))
})
afterEach(() => vi.useRealTimers())

describe('specialty formats are available on demand', () => {
  it('NBA: classics lead and specialties are shown open beneath them', () => {
    const state = { ...DEFAULT_V2_STATE, sport: 'NBA' as const, leagueType: 'redraft' as const }
    render(<LeagueBasicsStep state={state} onChange={vi.fn()} fieldErrors={null} />)
    const specialty = screen.getByTestId('g30-specialty-formats')
    expect(specialty.tagName).not.toBe('DETAILS')
    expect(specialty.closest('details')).toBeNull()
    const classic = screen.getByTestId('g30-classic-formats')
    expect(ids(classic)).toEqual(['redraft', 'dynasty', 'keeper', 'best_ball'])
    const special = ids(specialty)
    expect(special[0]).toBe('survivor')
    expect(special).toEqual(expect.arrayContaining(['pirate', 'guillotine', 'survivor_guillotine', 'big_brother', 'zombie']))
    // Survivor Guilly sits beside Guilly, its elimination sibling.
    expect(special.indexOf('survivor_guillotine')).toBe(special.indexOf('guillotine') + 1)
    // King of the Hill is a specialty tile of its own (2026-12-23), after the two Guilly games.
    expect(special.indexOf('king_of_the_hill')).toBe(special.indexOf('survivor_guillotine') + 1)
    expect(special).not.toContain('idp')
    expect(special).not.toEqual(expect.arrayContaining(['redraft']))
    expect(classic.compareDocumentPosition(specialty) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('every format the sport allows is still offered exactly once', () => {
    const state = { ...DEFAULT_V2_STATE, sport: 'NBA' as const, leagueType: 'redraft' as const }
    render(<LeagueBasicsStep state={state} onChange={vi.fn()} fieldErrors={null} />)
    const all = screen.getAllByRole('button').map((b) => b.getAttribute('data-testid') ?? '').filter((id) => id.startsWith('g30-league-type-'))
    expect(new Set(all).size).toBe(all.length)
    // NBA: 4 classics + 10 specialties, Survivor Guilly included since 2026-11-10, C2C since 2026-11-24,
    // Devy since 2026-12-21 and King of the Hill since 2026-12-23.
    expect(all).toHaveLength(14)
    expect(all).toContain('g30-league-type-c2c')
    expect(all).toContain('g30-league-type-devy')
    expect(all).toContain('g30-league-type-king_of_the_hill')
  })

  it('Tournament is a link beside the specialties; King of the Hill is a format you can pick', () => {
    const onChange = vi.fn()
    const state = { ...DEFAULT_V2_STATE, sport: 'NBA' as const, leagueType: 'redraft' as const }
    render(<LeagueBasicsStep state={state} onChange={onChange} fieldErrors={null} />)
    const specialty = screen.getByTestId('g30-specialty-formats')
    const tournament = screen.getByTestId('g30-format-link-tournament')
    expect(specialty.contains(tournament)).toBe(true)
    expect(tournament.tagName).toBe('A')
    expect(tournament.getAttribute('href')).toBe('/tournament-hub/new')
    expect(tournament).not.toHaveTextContent('Coming soon')
    fireEvent.click(tournament)
    expect(onChange).not.toHaveBeenCalled()

    // King of the Hill was a "Coming soon" link to its preview page until 2026-12-23. It is a league now.
    expect(screen.queryByTestId('g30-format-link-king_of_the_hill')).toBeNull()
    const koth = screen.getByTestId('g30-league-type-king_of_the_hill')
    expect(specialty.contains(koth)).toBe(true)
    expect(koth).not.toHaveTextContent('Coming soon')
    expect(koth).not.toBeDisabled()
    fireEvent.click(koth)
    expect(onChange).toHaveBeenCalledTimes(1)
    // The league underneath is Redraft until the manager picks Keeper; the crown rules start at the defaults, and the bonus at the sport's own.
    expect(onChange.mock.calls[0][0]).toMatchObject({
      leagueType: 'redraft',
      leagueTypeTouched: true,
      kingOfTheHill: { crownMode: 'matchup', crownBonus: 60, dropCount: 3, playoffDrops: false, playoffBonus: true },
    })
  })

  it.each([['NBA', '60'], ['SOCCER', '6'], ['NFL', '10']] as const)('King of the Hill in %s opens on +%s and says why', (sport, bonus) => {
    const picked = { ...DEFAULT_V2_STATE, ...nextStateForSport(DEFAULT_V2_STATE, sport) }
    const state = { ...picked, ...nextStateForKingOfTheHill(picked) }
    render(<LeagueBasicsStep state={state} onChange={vi.fn()} fieldErrors={null} />)
    expect((screen.getByTestId('g30-koth-bonus') as HTMLInputElement).value).toBe(bonus)
    expect(screen.getByTestId('g30-koth-bonus-hint').textContent).toContain(`+${bonus}.`)
  })

  it('choosing a specialty tile selects that format', () => {
    const onChange = vi.fn()
    const state = { ...DEFAULT_V2_STATE, sport: 'NBA' as const, leagueType: 'redraft' as const }
    render(<LeagueBasicsStep state={state} onChange={onChange} fieldErrors={null} />)
    fireEvent.click(screen.getByTestId('g30-league-type-survivor'))
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ leagueType: 'survivor' }))
  })
})

describe('Survivor season availability', () => {
  it('NFL shows the return season before league setup when even the smallest cast cannot finish', () => {
    vi.setSystemTime(new Date('2026-12-05T17:00:00Z'))
    const state = { ...DEFAULT_V2_STATE, sport: 'NFL' as const, leagueType: 'survivor' as const }
    expect(survivorAvailabilityForWizard('NFL')).toEqual({ reason: 'season_ended', season: 2027 })
    expect(survivorAvailabilityForWizard('NBA')).toBeNull()
    expect(analyzeCreateLeagueCompletion({ ...state, draftScheduleLater: true }).map((issue) => issue.code)).toContain('survivor_unavailable')
    render(<LeagueBasicsStep state={state} onChange={vi.fn()} fieldErrors={null} />)
    const tile = screen.getByTestId<HTMLButtonElement>('g30-league-type-survivor')
    expect(tile.disabled).toBe(true)
    expect(tile.textContent).toContain('Back for the 2027 NFL season.')
  })
})

describe('a fresh NBA create starts on Survivor', () => {
  it('offers the cast, tribe, and commissioner participation choices in the active wizard', () => {
    const onChange = vi.fn()
    const state = freshCreateLeagueState({ ...DEFAULT_V2_STATE, sport: 'NBA' })
    render(<LeagueBasicsStep state={state} onChange={onChange} fieldErrors={null} />)
    expect(screen.getByTestId('g30-survivor-setup')).toBeTruthy()
    fireEvent.click(screen.getByTestId('g30-survivor-role-participating_player'))
    expect(onChange).toHaveBeenCalledWith({ survivorCommissionerParticipationMode: 'participating_player' })
    fireEvent.click(screen.getByTestId('g30-survivor-tribes-2'))
    expect(onChange).toHaveBeenCalledWith({ survivorTribeCount: 2 })
  })

  it('starts on Survivor with a draft type, team size and preset Survivor accepts', async () => {
    const fresh = freshCreateLeagueState({ ...DEFAULT_V2_STATE, sport: 'NBA' })
    expect(fresh.leagueType).toBe('survivor')
    // Only the manager's own inputs are missing — nothing left over from Redraft blocks it.
    const codes = analyzeCreateLeagueCompletion(fresh).map((i) => i.code).sort()
    expect(codes).toEqual(['draft_date_required', 'draft_time_required', 'league_name_invalid'])

    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ success: true, league: { id: 'l1' }, homepageUrl: '/league/l1' }) }) as Response)
    vi.stubGlobal('fetch', fetchMock)
    try {
      await submitCreateLeagueV2({ ...fresh, name: 'Island League', nameTouched: true, draftScheduleLater: true })
      const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body)) as Record<string, unknown>
      expect(body.concept).toBe('survivor')
      // The commissioner plays unless they switch to "Host only" (owner's call, 2026-11-21).
      expect(body.conceptSetup).toMatchObject({ commissionerParticipationMode: 'participating_player', survivorTribeCount: fresh.survivorTribeCount })
      expect(validateCreatePayload(body).ok).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('persists playing-commissioner choice and rejects an invalid tribe split', async () => {
    const fresh = freshCreateLeagueState({ ...DEFAULT_V2_STATE, sport: 'NBA' })
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ success: true, league: { id: 'l1' } }) }) as Response)
    vi.stubGlobal('fetch', fetchMock)
    try {
      await submitCreateLeagueV2({ ...fresh, name: 'Playing League', draftScheduleLater: true,
        survivorCommissionerParticipationMode: 'participating_player', survivorTribeCount: 2 })
      const body = JSON.parse(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body)) as Record<string, unknown>
      expect(body.conceptSetup).toMatchObject({ commissionerParticipationMode: 'participating_player', survivorTribeCount: 2 })
      expect(validateCreatePayload(body).ok).toBe(true)
      expect(validateCreatePayload({ ...body, conceptSetup: { ...body.conceptSetup as object, survivorTribeCount: 99 } }).ok).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('a sport without Survivor starts on Guilly, which every sport has since 2026-12-02', () => {
    expect(freshCreateLeagueState({ ...DEFAULT_V2_STATE, sport: 'NFL' }).leagueType).toBe('guillotine')
    expect(freshCreateLeagueState({ ...DEFAULT_V2_STATE, sport: 'NHL' }).leagueType).toBe('guillotine')
    expect(freshCreateLeagueState({ ...DEFAULT_V2_STATE, sport: 'MLB' }).leagueType).toBe('guillotine')
    expect(freshCreateLeagueState({ ...DEFAULT_V2_STATE, sport: 'NCAAB' }).leagueType).toBe('guillotine')
    expect(freshCreateLeagueState({ ...DEFAULT_V2_STATE, sport: 'SOCCER' }).leagueType).toBe('guillotine')
    expect(freshCreateLeagueState({ ...DEFAULT_V2_STATE, sport: 'NCAAF' }).leagueType).toBe('guillotine')
  })
})

describe('"Schedule later" for the draft date', () => {
  const base = { ...DEFAULT_V2_STATE, sport: 'NFL' as const, leagueType: 'redraft' as const, name: 'Later League', draftDate: '', draftTime: '' }

  it('hides the date and time and says where to set them', () => {
    const view = render(<DraftStep state={base} onChange={vi.fn()} fieldErrors={null} />)
    expect(screen.getByTestId('g30-draft-date')).toBeTruthy()
    view.rerender(<DraftStep state={{ ...base, draftScheduleLater: true }} onChange={vi.fn()} fieldErrors={null} />)
    expect(screen.queryByTestId('g30-draft-date')).toBeNull()
    expect(screen.queryByTestId('g30-draft-time')).toBeNull()
    expect(screen.getByTestId('g30-draft-schedule-later-note').textContent).toMatch(/Commissioner settings/)
    expect(screen.getByTestId('g30-timezone')).toBeTruthy()
  })

  it('the toggle reports the choice', () => {
    const onChange = vi.fn()
    render(<DraftStep state={base} onChange={onChange} fieldErrors={null} />)
    fireEvent.click(screen.getByTestId('g30-draft-schedule-later'))
    expect(onChange).toHaveBeenLastCalledWith({ draftScheduleLater: true })
    fireEvent.click(screen.getByTestId('g30-draft-schedule-now'))
    expect(onChange).toHaveBeenLastCalledWith({ draftScheduleLater: false })
  })

  it('Review offers "Schedule later" beside a missing date', () => {
    const issues = analyzeCreateLeagueCompletion(base)
    expect(issues.map((i) => i.code)).toContain('draft_date_required')
    const onScheduleLater = vi.fn()
    render(<ReviewCreateStep state={base} completionIssues={issues} submitError={null} onFixIssue={vi.fn()} onScheduleLater={onScheduleLater} />)
    fireEvent.click(screen.getByTestId('g30-review-later-draft_date_required'))
    expect(onScheduleLater).toHaveBeenCalledTimes(1)
    expect(analyzeCreateLeagueCompletion({ ...base, draftScheduleLater: true }).map((i) => i.code))
      .not.toEqual(expect.arrayContaining(['draft_date_required', 'draft_time_required']))
  })
})
