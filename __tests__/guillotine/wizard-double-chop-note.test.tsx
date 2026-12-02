/**
 * Over 27 teams, the create wizard told a Guilly commissioner to "add [double-elimination weeks] in league settings
 * after creating" (guillotine audit, 2026-12-02). Creation already plans them itself (planGuillotineChopSchedule), and
 * editing that schedule afterwards needs AF Commissioner, so the instruction sent free commissioners to a locked page.
 */
import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useLanguage: () => ({ t: (key: string) => key, language: 'en' }),
  useOptionalLanguage: () => ({ t: (key: string) => key, tInterpolate: (key: string) => key, language: 'en' }),
}))
vi.mock('next/navigation', () => ({ useParams: () => ({}), useRouter: () => ({ push: vi.fn() }) }))

import { LeagueBasicsStep } from '@/components/create-league-v2/CreateLeagueWizard'
import { DEFAULT_V2_STATE } from '@/lib/create-league-v2/state'

afterEach(cleanup)

describe('the Guilly double-chop note at create', () => {
  it('🛑 says AllFantasy plans the double-chop weeks, not that the commissioner must add them', () => {
    render(<LeagueBasicsStep state={{ ...DEFAULT_V2_STATE, sport: 'NFL', leagueType: 'guillotine', teamCount: 30 } as never} onChange={vi.fn()} />)
    const note = screen.getByTestId('g30-guilly-double-elimination-note').textContent ?? ''
    expect(note).toMatch(/AllFantasy adds double-chop weeks/)
    expect(note).not.toMatch(/add them in league settings after creating/)
  })
})
