/**
 * 2026-11-29: Rolling Insights spells soccer positions out ("Goalkeeper", "Defender", "Midfielder", "Forward"),
 * 4,334 of 5,071 production soccer rows with a position. The draft's eligibility check — used by the pool filter,
 * pick validation, autopick and the queue — knew only GKP/DEF/MID/FWD, so it refused every one of them.
 */
import { describe, expect, it } from 'vitest'

import { draftPoolRowMatchesEligiblePositions as matches, filterEntriesByDraftEligiblePositions } from '@/lib/draft-room/draft-pool-eligible-positions'

const SOCCER = new Set(['GKP', 'DEF', 'MID', 'FWD'])

describe('soccer players whose feed spells the position out are draftable', () => {
  it.each(['Goalkeeper', 'Defender', 'Midfielder', 'Forward'])('%s fills a soccer roster', (pos) => {
    expect(matches(pos, SOCCER, 'SOCCER')).toBe(true)
  })

  it('the pool keeps them (it used to keep only the abbreviated rows)', () => {
    const pool = [{ position: 'Defender' }, { position: 'MID' }, { position: 'Forward' }, { position: 'Goalkeeper' }, { position: 'QB' }]
    expect(filterEntriesByDraftEligiblePositions(pool, SOCCER, 'SOCCER').map((p) => p.position)).toEqual(['Defender', 'MID', 'Forward', 'Goalkeeper'])
  })

  it('"Forward" is a basketball F where the roster takes F, and football DEF never takes a "Defender"', () => {
    expect(matches('Forward', new Set(['G', 'F', 'C']), 'NCAAB')).toBe(true)
    expect(matches('Defender', new Set(['QB', 'RB', 'WR', 'TE', 'K', 'DEF']), 'NFL')).toBe(false)
    expect(matches('Defender', new Set(['G', 'F', 'C']), 'NCAAB')).toBe(false)
  })
})
