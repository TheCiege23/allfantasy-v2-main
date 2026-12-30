import { describe, expect, it } from 'vitest'

import { shouldIndexPlayerPage } from '@/lib/seo/playerIndexing'

const thin = { detailLoaded: true, team: null, hasSeasonStats: false, hasProjection: false }

describe('shouldIndexPlayerPage (work order §5.5)', () => {
  it('does not index a page with no team, no stats and no projection', () => {
    expect(shouldIndexPlayerPage(thin)).toBe(false)
    expect(shouldIndexPlayerPage({ ...thin, team: '  ' })).toBe(false)
  })

  it('indexes a rostered player', () => {
    expect(shouldIndexPlayerPage({ ...thin, team: 'SF' })).toBe(true)
  })

  it('indexes a player with no team but real stats or a projection (a retired star keeps his page)', () => {
    expect(shouldIndexPlayerPage({ ...thin, hasSeasonStats: true })).toBe(true)
    expect(shouldIndexPlayerPage({ ...thin, hasProjection: true })).toBe(true)
  })

  it('does not index a rostered player with nothing to say about him, once the season is well under way', () => {
    expect(shouldIndexPlayerPage({ ...thin, team: 'SF', nothingToSay: true })).toBe(false)
    expect(shouldIndexPlayerPage({ ...thin, team: 'SF', nothingToSay: true, hasSeasonStats: true })).toBe(true)
  })

  it('indexes when the detail read failed: unknown is not thin', () => {
    expect(shouldIndexPlayerPage({ ...thin, detailLoaded: false })).toBe(true)
  })
})
