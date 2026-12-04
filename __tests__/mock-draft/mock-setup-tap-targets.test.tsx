/**
 * The mock draft setup screens: every button and dropdown is at least 44px tall (the app's tap target floor).
 *
 * The option chips were `py-2 text-sm` (36px), the Back buttons `py-2 text-xs` (32px) and the league mock's three
 * dropdowns `py-2 text-sm` (36px). jsdom has no layout, so this reads the classes that set the height: `min-h-[44px]`,
 * or `py-3` on a `text-sm` control (12 + 20 + 12), or a card's `p-5`.
 */
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import MockDraftSleeperRoomClient from '@/components/mock-draft/MockDraftSleeperRoomClient'

function tapSafe(el: Element): boolean {
  const cls = ` ${el.getAttribute('class') ?? ''} `
  return cls.includes(' min-h-[44px] ') || (cls.includes(' py-3 ') && cls.includes(' text-sm ')) || cls.includes(' p-5 ')
}

function shortControls(): string[] {
  return [...document.querySelectorAll('button, select')]
    .filter((el) => !tapSafe(el))
    .map((el) => el.getAttribute('data-testid') ?? el.textContent?.trim() ?? el.tagName)
}

const manager = (slot: number) => ({
  slot, rosterId: slot, managerId: `m${slot}`, managerName: `Manager ${slot}`, avatarUrl: null, isUser: slot === 1,
  slotPredicted: false, role: null, isOrphan: false, record: { wins: 5, losses: 3, ties: 0, pointsFor: 900 },
})

beforeEach(() => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })))
  localStorage.clear()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const url = String(input)
      if (url.includes('/api/league/list')) {
        return new Response(JSON.stringify({ leagues: [{ id: 'L1', name: 'Sunday League', platform: 'sleeper', platformLeagueId: 'S1', sport: 'NFL', leagueSize: 10 }] }), { status: 200 })
      }
      if (url.startsWith('/api/mock-draft?')) {
        return new Response(
          JSON.stringify({
            league: {
              leagueId: 'L1', platformLeagueId: 'S1', leagueName: 'Sunday League', sport: 'NFL', scoring: 'PPR', isDynasty: true,
              teamCount: 10, rounds: 15, draftType: 'snake', superflex: false, managers: Array.from({ length: 10 }, (_, i) => manager(i + 1)),
              detectedUserSlot: 1, hasExplicitDraftOrder: true,
            },
          }),
          { status: 200 },
        )
      }
      return new Response(JSON.stringify({ entries: [] }), { status: 200 })
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('mock draft setup tap targets', () => {
  it('the open mock setup: every chip, the Back button and Start are 44px or taller', async () => {
    render(<MockDraftSleeperRoomClient viewerId="viewer" />)
    fireEvent.click(await screen.findByTestId('mock-draft-entry-open'))
    await screen.findByTestId('mock-draft-open-start')
    // A real check, not an empty one: the chips are on screen.
    expect(document.querySelectorAll('[data-testid^="mock-draft-open-teams-"]').length).toBeGreaterThan(3)
    expect(screen.getByTestId('mock-draft-open-league-type-best_ball')).toBeTruthy()
    expect(shortControls()).toEqual([])
  })

  it('the league mock setup: the league cards, Back, the three dropdowns, Start and Change League', async () => {
    render(<MockDraftSleeperRoomClient viewerId="viewer" />)
    fireEvent.click(await screen.findByTestId('mock-draft-entry-league'))
    fireEvent.click(await screen.findByTestId('mock-draft-league-card-L1'))
    await screen.findByTestId('mock-draft-league-start')
    await waitFor(() => expect(document.querySelectorAll('select').length).toBeGreaterThanOrEqual(2))
    expect(screen.getByTestId('mock-draft-league-seat-select')).toBeTruthy()
    expect(shortControls()).toEqual([])
  })
})
