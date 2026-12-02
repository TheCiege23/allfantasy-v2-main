/**
 * The create wizard's Guilly boxes (components/create-league-v2/CreateLeagueWizard.tsx `LeagueBasicsStep`): MLB
 * ticks two-week periods and roto chops by default (lib/guillotine/sportCreationDefaults.ts), roto chops are offered
 * only where the sport has categories, and every Guilly league is told about the Final N and immunity twists.
 */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'

vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useLanguage: () => ({ t: (key: string) => key, language: 'en' }) }))
vi.mock('@/hooks/useEntitlements', () => ({ useEntitlements: () => ({ hasCommissioner: false, loading: false }) }))
// eslint-disable-next-line @next/next/no-img-element
vi.mock('next/image', () => ({ default: (props: { alt: string }) => <img alt={props.alt} /> }))
vi.mock('@/components/create-league-v2/CreateLeagueVideoTile', () => ({
  CreateLeagueVideoTile: ({ testId, title }: { testId: string; title: string }) => <button data-testid={testId}>{title}</button>,
}))

import { LeagueBasicsStep } from '@/components/create-league-v2/CreateLeagueWizard'
import { DEFAULT_V2_STATE, type CreateLeagueV2State } from '@/lib/create-league-v2/state'

const guilly = (patch: Partial<CreateLeagueV2State>): CreateLeagueV2State =>
  ({ ...DEFAULT_V2_STATE, leagueType: 'guillotine', leagueTypeTouched: true, teamCount: 10, ...patch }) as CreateLeagueV2State
const box = (testId: string) => screen.getByTestId(testId).querySelector('input,button[role="checkbox"],[aria-checked]') as HTMLElement | null
const ticked = (testId: string) => {
  const el = screen.getByTestId(testId)
  const input = el.querySelector('input[type="checkbox"]') as HTMLInputElement | null
  if (input) return input.checked
  return el.querySelector('[aria-checked]')?.getAttribute('aria-checked') === 'true'
}

// The period is a 1-4 week picker since 2026-12-02: the pressed button is the chosen length.
const periodPressed = (n: number) => screen.getByTestId(`g30-guillotine-period-${n}`).getAttribute('aria-pressed') === 'true'

afterEach(cleanup)

describe('Guilly sport defaults in the wizard', () => {
  it('MLB: starts on two-week periods with roto chops ticked', () => {
    render(<LeagueBasicsStep state={guilly({ sport: 'MLB' })} onChange={vi.fn()} fieldErrors={null} />)
    expect(periodPressed(2)).toBe(true)
    expect(periodPressed(1)).toBe(false)
    expect(ticked('g30-guillotine-roto-chops')).toBe(true)
  })

  it('MLB: unticking records an explicit choice', () => {
    const onChange = vi.fn()
    render(<LeagueBasicsStep state={guilly({ sport: 'MLB' })} onChange={onChange} fieldErrors={null} />)
    fireEvent.click(box('g30-guillotine-roto-chops')!)
    expect(onChange).toHaveBeenCalledWith({ guillotineRotoChops: false })
  })

  it('[control] NFL: one-week periods, and no roto box (no categories)', () => {
    render(<LeagueBasicsStep state={guilly({ sport: 'NFL' })} onChange={vi.fn()} fieldErrors={null} />)
    expect(periodPressed(1)).toBe(true)
    expect(periodPressed(2)).toBe(false)
    expect(screen.queryByTestId('g30-guillotine-roto-chops')).toBeNull()
  })

  it('names the Final 3 / Final 4 and top-scorer immunity twists', () => {
    render(<LeagueBasicsStep state={guilly({ sport: 'NFL' })} onChange={vi.fn()} fieldErrors={null} />)
    expect(screen.getByTestId('g30-guillotine-twists').textContent).toMatch(/Final 3 or Final 4.*top-scorer immunity/)
  })
})
