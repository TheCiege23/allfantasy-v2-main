// @vitest-environment jsdom
/**
 * Where `/c2c/[leagueId]/matchup` goes (2026-12-27).
 *
 * That screen reads two things: AllFantasy's own matchup table, and the scores of the old C2C setup (`C2CLeague`). A
 * league played on another platform has no rows in the first, and a C2C league made in the create wizard has none in the
 * second, so both got an empty screen. Their game is on the league page's Matchup tab, so they are sent there.
 */
import React from 'react'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ session: vi.fn(), league: vi.fn(), oldSetup: vi.fn() }))

vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`)
  },
}))
vi.mock('next-auth', () => ({ getServerSession: h.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: { league: { findUnique: h.league }, c2CLeague: { findUnique: h.oldSetup } } }))
vi.mock('@/app/c2c/[leagueId]/matchup/C2CMatchupClient', () => ({
  C2CMatchupClient: ({ leagueId, userId }: { leagueId: string; userId: string }) => <p>{`old screen ${leagueId} ${userId}`}</p>,
}))

import C2CMatchupPage from '@/app/c2c/[leagueId]/matchup/page'
import { getLeagueTabsForViewer } from '@/app/league/[leagueId]/LeagueTabs'

const open = () => C2CMatchupPage({ params: Promise.resolve({ leagueId: 'lg 1' }) })

beforeEach(() => {
  vi.clearAllMocks()
  h.session.mockResolvedValue({ user: { id: 'user-1' } })
  h.league.mockResolvedValue({ platform: 'allfantasy' })
  h.oldSetup.mockResolvedValue({ id: 'c2c-1' })
})
afterEach(cleanup)

describe('/c2c/[leagueId]/matchup', () => {
  it.each([
    ['a league played on Sleeper, even with the old C2C setup', 'sleeper', { id: 'c2c-1' }],
    ['a league played on Fantrax', 'fantrax', null],
    ['a C2C league made in the create wizard', 'allfantasy', null],
  ])('🛑 %s goes to the league’s own Matchup tab', async (_name, platform, oldSetup) => {
    h.league.mockResolvedValue({ platform })
    h.oldSetup.mockResolvedValue(oldSetup)
    await expect(open()).rejects.toThrow('REDIRECT /league/lg%201?view=matchups')
  })

  // The two sports a C2C league can be. A link to a tab that is not there would open the league's home instead.
  it.each([['NFL'], ['NBA']])('the %s league page has the tab the link names', (sport) => {
    expect(getLeagueTabsForViewer(sport, false).map((tab) => tab.id)).toContain('matchups')
  })

  it('[control] an AllFantasy league on the old C2C setup keeps its screen', async () => {
    render(await open())
    expect(screen.getByText('old screen lg 1 user-1')).toBeTruthy()
  })

  it('[control] a signed-out reader is asked to sign in first, and no league is read', async () => {
    h.session.mockResolvedValue(null)
    await expect(open()).rejects.toThrow(`REDIRECT /login?callbackUrl=${encodeURIComponent('/c2c/lg 1/matchup')}`)
    expect(h.league).not.toHaveBeenCalled()
  })
})
