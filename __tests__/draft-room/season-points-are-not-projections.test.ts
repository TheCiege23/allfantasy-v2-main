import { describe, expect, it } from 'vitest'
import { getDraftStatColumnsForSport } from '@/lib/draft-room/draftSportStatColumns'
import { computeDraftRecommendation } from '@/lib/draft-helper/RecommendationEngine'

/*
 * The NFL draft pool's `projectedPoints` holds points a player has already SCORED in the season its
 * stat columns show (nflDraftSeasonLine.ts). The board, the player window and the pick evidence all
 * called it a projection, so a manager could read last season's total as a forecast for this one.
 */
describe('NFL draft pool season points', () => {
  it.each(['QB', 'RB', 'WR', 'TE', 'LB', 'K', 'DEF'])('%s columns never call them a projection', (position) => {
    const columns = getDraftStatColumnsForSport('NFL', { position })
    const points = columns.filter((c) => c.aliases.includes('projectedPoints'))
    expect(points.length).toBeGreaterThan(0)
    for (const c of points) expect(c.label).toBe('PTS')
  })

  it('the pick evidence says season points', () => {
    const result = computeDraftRecommendation({
      available: [
        { name: 'A', position: 'RB', team: 'AAA', adp: 1, projectedPoints: 300 },
        { name: 'B', position: 'RB', team: 'BBB', adp: 8, projectedPoints: 240 },
        { name: 'C', position: 'RB', team: 'CCC', adp: 20, projectedPoints: 180 },
        { name: 'D', position: 'RB', team: 'DDD', adp: 30, projectedPoints: 150 },
      ],
      teamRoster: [],
      rosterSlots: ['RB', 'RB'],
      round: 1,
      pick: 1,
      totalTeams: 12,
      sport: 'NFL',
      vorpMode: 'active',
    })
    const evidence = JSON.stringify(result)
    expect(evidence).toContain('season points vs the best RB')
    expect(evidence).not.toMatch(/projected pts/i)
  })
})
