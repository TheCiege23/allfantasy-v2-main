import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { PirateHome } from '@/components/pirate/PirateHome'
import { pirateState } from '@/app/e2e/pirate-league/fixtures'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Pirate Deck', () => {
  it.each(['NFL', 'NBA', 'MLB', 'NHL', 'NCAAF', 'NCAAB', 'SOCCER'])(
    'shows only the selected scoring period and uses sport-scoped artwork for %s',
    async (sport) => {
      const dashboard = pirateState('winner')
      const headshot = 'https://example.test/portrait.jpg'
      const logo = 'https://example.test/team.png'
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          ...dashboard,
          league: { ...dashboard.league, sport },
          claimEligibility: { c1: ['q3'] },
          playerPresentation: {
            q3: { playerId: 'q3', playerName: 'Breece Hall', team: 'NYJ', position: 'RB',
              headshotUrl: headshot, teamLogoUrl: logo,
              weeks: { 6: { points: 0, stats: ['Recorded result'] }, 5: { points: 200, stats: [] } },
            },
          },
        }),
      }))
      render(<PirateHome leagueId="league" isCommissioner={false} />)
      fireEvent.change(await screen.findByLabelText('Player to claim'), { target: { value: 'q3' } })
      expect(screen.getByText('Week 6 · 0 pts · Recorded result')).toBeTruthy()
      expect(screen.queryByText(/200 pts/)).toBeNull()
      expect(document.querySelector('img[src="' + headshot + '"]')).toBeTruthy()
      expect(document.querySelector('img[src="' + logo + '"]')).toBeTruthy()
    },
  )
  it('shows the saved private ranking and submits the manager’s new order', async () => {
    const dashboard = {
      ...pirateState('quiet'),
      advanceClaim: { opponentId: 'r-rival', playerIds: ['q3', 'q1'] },
    }
    const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => dashboard })
    vi.stubGlobal('fetch', fetch)
    render(<PirateHome leagueId="league" isCommissioner={false} />)
    expect(await screen.findByText('1. Breece Hall')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'Move up' })[1]!)
    expect(screen.getByText('1. Lamar Jackson')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Save private picks' }))
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/leagues/league/pirate/protections', expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ action: 'rank_claim', rosterId: 'r-mine', week: 7, playerIds: ['q1', 'q3'] }),
    })))
  })

  it.each([null, 'Bench Player', 'joint'])('shows commissioner recovery and the exact verified pickup option (drop: %s)', async (dropPlayerName) => {
    const joint = dropPlayerName === 'joint'
    const dashboard = {
      league: { id: 'league', name: 'Sea Wolves', sport: 'NFL', rosterLimit: 1 },
      rules: { protectionLimit: 3, claimHours: 24, playoffClaims: false },
      season: { playoffStartWeek: 15 },
      week: 9,
      lockAt: '2026-10-29T16:00:00.000Z',
      canEditProtections: false,
      myRosterId: 'winner',
      rosters: [
        { id: 'winner', ownerId: 'commissioner', ownerName: 'Captain', teamName: 'Sea Wolves', players: [
          { id: 'a', playerId: 'a', playerName: 'First Player', position: 'WR', team: 'A', slotType: 'BENCH' },
          { id: 'b', playerId: 'b', playerName: 'Second Player', position: 'RB', team: 'B', slotType: 'BENCH' },
        ] },
        { id: 'loser', ownerId: 'other', ownerName: 'Rival', teamName: 'The Rivals', players: [
          { id: 'c', playerId: 'c', playerName: 'Claimable Player', position: 'QB', team: 'C', slotType: 'BENCH' },
        ] },
      ],
      protections: [],
      lineupRulings: [{ claimId: 'claim', source: 'automatic', decision: 'forfeit', reason: 'A legal lineup was available from a verified pickup.' }],
      lineupEvidence: { claim: { decision: 'forfeit', reason: 'One verified pickup could complete the lineup.', issues: ['QB: 1 empty'],
        eventAt: '2026-10-26T00:20:00Z', snapshotCount: 2, snapshot: { capturedAt: '2026-10-26T00:22:00Z',
          injurySyncAt: '2026-10-26T00:15:00Z', lineupCertified: true, waiverWitnessCount: 1,
          scoringDay: joint ? '2026-10-25' : null,
          movePlans: joint ? [{ checkedAt: '2026-10-26T00:18:00Z', steps: [
            { kind: 'pickup', playerName: 'Verified Free QB', fromSlot: null, dropPlayerName: 'Bench Player' },
            { kind: 'activate', playerName: 'Reserve Player', fromSlot: 'TAXI', dropPlayerName: null },
          ] }] : [], players: [
            { playerId: 'free-qb', playerName: 'Verified Free QB', slotType: 'WAIVER', injuryStatus: null,
              kickoffAt: '2026-10-26T00:20:00Z', availabilityKnown: true, waiverVerified: true, dropPlayerName, jointPlanOnly: joint },
          ] } } },
      claims: [{ id: 'claim', week: 8, winnerRosterId: 'winner', loserRosterId: 'loser', playerId: null,
        offeredPlayerId: null, counterPlayerId: null, status: 'awaiting_selection', deadlineAt: null,
        transferredAt: null, resolutionNote: null }],
    }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => dashboard }))
    render(<PirateHome leagueId="league" isCommissioner />)
    await waitFor(() => expect(screen.getByTestId('pirate-roster-overflow').textContent).toMatch(/Free 1 spot/))
    // The commissioner is this claim's winner, so the review is folded and says it needs a look (2026-11-24).
    expect(screen.getByText('Commissioner review · needs a look')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Start response window' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Void claim' })).toBeTruthy()
    expect(screen.getByText(/Automatic lineup ruling/)).toBeTruthy()
    fireEvent.click(screen.getByText(/Captured lineup evidence/))
    expect(screen.getByText('Verified Free QB')).toBeTruthy()
    expect(screen.getByText(joint ? /Available only as part of the verified move plan/ : dropPlayerName ? /add this player and drop Bench Player/ : /Verified immediate pickup before this lock/)).toBeTruthy()
    expect(screen.getByText(/Evidence collection does not move players/)).toBeTruthy()
    if (joint) {
      expect(screen.getByText(/Daily lineup: 2026-10-25/)).toBeTruthy()
      expect(screen.getByText(/Activate Reserve Player from TAXI/)).toBeTruthy()
      expect(screen.getByText(/Add Verified Free QB and drop Bench Player/)).toBeTruthy()
    }
  })
})
