// @vitest-environment jsdom
/** The chop plays for the manager who was chopped, once per league and week (components/guillotine/ChoppedReveal.tsx). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { chopSeenWeek } from '@/components/guillotine/chopSeen'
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
    expect(screen.getByText('Taco Tuesday FC')).toBeTruthy()
    expect(screen.getByText('Out of the league in week 5')).toBeTruthy()
  })

  it('does not play again once seen for that league and week', async () => {
    window.localStorage.setItem('af:guilly-chopped-seen:L1:5', '1')
    await act(async () => { render(<ChoppedReveal leagueId="L1" board={boardFromNativeSummary(summary('me'))} />) })
    expect(screen.queryByTestId('guillotine-chop-animation')).toBeNull()
  })

  it('is seen when the blade lands, not when it opens, and settles the same chop further down the page', async () => {
    vi.useFakeTimers()
    try {
      await act(async () => { render(<ChoppedReveal leagueId="L1" board={boardFromNativeSummary(summary('me'))} />) })
      expect(window.localStorage.getItem('af:guilly-chopped-seen:L1:5')).toBeNull()
      await act(async () => { vi.advanceTimersByTime(1000) })
      expect(window.localStorage.getItem('af:guilly-chopped-seen:L1:5')).toBe('1')
      expect(chopSeenWeek('L1')).toBe(5)
      // It waits to be read: nothing closes it but the viewer.
      await act(async () => { vi.advanceTimersByTime(60_000) })
      expect(screen.getByTestId('guillotine-chop-animation')).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('is a dialog with a way out: Esc, the close button, and the page is told when it opens and closes', async () => {
    const onOpenChange = vi.fn()
    await act(async () => { render(<ChoppedReveal leagueId="L1" board={boardFromNativeSummary(summary('me'))} onOpenChange={onOpenChange} />) })
    const dialog = screen.getByRole('dialog', { name: "You've been chopped" })
    expect(document.activeElement).toBe(dialog)
    expect(screen.getByTestId('guillotine-chop-close')).toBeTruthy()
    await act(async () => { fireEvent.keyDown(document, { key: 'Escape' }) })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(onOpenChange.mock.calls.map((c) => c[0])).toEqual([true, false])
  })

  it('[control] never for a manager still alive', async () => {
    await act(async () => { render(<ChoppedReveal leagueId="L1" board={boardFromNativeSummary(summary('a'))} />) })
    expect(screen.queryByTestId('guillotine-chop-animation')).toBeNull()
  })
})
