/** Position limits on the create form: what it offers, what it sends, what the server refuses (lib/create-league-v2/positionLimits.ts). */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const lang = vi.hoisted(() => ({ value: 'en' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useOptionalLanguage: () => ({ language: lang.value, t: (k: string) => k }),
  useLanguage: () => ({ language: lang.value, t: (k: string) => k }),
}))

import {
  PositionLimitsSetup,
  ReviewCreateStep,
  nextStateForIdp,
  nextStateForKingOfTheHill,
  nextStateForLeagueType,
  nextStateForSport,
} from '@/components/create-league-v2/CreateLeagueWizard'
import { analyzeCreateLeagueCompletion } from '@/lib/create-league-v2/form-completion'
import { createPositionLimits } from '@/lib/create-league-v2/positionLimits'
import { parseServerFieldErrors, stepForServerFieldErrors } from '@/lib/create-league-v2/serverFieldErrors'
import { DEFAULT_V2_STATE, type CreateLeagueV2State } from '@/lib/create-league-v2/state'
import { placeIssues } from '@/lib/create-league-v2/step-validation'
import { submitCreateLeagueV2 } from '@/lib/create-league-v2/submit'
import { MAX_POSITION_LIMIT } from '@/lib/league/positionLimits'
import { positionLimitOptions } from '@/lib/league/positionLimitsFit'
import { validateCreatePayload } from '@/lib/league-creation/canonical/validateCreateLeague'

type Sport = CreateLeagueV2State['sport']

function form(concept: string, sport: Sport = 'NFL', patch: Partial<CreateLeagueV2State> = {}): CreateLeagueV2State {
  const state = { ...DEFAULT_V2_STATE, ...nextStateForSport(DEFAULT_V2_STATE, sport) }
  const format = concept === 'idp' ? nextStateForIdp(state)
    : concept === 'king_of_the_hill' ? nextStateForKingOfTheHill(state)
      : nextStateForLeagueType(state, concept as never)
  return { ...state, ...format, leagueTypeTouched: true, name: 'Limits', nameTouched: true, draftScheduleLater: true, ...patch }
}

/** The body the form posts. */
async function sent(state: CreateLeagueV2State): Promise<{ conceptSetup?: Record<string, unknown> }> {
  let body: unknown
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    body = JSON.parse(String(init?.body))
    return new Response(JSON.stringify({ leagueId: 'made' }), { status: 201 })
  }))
  expect((await submitCreateLeagueV2(state)).ok).toBe(true)
  return body as { conceptSetup?: Record<string, unknown> }
}

const codes = (state: CreateLeagueV2State) => analyzeCreateLeagueCompletion(state).map((issue) => issue.code)

