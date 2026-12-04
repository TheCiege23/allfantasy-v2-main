/**
 * Career and Rankings inside a league load THAT league, in place (owner, 2026-11-28: "when I click career, it takes
 * me to a different screen. it should just load the career for that league … the same goes for rankings").
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildNativeLeagueNavigation, nativeLeagueRecordLinks } from '@/lib/league/nativeLeagueNavigation'
import { LeagueRecordScreen } from '@/components/league/native/screens/LeagueRecordScreen'

const league = { id: 'L1', name: 'MLB Redraft', sport: 'MLB' } as never
const stub = (body: unknown) => vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => body })))
afterEach(() => vi.unstubAllGlobals())

describe('navigation', () => {
  it('"Your record" opens this league’s own tabs, and they are never sub-tabs', () => {
    expect(nativeLeagueRecordLinks('L1').map((l) => l.tab)).toEqual(['my_career', 'league_rankings'])
    const leaves = buildNativeLeagueNavigation(
      [{ id: 'roster', label: 'My team' }, { id: 'my_career', label: 'Your career' }, { id: 'league_rankings', label: 'Rankings' }, { id: 'standings', label: 'Standings' }],
      false,
    ).flatMap((g) => g.items.flatMap((i) => i.children.map((c) => c.id)))
    expect(leaves).not.toContain('my_career')
    expect(leaves).not.toContain('league_rankings')
    const ws = readFileSync(join(process.cwd(), 'components/league/native/NativeLeagueWorkspace.tsx'), 'utf8')
    expect(ws).toContain('if (tabs.some(tab => tab.id === item.tab)) return <button')
  })
})

describe('Your career in this league', () => {
  it('a new league says its career is built as the league plays out', async () => {
    stub({ career: { seasonsPlayed: 0, wins: 0, losses: 0, ties: 0, winRate: null, championships: 0, playoffAppearances: 0, seasons: [] }, rankings: null })
    render(<LeagueRecordScreen league={league} mode="career" />)
    expect(await screen.findByTestId('league-record-career-empty')).toBeTruthy()
    expect(screen.getByTestId('league-record-whole').getAttribute('href')).toBe('/core/career')
  })
  it('an imported league shows its seasons', async () => {
    stub({
      career: { seasonsPlayed: 2, wins: 18, losses: 8, ties: 0, winRate: 0.69, championships: 1, playoffAppearances: 2, seasons: [{ season: 2025, wins: 10, losses: 3, ties: 0, championships: 1, playoffAppearances: 1, pointsFor: 1500 }, { season: 2024, wins: 8, losses: 5, ties: 0, championships: 0, playoffAppearances: 1, pointsFor: 1400 }] },
      rankings: null,
    })
    render(<LeagueRecordScreen league={league} mode="career" />)
    await waitFor(() => expect(screen.getByTestId('league-record-seasons').querySelectorAll('li')).toHaveLength(2))
    expect(screen.getByText('18-8')).toBeTruthy()
    expect(screen.getByText('Champion')).toBeTruthy()
  })
})

describe('League rankings', () => {
  it('lists the league, marks you, and links to the whole-account rankings', async () => {
    stub({ career: null, rankings: { available: true, reason: null, week: 3, rows: [{ rosterId: 'a', rank: 1, name: 'Diamond Kings', record: '3-0', pointsFor: 300, movement: 1, isYou: false }, { rosterId: 'b', rank: 2, name: 'Team Ciege', record: '2-1', pointsFor: 280, movement: -1, isYou: true }] } })
    render(<LeagueRecordScreen league={league} mode="rankings" />)
    await waitFor(() => expect(screen.getByTestId('league-record-rankings').querySelectorAll('li')).toHaveLength(2))
    expect(screen.getByText('Team Ciege (you)')).toBeTruthy()
    expect(screen.getByTestId('league-record-whole').getAttribute('href')).toBe('/core/rankings')
  })
  it('before the first scored week it says when rankings start', async () => {
    stub({ career: null, rankings: null })
    render(<LeagueRecordScreen league={league} mode="rankings" />)
    expect((await screen.findByTestId('league-record-rankings-empty')).textContent).toMatch(/first week/)
  })
})
