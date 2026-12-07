import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { DraftStep, nextStateForLeagueType, nextStateForSport } from '@/components/create-league-v2/CreateLeagueWizard'
import { DEFAULT_V2_STATE, type SupportedSport } from '@/lib/create-league-v2/state'
import { submitCreateLeagueV2 } from '@/lib/create-league-v2/submit'
import { resolveDynastyCreationRoster } from '@/lib/league-creation/canonical/dynastyCreationRoster'
import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'

vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useLanguage: () => ({ t: (key: string) => key, language: 'en' }),
}))
vi.mock('@/components/create-league-v2/CreateLeagueVideoTile', () => ({
  CreateLeagueVideoTile: ({ testId, title }: { testId: string; title: string }) => (
    <button type="button" data-testid={testId}>{title}</button>
  ),
}))

const SPORTS = ['NFL', 'NCAAF', 'NBA', 'MLB', 'NHL', 'NCAAB', 'SOCCER'] as const

function newDynasty(sport: SupportedSport) {
  const state = { ...DEFAULT_V2_STATE, ...nextStateForSport(DEFAULT_V2_STATE, sport) }
  return {
    ...state,
    ...nextStateForLeagueType(state, 'dynasty'),
    name: 'Dynasty test league',
    timezone: 'America/Los_Angeles',
    draftScheduleLater: true,
  }
}

async function captureCreateBody(state: ReturnType<typeof newDynasty>) {
  const fetchCall = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({ success: true, leagueId: 'test-league' }),
  )
  vi.stubGlobal('fetch', fetchCall)

  expect((await submitCreateLeagueV2(state, true)).ok).toBe(true)
  expect(fetchCall).toHaveBeenCalledTimes(1)
  const [url, init] = fetchCall.mock.calls[0]
  expect(url).toBe('/api/leagues')
  return JSON.parse(String(init.body))
}

afterEach(() => vi.unstubAllGlobals())

describe('native dynasty creation', () => {
  it.each(SPORTS)('%s sends its defaults through the canonical creation request', async (sport) => {
    const state = newDynasty(sport)
    const body = await captureCreateBody(state)

    expect(body).toMatchObject({
      concept: 'dynasty',
      sport,
      timezone: 'America/Los_Angeles',
      conceptSetup: {
        draftTimezone: 'America/Los_Angeles',
        taxiSlots: 4,
        rookieDraftRounds: 4,
        waiverTypeRecommended: 'faab',
        faabBudget: 100,
      },
    })
    const validated = validateCreatePayload(body)
    expect(validated.ok).toBe(true)
    expect(resolveDynastyCreationRoster(sport, body.conceptSetup, body.scoringPreset)).toMatchObject({
      taxiSlots: 4,
      benchSlots: state.dynasty.benchCount,
      irSlots: state.dynasty.irCount,
    })
  })

  it.each(SPORTS)('%s shows draft timing before optional dynasty controls', (sport) => {
    render(<DraftStep state={newDynasty(sport)} onChange={vi.fn()} fieldErrors={null} />)

    const scoring = screen.getByTestId('g30-dynasty-scoring-options') as HTMLDetailsElement
    const startup = screen.getByTestId('g30-dynasty-startup-options') as HTMLDetailsElement
    const timezone = screen.getByTestId('g30-timezone') as HTMLSelectElement
    expect(scoring.open).toBe(false)
    expect(startup.open).toBe(false)
    expect(scoring.contains(screen.getByTestId('g30-scoring-preset'))).toBe(true)
    expect(timezone.value).toBe('America/Los_Angeles')
    expect(timezone.compareDocumentPosition(scoring) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('opens NFL scoring to show a missing TE premium amount', () => {
    const state = { ...newDynasty('NFL'), scoringPresetId: 'fb_ppr', tePremium: true }
    const error = 'Choose how many extra points a tight end gets per catch.'
    const onChange = vi.fn()
    const view = render(<DraftStep state={state} onChange={onChange} fieldErrors={{ tePremium: error }} />)

    const scoring = screen.getByTestId('g30-dynasty-scoring-options') as HTMLDetailsElement
    expect(scoring.open).toBe(true)
    expect(scoring.contains(screen.getByText(error))).toBe(true)
    fireEvent.click(screen.getByTestId('g30-te-premium-option-0.5'))
    expect(onChange).toHaveBeenCalledWith({ tePremiumPoints: 0.5 })
    view.rerender(<DraftStep state={{ ...state, tePremiumPoints: 0.5 }} onChange={onChange} fieldErrors={null} />)
    expect(scoring.open).toBe(true)
    expect(screen.queryByText(error)).toBeNull()
  })

  it('sends NFL full PPR, TE premium and a scheduled draft in the selected time zone', async () => {
    const body = await captureCreateBody({
      ...newDynasty('NFL'),
      scoringPresetId: 'fb_ppr',
      tePremium: true,
      tePremiumPoints: 0.5,
      draftScheduleLater: false,
      draftDate: '2030-08-18',
      draftTime: '19:30',
    })

    expect(body).toMatchObject({
      scoringPreset: 'fb_ppr',
      timezone: 'America/Los_Angeles',
      conceptSetup: {
        tePremiumPoints: 0.5,
        draftDate: '2030-08-18',
        draftTime: '19:30',
        draftTimezone: 'America/Los_Angeles',
      },
    })
    expect(validateCreatePayload(body).ok).toBe(true)
  })
})
