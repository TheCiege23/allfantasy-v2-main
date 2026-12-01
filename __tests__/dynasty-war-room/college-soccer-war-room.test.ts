/**
 * Dynasty War Room for NCAAB, soccer and NCAAF, owner's ask 2026-11-30 ("War Room logic for NCAAF, NCAAB, Soccer").
 * Before: only NBA, MLB and NHL had their own slot catalog in the War Room; NCAAB and soccer fell to the NFL path, so
 * a G/F/C or GK/DEF/MID/FWD starter read as RB/WR/TE need and the free-agent pool dropped every one of their
 * players. Soccer feeds spell positions out ("Defender"), which nothing matched. And every college player was aged on
 * NFL curves, so a 20-year-old always read "ascending" — the resolver's own rule for college is NO age effect.
 */
import { describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))

import {
  catalogSport, deriveCatalogStarterRequirements, fantasyPositionsForSport, warRoomPosition,
} from '@/lib/dynasty-war-room/dynastySportCatalog'
import { isDynastyFantasyPosition } from '@/lib/dynasty-war-room/dynastyFreeAgentPool'
import { ageTrajectory } from '@/lib/dynasty-war-room/dynastyPlayerValue'

describe('NCAAB and soccer use their own slot catalogs', () => {
  it('both are catalog sports now; NCAAF stays on the football path', () => {
    expect([catalogSport('NCAAB'), catalogSport('soccer'), catalogSport('NCAAF'), catalogSport('NFL')]).toEqual(['NCAAB', 'SOCCER', null, null])
  })

  it('an NCAAB roster’s starters are guard, forward and centre needs — never RB/WR/TE', () => {
    const req = deriveCatalogStarterRequirements('NCAAB', [
      { slotName: 'G', starterCount: 2 }, { slotName: 'F', starterCount: 2 }, { slotName: 'C', starterCount: 1 }, { slotName: 'UTIL', starterCount: 3 },
    ])!
    expect(Object.keys(req).sort()).toEqual(['C', 'F', 'G'])
    expect(Object.values(req).reduce((a, b) => a + b, 0)).toBe(8)
  })

  it('a soccer roster’s starters are GK/DEF/MID/FWD needs', () => {
    const req = deriveCatalogStarterRequirements('SOCCER', [
      { slotName: 'GK', starterCount: 1 }, { slotName: 'DEF', starterCount: 4 }, { slotName: 'MID', starterCount: 4 }, { slotName: 'FWD', starterCount: 2 },
    ])!
    expect(req).toEqual({ GK: 1, DEF: 4, MID: 4, FWD: 2 })
  })

  it('the free-agent pool keeps their players, spelled-out soccer positions included', () => {
    expect(isDynastyFantasyPosition('NCAAB', 'G')).toBe(true)
    expect(isDynastyFantasyPosition('SOCCER', 'Defender')).toBe(true)
    expect(isDynastyFantasyPosition('SOCCER', 'Goalkeeper')).toBe(true)
    expect(isDynastyFantasyPosition('SOCCER', 'RB')).toBe(true) // a soccer right-back
    expect(fantasyPositionsForSport('NCAAB')!.has('WR')).toBe(false)
  })

  it('soccer positions fold onto the catalog’s words, so the lineup engine’s exact match finds them', () => {
    expect(['Defender', 'Midfielder', 'Forward', 'Goalkeeper', 'GKP', 'ST'].map((p) => warRoomPosition('SOCCER', p))).toEqual(['DEF', 'MID', 'FWD', 'GK', 'GK', 'FWD'])
    expect(warRoomPosition('NBA', 'pg')).toBe('PG')
  })
})

describe('college players carry no age trend', () => {
  it('NCAAF and NCAAB: unknown at any age, as the dynasty resolver says', () => {
    expect(ageTrajectory('RB', 20, 'NCAAF')).toBe('unknown')
    expect(ageTrajectory('G', 19, 'NCAAB')).toBe('unknown')
  })
  it('a soccer forward is aged on soccer’s own curve', () => {
    expect(ageTrajectory('FWD', 26, 'SOCCER')).toBe('prime')
  })
  it('CONTROL: an NFL running back keeps his curve', () => {
    expect(ageTrajectory('RB', 22, 'NFL')).toBe('ascending')
    expect(ageTrajectory('RB', 29, 'NFL')).toBe('cliff')
  })
})
