// @vitest-environment jsdom
/**
 * Player photos on dynasty screens, owner's ask 2026-11-30 ("player photos and logos"). Before: the Dynasty War
 * Room listed players as bare names, and the devy roster card showed only initials. Both now draw the shared
 * PlayerHeadshot (a photo, falling back to initials).
 */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

vi.mock('@/components/subscription/FeatureGate', () => ({ FeatureGate: ({ children }: { children: React.ReactNode }) => <>{children}</> }))
const state = vi.hoisted(() => ({ context: null as unknown }))
vi.mock('@/lib/dynasty-war-room/client', () => ({
  fetchDynastyWarRoomState: vi.fn(async () => ({ context: state.context, direction: null, needs: null })),
  analyzeDynastyWarRoomTrade: vi.fn(),
  askDynastyWarRoom: vi.fn(),
  fetchDynastyWarRoomBuySellHold: vi.fn(),
  fetchDynastyWarRoomLineup: vi.fn(),
  fetchDynastyWarRoomWaivers: vi.fn(),
  findDynastyWarRoomTrades: vi.fn(),
}))

import { DynastyWarRoomPanel } from '@/app/league/[leagueId]/tabs/dynasty/DynastyWarRoomPanel'
import { DevyPlayerCard } from '@/app/devy/components/DevyPlayerCard'

afterEach(cleanup)

const taxiKid = { playerId: '9509', playerName: 'Rookie Wideout', position: 'WR', team: 'DAL', age: 21, slotType: 'taxi' }

function context() {
  return {
    leagueId: 'L1', leagueType: 'dynasty', sport: 'NFL', season: 2026,
    scoring: { sport: 'NFL', scoringPreset: 'ppr', superflex: false, tePremium: false },
    roster: { totalStarterSlots: 0, benchSlots: 0, taxiSlots: 3, irSlots: 0, requiredByPosition: {} },
    userRosterId: 'r1', isCommissioner: false,
    teams: [{
      rosterId: 'r1', ownerId: 'u', ownerName: 'Alpha', teamName: 'Alpha', wins: 0, losses: 0, ties: 0,
      pointsFor: 0, playoffSeed: null, isUserTeam: true, players: [taxiKid], picks: [],
    }],
    freeAgents: [], rookieDraftWindows: [],
    availability: { futurePicks: 'missing' },
    freshness: { generatedAt: '2026-09-17T00:00:00Z', valuesAsOf: null, injuriesAsOf: null },
    missingDataFlags: [],
    featureAvailability: {},
  }
}

describe('the Dynasty War Room shows faces', () => {
  it('a taxi player is listed with their photo', async () => {
    state.context = context()
    render(<DynastyWarRoomPanel leagueId="L1" />)
    const watch = await screen.findByTestId('dynasty-war-room-taxi-watch')
    expect(watch.querySelectorAll('[data-testid="dynasty-war-room-face"]')).toHaveLength(1)
    expect(watch.textContent).toContain('Rookie Wideout (WR) · 21')
  })
})

describe('the devy roster card shows a photo', () => {
  it('an NFL player gets their headshot image, not only initials', () => {
    const view = render(<DevyPlayerCard variant="starter" playerId="4046" name="Pro Quarterback" position="QB" nflTeam="KC" />)
    const img = view.getByTestId('devy-card-4046').querySelector('img')
    expect(img).not.toBeNull()
    expect(img?.getAttribute('src') ?? '').toMatch(/4046/)
  })
})
