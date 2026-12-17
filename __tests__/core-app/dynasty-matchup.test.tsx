import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { importedBrackets, warPlan, type Postseason } from '@/lib/core-app/postseason'
import { reserveSlots, seasonPair, seriesRecord } from '@/lib/core-app/dynastyMatchup'
import { ReserveRows, SeriesHistory } from '@/components/core-app/screens/MatchupDetails'
import { Bracket } from '@/components/core-app/screens/DynastyPostseason'

const base: Postseason = { championship: [], consolation: [], status: null, seed: 8, start: 15, week: 15, deadline: 13, spots: 6 }

describe('Dynasty matchup', () => {
  it('shows occupied and open IR slots without truncating over-capacity rosters', () => {
    const reserves = reserveSlots({ reserve_slots: 2 }, ['A'], ['B', 'C'])
    const html = renderToStaticMarkup(<ReserveRows reserves={reserves} />)
    expect(html).toContain('IR 2')
    expect(html).toContain('Open')
    expect(html).toContain('>C<')
    expect(reserveSlots({ irSlots: 1 }, [], ['A', 'B']).capacity).toBe(2)
  })
  it('requires both historical owners and rejects duplicate identities', () => {
    const rows = [{ ownerId: 'mine', rosterId: 9 }, { ownerId: 'rival', rosterId: 2 }]
    expect(seasonPair(rows, 'mine', 'rival')).toEqual({ a: '9', b: '2' })
    expect(seasonPair([...rows, rows[0]], 'mine', 'rival')).toBeNull()
    expect(seasonPair(rows, 'mine', 'previous')).toBeNull()
  })
  it('shows scores from more than five meetings in descending order', () => {
    const record = seriesRecord(Array.from({ length: 7 }, (_, i) => ({ season: 2020 + i, week: 4, you: i, them: 3 })))
    expect(record).toMatchObject({ wins: 3, ties: 1, losses: 3 })
    const html = renderToStaticMarkup(<SeriesHistory title="History" headToHead={record} opponent="Austin" season={2026} />)
    expect(html.indexOf('2026 · Week')).toBeLessThan(html.indexOf('2020 · Week'))
    expect(html).toContain('0.00 – 3.00')
  })
  it('keeps the championship path separate from the lower bracket and placement games', () => {
    const structure = {
      winnersBracket: [
        { round: 1, matchup: 1, team1: 1, team2: 2, winner: 1 },
        { round: 2, matchup: 2, placement: 1, team1: 1, team2: 3 },
        { round: 2, matchup: 3, placement: 3, team1: 2, team2: 4 },
      ],
      losersBracket: [{ round: 1, matchup: 1, team1: 5, team2: 6 }],
    }
    const names = new Map([['1', 'Austin'], ['5', 'SF TEP']])
    const result = importedBrackets(structure, names, '5')
    expect(result.status).toBe('eliminated')
    expect(importedBrackets(structure, names, '1').status).toBe('contention')
    expect(result.championship).toHaveLength(3)
    const html = renderToStaticMarkup(<Bracket title="Consolation" games={result.consolation} />)
    expect(html).toContain('SF TEP · You')
    expect(html).not.toContain('Austin')
  })
  it('never eliminates from standings alone', () => {
    expect(warPlan(base)[0]).toContain('Confirm')
    expect(warPlan({ ...base, status: 'competing' })[0]).toContain('Advance')
    expect(warPlan({ ...base, status: 'eliminated' })[0]).toContain('next season')
  })
})
