/**
 * 2026-11-29, area 7: Chimmy's "best lineup" for the other sports seats players by an eligibility table. College
 * basketball borrowed the NBA one (G and F slots take only PG/SG and SF/PF; college players are listed G / F / C), and
 * soccer's keeper slot was keyed GK while leagues name it GKP, with none of the feed's spelled-out positions
 * (Goalkeeper / Defender / Midfielder / Forward) accepted anywhere.
 */
import { describe, expect, it } from 'vitest'

import { ELIGIBILITY } from '@/lib/chimmy/lineupOptimizerOtherSports'

const seats = (sport: string, slot: string, position: string) => (ELIGIBILITY[sport]?.[slot] ?? []).includes(position)

describe('the lineup optimizer seats every sport’s real positions', () => {
  it('college basketball: G, F and C players fill G, F, C and UTIL', () => {
    expect([seats('NCAAB', 'G', 'G'), seats('NCAAB', 'F', 'F'), seats('NCAAB', 'C', 'C')]).toEqual([true, true, true])
    expect(['G', 'F', 'C'].every((p) => seats('NCAAB', 'UTIL', p))).toBe(true)
    expect(seats('NCAAB', 'G', 'C')).toBe(false)
  })

  it('NBA is unchanged', () => {
    expect(seats('NBA', 'G', 'PG')).toBe(true)
    expect(seats('NBA', 'C', 'PG')).toBe(false)
  })

  it('soccer: the GKP slot exists, and every slot takes the spelled-out positions', () => {
    expect(seats('SOCCER', 'GKP', 'Goalkeeper'.toUpperCase())).toBe(true)
    expect(seats('SOCCER', 'DEF', 'DEFENDER')).toBe(true)
    expect(seats('SOCCER', 'MID', 'MIDFIELDER')).toBe(true)
    expect(seats('SOCCER', 'FWD', 'FORWARD')).toBe(true)
    expect(seats('SOCCER', 'GKP', 'DEFENDER')).toBe(false)
  })
})
