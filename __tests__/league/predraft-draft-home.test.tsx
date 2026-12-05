/**
 * The one pre-draft Draft home, for every sport, size and draft type (owner, 2026-11-28: "simple like
 * Sleeper's screen"). It replaced the "Draft setup is ready" card and the post-create share popup.
 */
import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PredraftDraftHome, type PredraftDraftHomeProps } from '@/components/league/draft-home/PredraftDraftHome'

function props(over: Partial<PredraftDraftHomeProps> = {}): PredraftDraftHomeProps {
  return {
    leagueId: 'L1',
    leagueName: 'MLB Redraft',
    sport: 'MLB',
    teamCount: 12,
    teams: [
      { id: 't1', teamName: 'Team Ciege', ownerName: 'TheCiege24', avatarUrl: null, draftPosition: 1, filled: true },
      { id: 't2', teamName: 'Team 2', ownerName: '', avatarUrl: null, draftPosition: 2, filled: false },
    ],
    draftTypeLabel: 'Snake',
    rounds: 24,
    timerSeconds: 90,
    draftDateIso: null,
    scoringLabel: 'Standard points',
    inviteUrl: 'https://x.test/join?code=ABC',
    isCommissioner: true,
    onOpenSettings: vi.fn(),
    ...over,
  }
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ config: { slots: { C: 1, '1B': 1, OF: 3, SP: 2, BN: 5 } } }) })))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('PredraftDraftHome', () => {
  it('shows the invite with the seat count, the draft facts, every seat, and the way in', async () => {
    render(<PredraftDraftHome {...props()} />)
    expect(screen.getByTestId('predraft-joined').textContent).toContain('1 of 12 joined')
    expect(screen.getByText('Snake')).toBeTruthy()
    expect(screen.getByText('90 sec per pick')).toBeTruthy()
    expect(screen.getByText('24 rounds')).toBeTruthy()
    expect(screen.getAllByTestId('predraft-team-filled')).toHaveLength(1)
    expect(screen.getAllByTestId('predraft-team-open')).toHaveLength(11)
    expect(screen.getByText('Invite 11 more friends')).toBeTruthy()
    // Filling, with no draft time: the way in waits (owner, 2026-12-05, question 3).
    expect(screen.queryByTestId('predraft-open-draft-room')).toBeNull()
    expect(screen.getByTestId('predraft-start-mock-draft').getAttribute('href')).toBe('/mock-draft?leagueId=L1&sport=mlb')
    await waitFor(() => expect(screen.getByTestId('predraft-roster').textContent).toContain('OF ×3'))
  })

  it('the invite card is one button and the link; share and QR live in the sheet only', () => {
    render(<PredraftDraftHome {...props()} />)
    expect(screen.queryByTestId('predraft-invite-qr-toggle')).toBeNull()
    expect(screen.queryByTestId('predraft-invite-share')).toBeNull()
    expect(screen.queryByTestId('invite-sheet-copy')).toBeNull()
    fireEvent.click(screen.getByTestId('predraft-invite-button'))
    expect(screen.getByTestId('invite-sheet-copy')).toBeTruthy()
  })

  it('commissioner: set draft time and Edit open the right settings', () => {
    const onOpenSettings = vi.fn()
    render(<PredraftDraftHome {...props({ onOpenSettings })} />)
    fireEvent.click(screen.getByTestId('predraft-set-draft-time'))
    expect(onOpenSettings).toHaveBeenLastCalledWith('draft')
    fireEvent.click(screen.getByTestId('predraft-open-league-settings'))
    expect(onOpenSettings).toHaveBeenLastCalledWith(null)
  })

  // Owner, 2026-12-01: the invite opened "some normal windows invite box, nothing AF specific".
  it('Invite friends opens the AllFantasy invite sheet, not the system share box', () => {
    const share = vi.fn(async () => {})
    vi.stubGlobal('navigator', { ...navigator, share })
    render(<PredraftDraftHome {...props()} />)
    fireEvent.click(screen.getByTestId('predraft-invite-button'))
    expect(share).not.toHaveBeenCalled()
    const sheet = screen.getByTestId('invite-sheet')
    expect(sheet.textContent).toContain('AllFantasy')
    expect(screen.getByTestId('league-invite-card')).toBeTruthy()
    expect(screen.getByTestId('league-invite-teams').textContent).toContain('1 of 12 teams filled')
    expect(screen.getByTestId('invite-sheet-text').getAttribute('href')).toContain(encodeURIComponent('https://x.test/join?code=ABC'))
    expect(screen.getByTestId('invite-sheet-email').getAttribute('href')).toMatch(/^mailto:\?subject=/)
    // The device's own share box is still one choice, last.
    fireEvent.click(screen.getByTestId('invite-sheet-more'))
    expect(share).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByTestId('invite-sheet-close'))
    expect(screen.queryByTestId('invite-sheet')).toBeNull()
  })

  it('a member sees no edit controls and, without an invite link, no invite block', () => {
    render(<PredraftDraftHome {...props({ isCommissioner: false, inviteUrl: '' })} />)
    expect(screen.queryByTestId('predraft-invite')).toBeNull()
    expect(screen.queryByTestId('predraft-set-draft-time')).toBeNull()
    expect(screen.queryByTestId('predraft-open-draft-settings')).toBeNull()
    expect(screen.queryByTestId('predraft-open-league-settings')).toBeNull()
  })

  it('hides the invite once every seat is filled, and reads the clock in minutes or as untimed', () => {
    const full = Array.from({ length: 4 }, (_, i) => ({ id: `t${i}`, teamName: `T${i}`, ownerName: `o${i}`, avatarUrl: null, draftPosition: i + 1, filled: true }))
    const { rerender } = render(<PredraftDraftHome {...props({ teamCount: 4, teams: full, timerSeconds: 120 })} />)
    expect(screen.queryByTestId('predraft-invite')).toBeNull()
    expect(screen.getByText('Every seat is filled')).toBeTruthy()
    expect(screen.getByText('2 min per pick')).toBeTruthy()
    rerender(<PredraftDraftHome {...props({ teamCount: 4, teams: full, timerSeconds: 0 })} />)
    expect(screen.getByText('No pick clock')).toBeTruthy()
  })

  describe('one job for each moment (league page mockup, 2026-12-05)', () => {
    const full = Array.from({ length: 4 }, (_, i) => ({ id: `t${i}`, teamName: `T${i}`, ownerName: `o${i}`, avatarUrl: null, draftPosition: i + 1, filled: true }))

    it('seats open and no draft time: "Fill your league", Share invite link is the one main button', () => {
      render(<PredraftDraftHome {...props()} />)
      expect(screen.getByTestId('predraft-draft-home').getAttribute('data-moment')).toBe('fill')
      expect(screen.getByTestId('predraft-headline').textContent).toBe('Fill your league')
      expect(screen.getByTestId('predraft-invite-button').className).toContain('bg-[#d6105a]')
      expect(screen.getAllByTestId('predraft-seat-bar')[0].children).toHaveLength(12)
      expect(screen.queryByTestId('predraft-open-draft-room')).toBeNull()
    })

    it('every seat filled: "Draft day", Enter draft room is the main button and there is no invite', () => {
      render(<PredraftDraftHome {...props({ teamCount: 4, teams: full })} />)
      expect(screen.getByTestId('predraft-headline').textContent).toBe('Draft day')
      expect(screen.getByTestId('predraft-open-draft-room').getAttribute('href')).toBe('/league/L1/draft')
      expect(screen.queryByTestId('predraft-invite')).toBeNull()
    })

    it('a draft time set with seats still open: Enter draft room leads, the invite steps down to an outline', () => {
      const soon = new Date(Date.now() + 3 * 3600_000).toISOString()
      render(<PredraftDraftHome {...props({ draftDateIso: soon })} />)
      expect(screen.getByTestId('predraft-headline').textContent).toBe('Draft day')
      expect(screen.getByTestId('predraft-open-draft-room')).toBeTruthy()
      expect(screen.getByTestId('predraft-invite-button').className).not.toContain('bg-[#d6105a]')
      expect(screen.getByTestId('predraft-countdown').textContent).toMatch(/Starts in\s*(2h 5\dm|3h 0m)/)
    })

    it('says the team count once, in the headline, not as a draft fact or a settings row', () => {
      render(<PredraftDraftHome {...props()} />)
      expect(screen.queryByText('12 teams')).toBeNull()
      expect(screen.getByTestId('predraft-draft-home').textContent?.match(/\b12 teams\b/g) ?? []).toHaveLength(0)
    })

    it('a door the commissioner opens stays open next time, per league', () => {
      window.localStorage.clear()
      const { unmount } = render(<PredraftDraftHome {...props()} />)
      const door = screen.getByTestId('predraft-door-seats') as HTMLDetailsElement
      expect(door.open).toBe(false)
      door.open = true
      fireEvent(door, new Event('toggle'))
      expect(JSON.parse(window.localStorage.getItem('af-predraft-doors:L1') ?? '[]')).toEqual(['seats'])
      unmount()
      render(<PredraftDraftHome {...props()} />)
      expect((screen.getByTestId('predraft-door-seats') as HTMLDetailsElement).open).toBe(true)
      window.localStorage.clear()
    })
  })
})
