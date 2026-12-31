/**
 * The FantasyCalc chart is NFL, keyed by Sleeper id, and Sleeper reuses its numbers across sports.
 *
 * On 2026-12-31 the live Player Finder priced Anthony Edwards (Sleeper NBA 2133) at 1,714: Davante Adams's
 * price (Sleeper NFL 2133). It drew Adams's value line, said an NBA team "needs QB", and credited FantasyCalc.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/core/players',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode } & Record<string, unknown>) => (
    <a href={href} {...(rest as Record<string, string>)}>
      {children}
    </a>
  ),
}))

const h = vi.hoisted(() => ({ leagues: [] as Array<Record<string, unknown>>, getMarketValues: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { league: { findMany: vi.fn(async () => h.leagues) } } }))
vi.mock('@/lib/trade-intel/marketValueService', async () => ({
  ...(await vi.importActual<typeof import('@/lib/trade-intel/marketValueService')>('@/lib/trade-intel/marketValueService')),
  getMarketValues: h.getMarketValues,
}))

import PlayerFinder from '@/components/core-app/screens/PlayerFinder'
import { loadLeagueValueMap } from '@/lib/core-app/playerDepth'
import type { PlayerDetail } from '@/lib/core-app/playerFinder'
import { usesNflPrices } from '@/lib/trade-intel/nflPrices'

/** Edwards in the NBA, Adams in the NFL: one number. */
const SHARED_ID = '2133'
const CHART = {
  version: 1, fetchedAt: '2026-12-31T12:00:00Z', source: 'fantasycalc', mode: 'dynasty', bestBallNote: null, numQbs: 2, numTeams: 12, ppr: 0,
  bySleeperId: { [SHARED_ID]: { name: 'Davante Adams', sleeperId: SHARED_ID, position: 'WR', value: 1714, overallRank: 120, trend30Day: -40 } },
  byPick: {},
}

beforeEach(() => {
  h.leagues = []
  h.getMarketValues.mockReset().mockResolvedValue(CHART)
})
afterEach(cleanup)

describe('usesNflPrices', () => {
  it('is NFL only, whatever the case, and a row with no sport is NFL', () => {
    for (const s of ['NFL', 'nfl', ' Nfl ', '', null, undefined]) expect(usesNflPrices(s), String(s)).toBe(true)
    for (const s of ['NBA', 'nba', 'NHL', 'MLB', 'NCAAB', 'NCAAF', 'SOCCER']) expect(usesNflPrices(s), s).toBe(false)
  })
})

describe('the league value table', () => {
  it('gives an NBA league no football price, and never asks for the chart', async () => {
    h.leagues = [{ id: 'nba', settings: {}, leagueType: 'Dynasty', sport: 'NBA' }]
    const out = await loadLeagueValueMap([SHARED_ID], ['nba'])
    expect(out.has('nba')).toBe(false)
    expect(h.getMarketValues).not.toHaveBeenCalled()
  })

  it('[control] the same number in an NFL league is Davante Adams, priced', async () => {
    h.leagues = [
      { id: 'nba', settings: {}, leagueType: 'Dynasty', sport: 'NBA' },
      { id: 'nfl', settings: {}, leagueType: 'Dynasty', sport: 'NFL' },
    ]
    const out = await loadLeagueValueMap([SHARED_ID], ['nba', 'nfl'])
    expect(out.get('nfl')?.get(SHARED_ID)?.base).toBe(1714)
    expect(out.has('nba')).toBe(false)
  })
})

describe('Player Finder', () => {
  const none = { available: false, reason: 'none on file' }
  const detail = (sport: string, name: string, team: string, position: string) =>
    ({
      player: { externalId: 'x', sport, source: 'sleeper', sleeperId: SHARED_ID, name, position, team, imageUrl: null, number: 5, rosteredIn: 0, platforms: [] },
      identityResolved: true,
      bio: { height: null, weight: null, age: 25, college: null },
      injury: none, seasonStats: none, projection: none, afBaseline: none, game: none, nextGames: none, snapShare: none, positionRank: none,
      leagues: { available: true, data: [] },
      kickoffs: {},
      scheduleWeek: null,
      kickoffsUnresolved: 0,
      impact: { available: true, data: [] },
      recommendedMoves: { available: true, data: [] },
      freshness: { label: '1m ago', stale: false },
      rosterCoverage: { unmatched: [] },
    }) as unknown as PlayerDetail
  const VIEW = {
    leagueId: 'L1', leagueName: 'Road To Glory', platform: 'sleeper', sport: null, platformLeagueId: '1', season: 2026,
    ownership: { kind: 'other', slot: 'BENCH', owner: { teamName: 'Lakers', ownerName: 'maestro', avatarUrl: null, externalId: '1', record: null } },
    format: null, afPoints: none, positionRank: none, yourTeam: { teamName: 'Chimmy Me', externalId: '2' }, rosterCount: 12, coverage: { sampled: 10, matched: 10, fraction: 1, usable: true },
  }
  const show = (d: PlayerDetail, extra: Record<string, unknown>) => {
    const props = { query: d.player.name, matches: [d.player], detail: d, leagueCount: 1, nowIso: '2026-12-31T17:00:00.000Z', leagueView: VIEW, ...extra }
    return render(<PlayerFinder {...(props as never as React.ComponentProps<typeof PlayerFinder>)} />).container
  }
  const PANEL = { tradeVisual: { available: false, reason: 'no market values are loaded for this league’s format yet, so a package cannot be priced' } }
  const LOCKED = {
    depthAccess: {
      depth: 'player_depth', unlocked: false, live: true, preLaunchFree: false, planName: 'AF Pro', label: 'Player deep dives',
      upgradePath: '/upgrade?plan=pro', startsAt: '2026-10-15T00:00:00.000Z',
    },
  }
  const edwards = detail('NBA', 'Anthony Edwards', 'MIN', 'SG')
  const adams = detail('NFL', 'Davante Adams', 'LAR', 'WR')

  it('draws the football trade panel for a football player only', () => {
    expect(show(edwards, PANEL).querySelector('.af-pf-tv')).toBeNull()
    cleanup()
    expect(show(adams, PANEL).querySelector('.af-pf-tv')).not.toBeNull()
  })

  it('does not sell an NBA reader a trade panel that is never drawn for him', () => {
    expect(show(edwards, LOCKED).textContent).not.toMatch(/trading for (Anthony )?Edwards/i)
    cleanup()
    expect(show(adams, LOCKED).textContent).toMatch(/trading for (Davante )?Adams/i)
  })
})
