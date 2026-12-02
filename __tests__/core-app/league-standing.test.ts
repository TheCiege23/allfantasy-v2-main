import { describe, expect, it } from 'vitest'

import { leagueStanding } from '@/lib/core-app/leagueStanding'

const base = { guillotine: false, eliminated: false, inSeason: true, playoffOdds: null as number | null }

describe('leagueStanding — in or out, in one word (owner 2026-12-01)', () => {
  it('a guillotine league says ALIVE or CHOPPED, never odds', () => {
    expect(leagueStanding({ ...base, guillotine: true, playoffOdds: 40 })).toMatchObject({ kind: 'alive', label: 'ALIVE', live: true })
    expect(leagueStanding({ ...base, guillotine: true, eliminated: true })).toMatchObject({ kind: 'chopped', tone: 'bad', live: false })
    // Chopped stays chopped after the season; alive before the draft says nothing.
    expect(leagueStanding({ ...base, guillotine: true, eliminated: true, inSeason: false })?.kind).toBe('chopped')
    expect(leagueStanding({ ...base, guillotine: true, inSeason: false })).toBeNull()
  })

  it('a playoff league reads its odds into a race word', () => {
    const at = (playoffOdds: number) => leagueStanding({ ...base, playoffOdds })?.label
    expect(at(100)).toBe('PLAYOFF LOCK')
    expect(at(64.4)).toBe('IN THE HUNT · 64%')
    expect(at(31)).toBe('ON THE BUBBLE · 31%')
    expect(at(4)).toBe('LONG SHOT · 4%')
    expect(at(0)).toBe('OUT OF THE RACE')
  })

  it('invents nothing: no odds, off-season, or a bad number says nothing — but being out is always said', () => {
    expect(leagueStanding(base)).toBeNull()
    expect(leagueStanding({ ...base, inSeason: false, playoffOdds: 80 })).toBeNull()
    expect(leagueStanding({ ...base, playoffOdds: 140 })).toBeNull()
    expect(leagueStanding({ ...base, eliminated: true, playoffOdds: 80 })).toMatchObject({ kind: 'out', label: 'ELIMINATED' })
  })
})
