/** The projections page says what a rest-of-season total counts: football's weeks, or a club's games left. */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'

import { AfProjectionRow, type AfProjectionView } from '@/components/projections/AfProjectionRow'

const row = (over: Partial<AfProjectionView>): AfProjectionView => ({
  playerId: 'p', playerName: 'A Player', position: 'C', week: null, perGame: 56.91, baseline: 56.91, weatherAdjustment: 0,
  restOfSeason: 2902.4, restOfSeasonWeeks: 51, confidence: 'low', reason: null, isOutdoorGame: false, computedAt: '2026-12-30T07:53:00Z', ...over,
})
const total = (over: Partial<AfProjectionView>) =>
  renderToStaticMarkup(<AfProjectionRow p={row(over)} />).match(/data-testid="af-proj-ros">(.*?)<\/span><\/div>/)![1].replace(/<[^>]+>/g, '')

describe('the rest-of-season column', () => {
  it('counts games for a sport played by date', () => {
    expect(total({ restOfSeasonUnit: 'games' })).toBe('2,902.4/51gm')
  })
  it('counts weeks for football, and when the answer is from before this field existed', () => {
    expect(total({ restOfSeason: 26.25, restOfSeasonWeeks: 1, restOfSeasonUnit: 'weeks' })).toBe('26.3/1wk')
    expect(total({ restOfSeason: 26.25, restOfSeasonWeeks: 1 })).toBe('26.3/1wk')
  })
  it('still shows a dash, never 0, when there is no total', () => {
    expect(total({ restOfSeason: null, restOfSeasonWeeks: null, restOfSeasonUnit: 'games' })).toBe('—')
  })
})
