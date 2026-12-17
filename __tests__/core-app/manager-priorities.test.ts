import { describe, expect, it } from 'vitest'
import { buildHomeGlance } from '@/lib/core-app/homeGlance'
import { waiverLead } from '@/lib/core-app/chimmyBriefing'
import type { Dash34League } from '@/components/core-app/screens/Dashboard34'
import type { TriageBookRow } from '@/components/core-app/screens/Dash3ATriage'

const now = Date.parse('2026-12-13T12:00Z')
const soon = new Date(now + 3600000).toISOString()
const late = new Date(now + 7200000).toISOString()
function league(id: string, fields: Partial<Dash34League> = {}) {
  return { id, name: id, platform: 'sleeper', href: '/league/' + id, ...fields } as Dash34League
}
function player(name: string, nextKickoffAt: string | null, ids: string[]) {
  return { name, nextKickoffAt, tone: 'bad', startingIn: ids.length,
    leagues: ids.map(id => ({ id, slot: 'starter', bench: [] })) } as unknown as TriageBookRow
}

describe('cross-league priorities', () => {
  it('orders by next known kickoff, then affected slots, keeping ties stable', () => {
    const leagues = [
      league('late', { hurtStarters: 3, hurtStarterKickoffAt: late }),
      league('one', { hurtStarters: 1, hurtStarterKickoffAt: soon }),
      league('two', { hurtStarters: 1, emptyStarters: 1, hurtStarterKickoffAt: soon }),
      league('tie', { hurtStarters: 2, hurtStarterKickoffAt: soon }),
    ]
    const result = buildHomeGlance(leagues, now)
    expect(result.needs.map(g => g.league.id)).toEqual(['two', 'tie', 'one', 'late'])
    expect(result.primary?.href).toBe('/core/my-team?league=two')
    expect(result.firstReason).toEqual({ kind: 'lineup', impact: 2, kickoff: Date.parse(soon) })
    expect(leagues[0].id).toBe('late')
  })

  it('never presents an invalid or elapsed kickoff as upcoming', () => {
    for (const value of [null, 'invalid', new Date(now).toISOString()]) {
      const result = buildHomeGlance([league('A', { hurtStarters: 1, hurtStarterKickoffAt: value })], now)
      expect(result.firstReason?.kickoff).toBeNull()
    }
  })

  it('offers a best-ball waiver review only when coverage and waiver eligibility are known', () => {
    const gap = { bestBallMissing: ['TE'], needsWaivers: true }
    const result = buildHomeGlance([
      league('no-wire', { ...gap, needsWaivers: false }), league('auto', { needsWaivers: true }),
      league('A & B', gap), league('gone', { ...gap, survival: { eliminated: true, guillotine: true, inSeason: true } }),
    ], now)
    expect(result.needCount).toBe(1)
    expect(result.primary).toEqual({ kind: 'waiver', leagueName: 'A & B', href: '/core/waivers?league=A%20%26%20B' })
    expect(result.needs[0].league.reasons).toEqual([{ kind: 'waiver', missing: ['TE'] }])
  })

  it('keeps an island in its family while opening the affected team', () => {
    const result = buildHomeGlance([league('other', { hurtStarters: 1, hurtStarterKickoffAt: late }),
      league('parent'), league('island', { exileOf: 'parent', hurtStarters: 1, hurtStarterKickoffAt: soon })], now)
    expect(result.primary?.leagueName).toBe('island')
    expect(result.needs[0].league.id).toBe('parent')
    expect(result.needCount).toBe(2)
  })

  it('Chimmy compares only uncovered starters in scope and never counts a league twice', () => {
    const names = new Map([['A','First'], ['B','Second']])
    const unknown = player('Unknown cover', soon, ['A'])
    unknown.leagues[0].bench = undefined
    const rows = [
      player('Later', late, ['A', 'B']), player('Started', new Date(now).toISOString(), ['A','B']),
      unknown, player('Once', soon, ['A','A','excluded']), player('Twice', soon, ['B','A']),
    ]
    expect(waiverLead(names, rows, new Date(now))).toMatchObject({ id: 'B', player: 'Twice' })
    expect(waiverLead(names, [unknown], new Date(now))).toBeNull()
  })
})