beforeEach(() => { lang.value = 'en' })
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('what the form offers', () => {
  it('lists the positions the new league starts, with the spots a team will have', () => {
    const reading = createPositionLimits(form('redraft'))!
    expect(reading.choices.map((c) => `${c.position}${c.starters}`)).toEqual(['QB1', 'RB2', 'WR2', 'TE1', 'K1', 'DEF1'])
    expect(reading.spots).toBe(15)
    expect(reading.limits).toEqual({})
    // A dynasty lineup has no kicker or team defense, and a deeper bench.
    const dynasty = createPositionLimits(form('dynasty'))!
    expect(dynasty.choices.map((c) => c.position)).toEqual(['QB', 'RB', 'WR', 'TE'])
    expect(dynasty.spots).toBeGreaterThan(reading.spots)
  })

  it('follows the bench a dynasty commissioner picks', () => {
    const state = form('dynasty')
    const deeper = { ...state, dynasty: { ...state.dynasty, benchCount: state.dynasty.benchCount + 5 } }
    expect(createPositionLimits(deeper)!.spots).toBe(createPositionLimits(state)!.spots + 5)
  })

  it('follows a Pirate league’s base, and is not offered for a tournament', () => {
    const redraft = createPositionLimits(form('pirate'))!
    const bestBall = createPositionLimits(form('pirate', 'NFL', { pirateBaseFormat: 'best_ball' }))!
    expect(bestBall).toMatchObject({ spots: createPositionLimits(form('best_ball'))!.spots })
    expect(bestBall.spots).not.toBe(redraft.spots)
    expect(createPositionLimits(form('tournament'))).toBeNull()
  })

  it('offers only numbers that can be saved, in every sport', () => {
    // An MLB dynasty team has 41 spots, one more than the highest limit.
    expect(createPositionLimits(form('dynasty', 'MLB'))!.spots).toBeGreaterThan(MAX_POSITION_LIMIT)
    for (const sport of ['NFL', 'NBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER'] as const) {
      const { choices, spots } = createPositionLimits(form('dynasty', sport))!
      for (const choice of choices) {
        const limits = { [choice.position]: positionLimitOptions(choice, spots).at(-1)! }
        expect(createPositionLimits(form('dynasty', sport, { positionLimits: limits }))!.limits, sport).toEqual(limits)
      }
    }
  })

  it('says which drafts the limits reach', () => {
    const drafts = (state: CreateLeagueV2State) => createPositionLimits(state)!.drafts
    expect(drafts(form('redraft'))).toBe('all')
    expect(drafts(form('king_of_the_hill'))).toBe('all')
    expect(drafts(form('devy'))).toBe('none')
    expect(drafts(form('c2c'))).toBe('none')
    const dynasty = form('dynasty')
    expect(drafts(dynasty)).toBe('startup')
    expect(drafts({ ...dynasty, dynasty: { ...dynasty.dynasty, devyRoundsEnabled: true } })).toBe('none')
  })
})

describe('changing the league after setting a limit', () => {
  it('drops them for another sport, where the same letter is another position', () => {
    const nba = form('redraft', 'NBA', { positionLimits: { C: 3 } })
    expect({ ...nba, ...nextStateForSport(nba, 'NBA') }.positionLimits).toEqual({ C: 3 })
    expect({ ...nba, ...nextStateForSport(nba, 'NHL') }.positionLimits).toBeUndefined()
  })

  it('keeps them for another format, minus a position its lineup does not use', async () => {
    const state = form('redraft', 'NFL', { positionLimits: { QB: 3, K: 1 } })
    const dynasty = { ...state, ...nextStateForLeagueType(state, 'dynasty') }
    expect(createPositionLimits(dynasty)!.limits).toEqual({ QB: 3 })
    expect((await sent(dynasty)).conceptSetup?.positionLimits).toEqual({ QB: 3 })
    expect(createPositionLimits({ ...dynasty, ...nextStateForLeagueType(dynasty, 'redraft') })!.limits).toEqual({ QB: 3, K: 1 })
  })

  it('reads a damaged saved form as no limits', () => {
    for (const positionLimits of [{ QB: 'three' }, { XX: 2 }, [3], 'QB'] as never[]) {
      expect(createPositionLimits(form('redraft', 'NFL', { positionLimits }))!.limits).toEqual({})
    }
  })
})

describe('limits a team could not be built inside', () => {
  it('blocks Basics beside the menus, with the reason', () => {
    const state = form('redraft', 'NFL', { positionLimits: { RB: 1 } })
    const issue = placeIssues(analyzeCreateLeagueCompletion(state), state).find((i) => i.code === 'position_limits_invalid')
    expect(issue).toMatchObject({ step: 'basics', field: 'positionLimits', message: expect.stringContaining('(RB)') })
    expect(codes({ ...state, positionLimits: { RB: 2 } })).not.toContain('position_limits_invalid')
  })

  it('blocks limits that add up to fewer players than a team has spots', () => {
    const all = { QB: 2, RB: 3, WR: 3, TE: 2, K: 1, DEF: 1 }
    expect(codes(form('redraft', 'NFL', { positionLimits: all }))).toContain('position_limits_invalid')
    expect(codes(form('redraft', 'NFL', { positionLimits: { ...all, RB: 6 } }))).not.toContain('position_limits_invalid')
  })
})

