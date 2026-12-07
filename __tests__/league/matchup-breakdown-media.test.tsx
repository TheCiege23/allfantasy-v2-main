import React from 'react'
import { NextRequest } from 'next/server'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  league: { findFirst: vi.fn(async () => ({ season: 2026, sport: 'NBA' })) },
  roster: { findFirst: vi.fn(async () => ({ redraftRosterId: 'native-team', playerData: {} })) },
  redraftRosterPlayer: { findMany: vi.fn(async () => [{ playerId: 'ri-17', playerName: 'Bench Player', team: 'BOS', position: 'SF' }]) },
  weeklyScore: { findMany: vi.fn(async () => [{ playerId: 'ri-17', points: 18.5, isStarter: false, statLine: { games_played: 2, points: 30, rebounds: 14 } }]) },
}))
vi.mock('@/lib/prisma', () => ({ prisma: db }))
vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => ({ user: { id: 'viewer' } })) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/league-access', () => ({ resolveLeagueAccess: vi.fn(async () => ({ isMember: true })) }))
vi.mock('@/lib/player-media', () => ({
  attachPlayerMediaBatch: vi.fn(async () => new Map([['ri-17', { teamAbbr: 'BOS', media: { headshotUrl: 'https://example.test/not-the-player.jpg', teamLogoUrl: 'https://example.test/bos.png' } }]])),
}))
vi.mock('@/lib/draft-room/storedPickHeadshot', () => ({
  resolveStoredHeadshotsBatch: vi.fn(async () => new Map([['ri-17', 'https://example.test/bench.jpg']])),
}))

import { GET } from '@/app/api/leagues/[leagueId]/scoring/breakdown/route'
import PlayerScoreRow from '@/components/matchups/PlayerScoreRow'

describe('standalone matchup scoring detail', () => {
  it('includes the current player identity, name-checked media and recorded stats without changing points', async () => {
    const req = new NextRequest('http://localhost/api/leagues/league/scoring/breakdown?rosterId=team&season=2026&week=2')
    const res = await GET(req, { params: Promise.resolve({ leagueId: 'league' }) })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.players).toMatchObject([{
      playerId: 'ri-17',
      name: 'Bench Player',
      sport: 'NBA',
      points: 18.5,
      isStarter: false,
      team: 'BOS',
      position: 'SF',
      headshotUrl: 'https://example.test/bench.jpg',
      teamLogoUrl: 'https://example.test/bos.png',
      statsSummary: ['PTS/G 15', 'REB/G 7'],
    }])
  })

  it('shows the player name, headshot, crest, scoring total and secondary figures', () => {
    const { container } = render(<PlayerScoreRow playerId="ri-17" name="Bench Player" team="BOS" position="SF" headshotUrl="https://example.test/bench.jpg" teamLogoUrl="https://example.test/bos.png" points={18.5} isStarter={false} statsSummary={['PTS/G 15', 'REB/G 7']} />)
    expect(screen.getByText('Bench Player')).toBeTruthy()
    expect(screen.getByText('18.50')).toBeTruthy()
    expect(screen.getByText('PTS/G 15 · REB/G 7')).toBeTruthy()
    expect([...container.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toEqual(['https://example.test/bench.jpg', 'https://example.test/bos.png'])
  })
})
