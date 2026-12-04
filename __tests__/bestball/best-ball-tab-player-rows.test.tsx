/**
 * Best ball audit item D (docs/audits/best-ball-audit-2026-12-03.md): the Best Ball tab's player rows show
 * each player's photo, open the league's player card when tapped, and the "Didn't count" list says how many
 * points were left on the bench.
 *
 * The card (app/league/[leagueId]/components/PlayerStatCard.tsx) reads Sleeper's player map, which exists for
 * NFL and NBA only, so other sports keep the photo but stay plain rows instead of opening "Unknown player".
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { BestBallTab, benchPointsTotal, bestBallRowsOpenCard } from '@/app/league/[leagueId]/tabs/BestBallTab'

describe('benchPointsTotal', () => {
  it('adds the points of everyone who did not count, skipping players with no stats yet', () => {
    expect(benchPointsTotal([{ points: 12.4 }, { points: null }, { points: 9.15 }, { points: 0 }])).toBe(21.55)
  })
  it('is null when nobody on the list has scored, so an unplayed week shows no "0.00"', () => {
    expect(benchPointsTotal([{ points: null }, { points: null }])).toBeNull()
    expect(benchPointsTotal([])).toBeNull()
  })
  it('a scored zero is a real total, not "nothing yet"', () => {
    expect(benchPointsTotal([{ points: 0 }, { points: null }])).toBe(0)
  })
})

describe('bestBallRowsOpenCard', () => {
  it('opens the card only where the card can name the player: native NFL and NBA leagues', () => {
    expect(bestBallRowsOpenCard('NFL', 'native')).toBe(true)
    expect(bestBallRowsOpenCard('nba', 'native')).toBe(true)
    expect(bestBallRowsOpenCard('MLB', 'native')).toBe(false)
    expect(bestBallRowsOpenCard('NHL', 'native')).toBe(false)
    expect(bestBallRowsOpenCard('NFL', 'imported')).toBe(false)
    expect(bestBallRowsOpenCard('NFL', undefined)).toBe(false)
  })
})

const settings = { mode: 'standard', draftMode: 'snake', contestStructure: 'season_long', matchupFormat: 'head_to_head', waiversEnabled: false, tradesEnabled: false, substitutionsEnabled: false, playoffTeams: 4 }
function bodyFor(sport: string, bench: Array<{ playerId: string; name: string; points: number | null }>) {
  return {
    league: { id: 'L1', name: 'L', sport, season: 2026, summary: '', settings, profile: { label: sport, scoringPeriod: 'weekly', recommendedRosterSize: 18, lineupSlots: [], notes: [] } },
    source: 'native',
    selectedWeek: 3,
    weeksAvailable: [1, 2, 3],
    viewerRosterIds: ['R1'],
    lineups: [
      {
        rosterId: 'R1', teamName: 'My Team', totalPoints: 52.3, winLoss: null, status: 'final',
        starters: [
          { playerId: '4984', name: 'Josh Allen', position: 'QB', team: 'BUF', points: 30.1, slot: 'QB' },
          { playerId: '9509', name: 'Bijan Robinson', position: 'RB', team: 'ATL', points: 22.2, slot: 'RB' },
        ],
        bench: bench.map((b) => ({ ...b, position: 'WR', team: 'CIN', reason: 'A higher scorer filled each slot he fits.' })),
      },
    ],
    rosterComposition: [
      { rosterId: 'R1', teamName: 'My Team', playerCount: 2, players: [
        { playerId: '4984', name: 'Josh Allen', position: 'QB', team: 'BUF', reserve: false },
        { playerId: '9509', name: 'Bijan Robinson', position: 'RB', team: 'ATL', reserve: false },
      ] },
    ],
    standings: [],
    history: [],
  }
}

function stubFetch(body: unknown) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    // The headshot resolver (NFL photos) answers "no better photo", so the row keeps the Sleeper one.
    if (String(url).includes('/resolve-headshot')) return { ok: true, json: async () => ({ headshotUrl: null }) }
    return { ok: true, json: async () => body }
  }))
}

describe('the Best Ball tab player rows', () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })

  describe('a native NFL league', () => {
    beforeEach(() => stubFetch(bodyFor('NFL', [
      { playerId: '7564', name: "Ja'Marr Chase", points: 18.4 },
      { playerId: '8146', name: 'Garrett Wilson', points: 6.1 },
      { playerId: '9999', name: 'Late Game Guy', points: null },
    ])))

    it('every counted player has his photo, and tapping the row opens his card', async () => {
      const open = vi.fn()
      render(<BestBallTab leagueId="L1" sport="NFL" onPlayerClick={open} />)
      const card = await screen.findByTestId('bestball-lineup-card')
      const rows = within(card).getAllByTestId('bestball-player-row').slice(0, 2)
      expect(rows.map((r) => r.querySelector('img')?.getAttribute('alt'))).toEqual(['Josh Allen', 'Bijan Robinson'])
      expect(rows.every((r) => r.tagName === 'BUTTON')).toBe(true)
      fireEvent.click(rows[1]!)
      expect(open).toHaveBeenCalledWith('9509')
    })

    it('the "Didn\'t count" line says the points left on the bench, and each bench row opens its card', async () => {
      const open = vi.fn()
      render(<BestBallTab leagueId="L1" sport="NFL" onPlayerClick={open} />)
      await screen.findByTestId('bestball-lineup-card')
      // 18.40 + 6.10; the player still waiting on stats adds nothing.
      expect(screen.getByTestId('bestball-bench-total').textContent).toMatch(/24\.50\s*pts left on the bench/)
      const benchRows = screen.getAllByTestId('bestball-bench-row')
      expect(benchRows).toHaveLength(3)
      expect(benchRows[0]!.querySelector('img')?.getAttribute('alt')).toBe("Ja'Marr Chase")
      fireEvent.click(within(benchRows[0]!).getByRole('button'))
      expect(open).toHaveBeenCalledWith('7564')
    })

    it('Rosters: each player has his photo and opens his card', async () => {
      const open = vi.fn()
      render(<BestBallTab leagueId="L1" sport="NFL" onPlayerClick={open} />)
      await screen.findByTestId('bestball-lineup-card')
      fireEvent.click(screen.getByTestId('bestball-sub-roster'))
      const roster = screen.getByTestId('bestball-roster-card')
      const rows = within(roster).getAllByTestId('bestball-player-row')
      expect(rows.map((r) => r.querySelector('img')?.getAttribute('alt'))).toEqual(['Josh Allen', 'Bijan Robinson'])
      fireEvent.click(within(roster).getByRole('button', { name: /Bijan Robinson.*Open Bijan Robinson's player card/ }))
      expect(open).toHaveBeenCalledWith('9509')
    })

    it('without a card to open (no handler), the rows stay plain rows', async () => {
      render(<BestBallTab leagueId="L1" sport="NFL" />)
      const card = await screen.findByTestId('bestball-lineup-card')
      expect(within(card).getAllByTestId('bestball-player-row').every((r) => r.tagName === 'DIV')).toBe(true)
    })
  })

  it('an MLB league keeps the photos but no row opens the card (it would read "Unknown player")', async () => {
    stubFetch(bodyFor('MLB', [{ playerId: 'm1', name: 'Bench Bat', points: 4 }]))
    const open = vi.fn()
    render(<BestBallTab leagueId="L1" sport="MLB" onPlayerClick={open} />)
    const card = await screen.findByTestId('bestball-lineup-card')
    const rows = within(card).getAllByTestId('bestball-player-row')
    expect(rows.every((r) => r.tagName === 'DIV')).toBe(true)
    expect(within(card).queryByRole('button', { name: /player card/ })).toBeNull()
    fireEvent.click(rows[0]!)
    expect(open).not.toHaveBeenCalled()
    expect(screen.getByTestId('bestball-bench-total').textContent).toMatch(/4\.00\s*pts left on the bench/)
  })

  it('the league page hands the tab its player card (the same one every other tab opens)', () => {
    const shell = readFileSync(path.join(process.cwd(), 'app/league/[leagueId]/LeagueShell.tsx'), 'utf8')
    expect(shell).toMatch(/^\s*return <BestBallTab [^\n]*onPlayerClick=\{onPlayerClick\}[^\n]*\/>/m)
  })

  it('a week nobody on the bench has scored yet shows no bench total', async () => {
    stubFetch(bodyFor('NFL', [{ playerId: 'x1', name: 'Sunday Night', points: null }]))
    render(<BestBallTab leagueId="L1" sport="NFL" onPlayerClick={vi.fn()} />)
    await screen.findByTestId('bestball-lineup-card')
    expect(screen.getByText(/Didn.t count \(1\)/)).toBeTruthy()
    expect(screen.queryByTestId('bestball-bench-total')).toBeNull()
  })
})
