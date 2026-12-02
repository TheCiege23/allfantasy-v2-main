/**
 * 2026-11-29, area 6: Rolling Insights lists soccer players as Goalkeeper / Defender / Midfielder / Forward. The waiver
 * wire's "available" list keeps only players a starting slot can take, and a soccer pool mixes those rows with
 * abbreviated ones (DEF / MID), so the abbreviated rows matched and every spelled-out player was hidden. The DEF / MID
 * filter buttons matched exact text only, so they never showed them either.
 */
import { describe, expect, it } from 'vitest'

import { positionIsRosterable } from '@/lib/waiver-wire/rosterablePositions'
import { waiverPositionMatches } from '@/lib/waiver-wire/SportWaiverResolver'

const SOCCER = new Set(['GKP', 'DEF', 'MID', 'FWD'])

describe('soccer players with spelled-out positions are on the waiver wire', () => {
  it.each(['Goalkeeper', 'Defender', 'Midfielder', 'Forward'])('%s can be rostered in a soccer league', (pos) => {
    expect(positionIsRosterable(pos, SOCCER)).toBe(true)
  })

  it('the available list of a mixed pool keeps both spellings', () => {
    const pool = ['Defender', 'DEF', 'Midfielder', 'MID', 'Forward', 'Goalkeeper', 'QB']
    expect(pool.filter((p) => positionIsRosterable(p, SOCCER))).toEqual(['Defender', 'DEF', 'Midfielder', 'MID', 'Forward', 'Goalkeeper'])
  })

  it('each position filter finds its spelled-out players', () => {
    expect(waiverPositionMatches('Defender', 'DEF')).toBe(true)
    expect(waiverPositionMatches('Midfielder', 'MID')).toBe(true)
    expect(waiverPositionMatches('Forward', 'FWD')).toBe(true)
    expect(waiverPositionMatches('Goalkeeper', 'GKP')).toBe(true)
    expect(waiverPositionMatches('Defender', 'MID')).toBe(false)
  })

  it('college basketball "Forward" fits an F slot; a football DEF slot still means team defense', () => {
    expect(positionIsRosterable('Forward', new Set(['G', 'F', 'C']))).toBe(true)
    expect(positionIsRosterable('DST', new Set(['QB', 'DEF']))).toBe(true)
  })
})
