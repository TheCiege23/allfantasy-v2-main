// @vitest-environment jsdom
/** The chop plays for the manager who was chopped, once per league and week (components/guillotine/ChoppedReveal.tsx). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { ChoppedReveal } from '@/components/guillotine/ChoppedReveal'
import { boardFromNativeSummary, type NativeBoardSummary } from '@/lib/guillotine/survivalBoardModel'

const summary = (myRosterId: string): NativeBoardSummary => ({
  weekOrPeriod: 6,
  myRosterId,
  dangerTiers: [
    { rosterId: 'a', displayName: 'Alpha', tier: 'safe', pointsFromChopZone: 20 },
    { rosterId: 'b', displayName: 'Bravo', tier: 'chop_zone', pointsFromChopZone: 0 },
  ],
  home: { scores: { a: 100, b: 80 }, chopped: [{ rosterId: 'me', name: 'Taco Tuesday FC', week: 5, points: 60 }] },
})

beforeEach(() => window.localStorage.clear())
afterEach(cleanup)

describe('ChoppedReveal', () => {
  it('🛑 plays for the chopped manager, naming their team and the week', async () => {
    await act(async () => { render(<ChoppedReveal leagueId="L1" board={boardFromNativeSummary(summary('me'))} />) })
    expect(screen.getByTestId('guillotine-chop-animation')).toBeTruthy()
    expect(screen.getByTestId('guillotine-chop-headline').textContent).toBe("You've been chopped")
    expect(screen.getByText(/Week 5 · Taco Tuesday FC is out of the league/)).toBeTruthy()
  })

  it('does not play again once seen for that league and week', async () => {
    window.localStorage.setItem('af:guilly-chopped-seen:L1:5', '1')
    await act(async () => { render(<ChoppedReveal leagueId="L1" board={boardFromNativeSummary(summary('me'))} />) })
    expect(screen.queryByTestId('guillotine-chop-animation')).toBeNull()
  })

  it('[control] never for a manager still alive', async () => {
    await act(async () => { render(<ChoppedReveal leagueId="L1" board={boardFromNativeSummary(summary('a'))} />) })
    expect(screen.queryByTestId('guillotine-chop-animation')).toBeNull()
  })
})
