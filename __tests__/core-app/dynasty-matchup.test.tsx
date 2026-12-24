import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const h = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useOptionalLanguage: () => ({ language: h.language, setLanguage: () => {}, t: (k: string) => k, tInterpolate: (k: string) => k }),
}))
beforeEach(() => { h.language = 'en' })

import { importedBrackets, warPlan, type Postseason } from '@/lib/core-app/postseason'
import { reserveSlots, seasonPair, seriesRecord, seriesSummary, type ReservePlayer } from '@/lib/core-app/dynastyMatchup'
import { longerAbsence, playerStatusCode, shortReason, statusTone } from '@/lib/core-app/playerStatusTag'
import { ReserveRows, SeriesHistory } from '@/components/core-app/screens/MatchupDetails'
import { Bracket } from '@/components/core-app/screens/DynastyPostseason'

const base: Postseason = { championship: [], consolation: [], status: null, seed: 8, start: 15, week: 15, deadline: 13, spots: 6 }

const p = (name: string, more: Partial<ReservePlayer> = {}): ReservePlayer => ({ id: name, name, ...more })
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

describe('Dynasty matchup', () => {
  it('names who is on injured reserve and why, and never drops a player over the limit', () => {
    const reserves = reserveSlots({ reserve_slots: 1 },
      { ir: [p('A', { position: 'RB', team: 'CLE', status: 'Injured Reserve', detail: 'Knee' })], taxi: [] },
      { ir: [p('B', { status: 'Questionable' }), p('C')], taxi: [] })
    const html = renderToStaticMarkup(<ReserveRows reserves={reserves} sport="NFL" you="Mine" opponent="Theirs" />)
    expect(text(html)).toContain('Mine 1 of 1 used')
    expect(text(html)).toContain('RB · CLE Injured reserve · Knee')
    expect(text(html)).toContain('Theirs 2 of 1 used')
    expect(html).toContain('>C<')
    expect(html).toContain('data-tone="out"')
    expect(html).toContain('data-tone="risk"')
    expect(html).not.toContain('Taxi')
  })
  it('folds the taxi squad under injured reserve, and shows it alone in a league with no IR', () => {
    const none = { ir: [], taxi: [] }
    const taxi = { ir: [], taxi: [p('Rookie')] }
    const html = renderToStaticMarkup(<ReserveRows reserves={reserveSlots({ taxi_slots: 3 }, taxi, none)} />)
    expect(html).toContain('<details>')
    expect(text(html)).toContain('Taxi squad 1 player')
    expect(text(html)).toContain('1 of 3 used')
    expect(html).not.toContain('Injured reserve')
    expect(renderToStaticMarkup(<ReserveRows reserves={reserveSlots({}, none, none)} />)).toBe('')
    // An empty list is worth a row only where the league has the spots.
    expect(text(renderToStaticMarkup(<ReserveRows reserves={reserveSlots({ irSlots: 2 }, none, none)} />))).toContain('Nobody here')
  })
  it('draws nothing for the name-only shape an older page may still hold', () => {
    expect(renderToStaticMarkup(<ReserveRows reserves={{ you: ['A'], opponent: ['B'], capacity: 1 } as never} />)).toBe('')
  })
  it('reads injured-reserve and taxi spots wherever the platform keeps them', () => {
    const none = { ir: [], taxi: [] }
    const slots = (s: unknown) => { const r = reserveSlots(s, none, none); return [r.irSlots, r.taxiSlots] }
    expect(slots({ reserve_slots: 2, taxi_slots: 4 })).toEqual([2, 4])
    expect(slots({ sleeper: { settings: { reserve_slots: 3 } } })).toEqual([3, null])
    expect(slots({ roster_positions: ['QB', 'IR', 'IL'] })).toEqual([2, null])
    expect(slots(null)).toEqual([null, null])
  })
  it('keeps injured reserve when this week’s report only says out', () => {
    expect(longerAbsence('Out', 'Injured Reserve')).toBe('Injured Reserve')
    expect(longerAbsence('Questionable', 'Active')).toBe('Questionable')
    expect(longerAbsence(null, 'Active')).toBeNull()
    expect([playerStatusCode('IR'), playerStatusCode('Out'), playerStatusCode('Active')]).toEqual(['IR', 'OUT', null])
    expect([statusTone('IR'), statusTone('Q')]).toEqual(['out', 'risk'])
    // "Questionable · questionable" says one thing twice.
    expect(shortReason('questionable', 'Questionable')).toBeNull()
    expect(shortReason('Knee', 'Out')).toBe('Knee')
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
    expect(html.indexOf('<h3>2026')).toBeGreaterThan(-1)
    expect(html.indexOf('<h3>2026')).toBeLessThan(html.indexOf('<h3>2020'))
    expect(html).toContain('0.00 – 3.00')
    // Three seasons open, the rest one tap away.
    expect(html.indexOf('<h3>2024')).toBeLessThan(html.indexOf('<details>'))
    expect(html.indexOf('<h3>2023')).toBeGreaterThan(html.indexOf('<details>'))
    expect(html).toContain('Show 4 earlier seasons')
  })
  it('says who leads, the run you are on and the average, with playoff games marked', () => {
    const record = seriesRecord([
      { season: 2025, week: 16, you: 120, them: 101, playoff: true },
      { season: 2026, week: 2, you: 100, them: 90 },
      { season: 2025, week: 5, you: 70, them: 80 },
    ])
    expect(seriesSummary(record.meetings)).toMatchObject({
      seasons: [{ season: 2026, wins: 1, losses: 0 }, { season: 2025, wins: 1, losses: 1 }],
      streak: { result: 'W', count: 2 },
    })
    const html = text(renderToStaticMarkup(<SeriesHistory title="History" headToHead={record} opponent="Austin" season={2026} />))
    expect(html).toContain('2–1 You lead the series You’ve won 2 in a row Average score 96.7 – 90.3')
    expect(html).toContain('Week 16 · Playoffs')
    expect(html).not.toContain('Week 5 · Playoffs')
    // One game is not an average.
    expect(seriesSummary(record.meetings.slice(0, 1)).average).toBeNull()
  })
  it('reads in Spanish from end to end', () => {
    h.language = 'es'
    const record = seriesRecord([{ season: 2026, week: 2, you: 90, them: 100, playoff: true }])
    const history = text(renderToStaticMarkup(<SeriesHistory title="Historial" headToHead={record} opponent="Austin" season={2026} />))
    expect(history).toContain('Ellos van arriba en la serie Ellos ganaron el último')
    expect(history).toContain('Perdiste 90.00 – 100.00 Semana 2 · Playoffs')
    const reserves = reserveSlots({ irSlots: 2 }, { ir: [p('A', { status: 'Questionable' })], taxi: [] }, { ir: [], taxi: [] })
    const list = text(renderToStaticMarkup(<ReserveRows reserves={reserves} />))
    expect(list).toContain('Reserva de lesionados')
    expect(list).toContain('Tu equipo 1 de 2 en uso')
    expect(list).toContain('Dudoso')
    expect(list).toContain('Nadie aquí')
    expect(history + list).not.toMatch(/\b(Week|Won|Lost|Injured|Questionable|Opponent)\b/)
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
    const html = renderToStaticMarkup(<Bracket draw="consolation" games={result.consolation} />)
    expect(html).toContain('SF TEP · You')
    expect(html).not.toContain('Austin')
  })
  it('never eliminates from standings alone', () => {
    expect(warPlan(base)[0]).toContain('Confirm')
    expect(warPlan({ ...base, status: 'competing' })[0]).toContain('Advance')
    expect(warPlan({ ...base, status: 'eliminated' })[0]).toContain('next season')
  })
})