describe('the request', () => {
  it('carries the limits only when one is set', async () => {
    expect((await sent(form('redraft'))).conceptSetup).not.toHaveProperty('positionLimits')
    expect((await sent(form('redraft', 'NFL', { positionLimits: {} }))).conceptSetup).not.toHaveProperty('positionLimits')
    expect((await sent(form('redraft', 'NFL', { positionLimits: { QB: 3 } }))).conceptSetup?.positionLimits).toEqual({ QB: 3 })
  })

  it('is checked again on the server, and the refusal lands beside the menus', async () => {
    const body = await sent(form('redraft', 'NFL', { positionLimits: { QB: 3 } }))
    const check = (positionLimits: unknown) => validateCreatePayload({ ...body, conceptSetup: { ...body.conceptSetup, positionLimits } })
    expect(check({ QB: 3 }).ok).toBe(true)
    expect(check(null).ok).toBe(true)
    for (const bad of [{ RB: 1 }, { QB: 2.5 }, { QB: -1 }, { QB: '3' }, { GK: 1 }, [3], 'QB', 3]) {
      const refused = check(bad)
      expect(refused.ok, JSON.stringify(bad)).toBe(false)
      if (refused.ok) continue
      expect(refused.status).toBe(400)
      const errors = parseServerFieldErrors(refused.errors)
      expect(errors.positionLimits).toBe(refused.error)
      expect(stepForServerFieldErrors(errors)?.step).toBe('basics')
    }
  })
})

describe('the section', () => {
  const select = (position: string) => screen.getByTestId(`g30-position-limit-${position}`) as HTMLSelectElement
  const show = (state: CreateLeagueV2State, fieldErrors = {}) => {
    const onChange = vi.fn()
    render(<PositionLimitsSetup state={state} onChange={onChange} fieldErrors={fieldErrors} />)
    return onChange
  }

  it('starts folded with no limits, and picks and clears one', () => {
    let onChange = show(form('redraft'))
    const box = screen.getByTestId('g30-position-limits') as HTMLDetailsElement
    expect(box.open).toBe(false)
    expect(box.querySelector('summary')!.textContent).toBe('Position limitsNo limits')
    expect([...select('RB').options].map((o) => o.text)).toEqual(['No limit', ...Array.from({ length: 14 }, (_, i) => String(i + 2))])
    fireEvent.change(select('QB'), { target: { value: '3' } })
    expect(onChange).toHaveBeenCalledWith({ positionLimits: { QB: 3 } })
    cleanup()

    onChange = show(form('redraft', 'NFL', { positionLimits: { QB: 3, K: 1 } }))
    expect(screen.getByTestId('g30-position-limits').querySelector('summary')!.textContent).toContain('QB 3 · K 1')
    fireEvent.change(select('QB'), { target: { value: '' } })
    expect(onChange).toHaveBeenCalledWith({ positionLimits: { K: 1 } })
  })

  it('opens on a problem and says it in the reader’s language', () => {
    lang.value = 'es'
    const state = form('redraft', 'NFL', { positionLimits: { RB: 1 } })
    show(state, { positionLimits: createPositionLimits(state)!.problem })
    expect((screen.getByTestId('g30-position-limits') as HTMLDetailsElement).open).toBe(true)
    expect(screen.getByRole('alert').textContent).toMatch(/^Con estos límites un equipo no podría cubrir todos los puestos titulares \(RB\)\./)
    expect(screen.getByTestId('g30-position-limits').textContent).not.toMatch(/limit\b|starts|trades|Optional/i)
  })

  it('tells a Devy commissioner the draft is not limited', () => {
    show(form('devy'))
    expect(screen.getByTestId('g30-position-limits').textContent).toContain('This league’s drafts have no limit.')
  })

  it('shows on Review only when one is set', () => {
    const review = (state: CreateLeagueV2State) => render(<ReviewCreateStep state={state} completionIssues={[]} submitError={null} />)
    review(form('redraft'))
    expect(screen.queryByTestId('g30-review-position-limits')).toBeNull()
    cleanup()
    review(form('redraft', 'NFL', { positionLimits: { QB: 3 } }))
    expect(screen.getByTestId('g30-review-position-limits').textContent).toBe('Position limitsQB 3')
  })
})
