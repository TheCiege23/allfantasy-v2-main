import { describe, expect, it } from 'vitest'
import {
  extractMlbDraftSeasonStats,
  extractNhlDraftSeasonStats,
} from '@/lib/draft-room/sportsPlayerRecordDraftEnrichment'
import { normalizeDraftPlayer } from '@/lib/draft-sports-models/normalize-draft-player'
import {
  getDraftStatColumnsForSport,
  getStatValueForDraftPlayer,
  type DraftStatPlayerSource,
} from '@/lib/draft-room/draftSportStatColumns'

/** Shape `flattenRiSeasonStats` writes for MLB: grouped keys, never bare. */
const MLB_HITTER_ROW = {
  games_played: 158,
  'batting.AB': 600,
  'batting.H': 180,
  'batting.HR': 40,
  'batting.RBI': 110,
  'batting.R': 105,
  'batting.SB': 12,
  'batting.BB': 80,
}

const MLB_PITCHER_ROW = {
  games_played: 32,
  'pitching.IP': 180.2, // 180 and two-thirds
  'pitching.ER': 60,
  'pitching.BB': 50,
  'pitching.H': 150,
  'pitching.K': 210,
  'pitching.W': 15,
  'pitching.S': 0,
}

function valuesFor(sport: 'MLB' | 'NHL', position: string, seasonStatLine: Record<string, number> | null) {
  const entry = normalizeDraftPlayer(
    { name: 'Example Player', position, team: 'NYY', seasonStatLine, fantasyPointsPerGame: 8.23 },
    sport,
  )
  const source = { ...entry, display: entry.display } as unknown as DraftStatPlayerSource
  return Object.fromEntries(
    getDraftStatColumnsForSport(sport, { position }).map((c) => [c.key, getStatValueForDraftPlayer(source, c)]),
  )
}

describe('MLB pool season stats', () => {
  it('maps grouped batting keys onto the hitter columns and derives AVG from H/AB', () => {
    const line = extractMlbDraftSeasonStats(MLB_HITTER_ROW)
    expect(line).toEqual({ homeRuns: 40, rbi: 110, runs: 105, stolenBases: 12, battingAverage: 0.3 })
    expect(valuesFor('MLB', 'OF', line)).toMatchObject({ hr: 40, rbi: 110, r: 105, sb: 12, avg: 0.3 })
  })

  it('derives ERA and WHIP from baseball-notation innings', () => {
    const line = extractMlbDraftSeasonStats(MLB_PITCHER_ROW)!
    // 180.2 IP is 180.667 innings: ERA = 60*9/180.667, WHIP = 200/180.667
    expect(line.era).toBe(2.99)
    expect(line.whip).toBe(1.11)
    expect(valuesFor('MLB', 'SP', line)).toMatchObject({ w: 15, so: 210, sv: 0, era: 2.99, whip: 1.11 })
  })

  it('never reads a pitcher’s hits or walks allowed as batting stats', () => {
    const line = extractMlbDraftSeasonStats(MLB_PITCHER_ROW)!
    expect(line.battingAverage).toBeUndefined()
    expect(line.runs).toBeUndefined()
    expect(line.homeRuns).toBeUndefined()
  })

  it('reads the nested regular_season.{batting,pitching} shape too', () => {
    expect(extractMlbDraftSeasonStats({ regular_season: { batting: { HR: 9, AB: 100, H: 25 } } }))
      .toEqual({ homeRuns: 9, battingAverage: 0.25 })
  })

  it('does not show fantasy points per game under AVG when no batting average exists', () => {
    expect(valuesFor('MLB', 'OF', null).avg).toBeNull()
  })

  it('leaves OBP empty rather than deriving it without sacrifice flies', () => {
    expect(extractMlbDraftSeasonStats(MLB_HITTER_ROW)?.onBasePercentage).toBeUndefined()
    expect(extractMlbDraftSeasonStats({ 'batting.OBP': 0.401 })?.onBasePercentage).toBe(0.401)
  })

  it('returns null for an empty or missing row', () => {
    expect(extractMlbDraftSeasonStats({})).toBeNull()
    expect(extractMlbDraftSeasonStats(null)).toBeNull()
  })
})

describe('NHL pool season stats', () => {
  it('maps skater keys onto the skater columns', () => {
    const line = extractNhlDraftSeasonStats({ games_played: 82, goals: 50, assists: 60, shots_on_goal: 300, blocks: 25, time_on_ice: '1640:00' })
    expect(line).toEqual({ goals: 50, assists: 60, shots_on_goal: 300, blocks: 25 })
    expect(valuesFor('NHL', 'C', line)).toMatchObject({ g: 50, a: 60, sog: 300, blk_nhl: 25 })
  })

  it('derives SV% and GAA for goalies from saves, shots against and time on ice', () => {
    const line = extractNhlDraftSeasonStats({
      win: 35, saves: 1650, shots_against: 1800, goals_allowed: 150, shutouts: 4, time_on_ice: '3600:00',
    })!
    expect(line).toEqual({ saves: 1650, wins: 35, shutouts: 4, goalsAgainstAverage: 2.5, savePercentage: 0.917 })
    expect(valuesFor('NHL', 'G', line)).toMatchObject({ sv_nhl: 1650, w_nhl: 35, sho: 4, gaa: 2.5, svp: 0.917 })
  })

  it('does not attach NHL or MLB lines to another sport', () => {
    const entry = normalizeDraftPlayer({ name: 'Example', position: 'PG', team: 'BOS', seasonStatLine: { goals: 3 } }, 'NBA')
    expect((entry.display.stats as Record<string, unknown>).goals).toBeUndefined()
  })
})

describe('MLB / NHL Proj/G column', () => {
  const projFor = (sport: 'MLB' | 'NHL', position: string, afProjectionPerGame: number | null) => {
    const entry = normalizeDraftPlayer({ name: 'Example', position, team: 'NYY', afProjectionPerGame }, sport)
    const col = getDraftStatColumnsForSport(sport, { position }).find((c) => c.label === 'Proj/G')!
    return getStatValueForDraftPlayer(entry as unknown as DraftStatPlayerSource, col)
  }

  it('shows the AF projection per game for hitters, pitchers, skaters and goalies', () => {
    expect(projFor('MLB', 'OF', 8.236)).toBe(8.24)
    expect(projFor('MLB', 'SP', 17.5)).toBe(17.5)
    expect(projFor('NHL', 'C', 6.1)).toBe(6.1)
    expect(projFor('NHL', 'G', 9)).toBe(9)
  })

  it('stays empty without a projection, and never shows FPPG as a projection', () => {
    const entry = normalizeDraftPlayer({ name: 'Example', position: 'OF', team: 'NYY', fantasyPointsPerGame: 8.2 }, 'MLB')
    const col = getDraftStatColumnsForSport('MLB', { position: 'OF' }).find((c) => c.label === 'Proj/G')!
    expect(getStatValueForDraftPlayer(entry as unknown as DraftStatPlayerSource, col)).toBeNull()
    expect(projFor('MLB', 'OF', 0)).toBeNull()
  })

  it('is not attached for NFL, which carries its own projection splits', () => {
    const entry = normalizeDraftPlayer({ name: 'Example', position: 'WR', team: 'BUF', afProjectionPerGame: 14 }, 'NFL')
    expect((entry.display.stats as Record<string, unknown>).projectedPointsPerGame).toBeUndefined()
  })
})

/*
 * 2026-11-29: NBA, soccer and college football Proj read the NFL season-total `projectedPoints`, which no
 * non-NFL pool entry carries, so the column was "—" for every player while the AF number sat in
 * `projectedPointsPerGame` (and NBA's was never loaded at all). Every non-NFL sport now shows Proj/G.
 */
describe('NBA, soccer and college football Proj/G column', () => {
  const cases: Array<[string, string, number, number]> = [
    ['NBA', 'PG', 41.237, 41.24],
    ['SOCCER', 'FWD', 9.5, 9.5],
    ['SOCCER', 'D', 6, 6],
    ['SOCCER', 'GK', 7.25, 7.25],
    ['NCAAF', 'QB', 22.1, 22.1],
    ['NCAAF', 'K', 8, 8],
  ]
  it.each(cases)('%s %s shows the AF projection per game', (sport, position, afProjectionPerGame, want) => {
    const entry = normalizeDraftPlayer({ name: 'Example', position, team: 'XYZ', afProjectionPerGame }, sport)
    const col = getDraftStatColumnsForSport(sport, { position }).find((c) => c.key.endsWith('proj') || c.key === 'proj_pts')!
    expect(col.label).toBe('Proj/G')
    expect(getStatValueForDraftPlayer(entry as unknown as DraftStatPlayerSource, col)).toBe(want)
  })
  it.each(['NBA', 'SOCCER', 'NCAAF'])('%s stays empty without a projection', (sport) => {
    const entry = normalizeDraftPlayer({ name: 'Example', position: sport === 'NBA' ? 'PG' : sport === 'SOCCER' ? 'FWD' : 'QB', team: 'XYZ' }, sport)
    const col = getDraftStatColumnsForSport(sport, { position: sport === 'NBA' ? 'PG' : sport === 'SOCCER' ? 'FWD' : 'QB' }).find((c) => c.label === 'Proj/G')!
    expect(getStatValueForDraftPlayer(entry as unknown as DraftStatPlayerSource, col)).toBeNull()
  })
})

describe('NHL pool: GP, HIT, PPP and last season FP/G', () => {
  it('carries hits and power-play points (summed from PPG + PPA when no total is stored)', () => {
    const line = extractNhlDraftSeasonStats({ goals: 30, assists: 40, hits: 112, blocks: 41, power_play_goals: 9, power_play_assists: 17 })!
    expect(line.hits).toBe(112)
    expect(line.power_play_points).toBe(26)
    expect(valuesFor('NHL', 'C', { ...line, gamesPlayed: 80, seasonFantasyPointsPerGame: 3.41 })).toMatchObject({
      gp_nhl: 80,
      fppg_nhl: 3.41,
      hit_nhl: 112,
      ppp_nhl: 26,
      blk_nhl: 41,
    })
  })

  it('a stored total wins over the PPG + PPA sum, and no PP stats means no PPP', () => {
    expect(extractNhlDraftSeasonStats({ goals: 1, power_play_points: 12, power_play_goals: 1 })!.power_play_points).toBe(12)
    expect(extractNhlDraftSeasonStats({ goals: 1 })!.power_play_points).toBeUndefined()
  })

  it('GP leads the skater and goalie columns, FP/G right after it', () => {
    expect(getDraftStatColumnsForSport('NHL', { position: 'C' }).slice(0, 2).map((c) => c.label)).toEqual(['GP', 'FP/G'])
    expect(getDraftStatColumnsForSport('NHL', { position: 'G' }).slice(0, 2).map((c) => c.label)).toEqual(['GP', 'FP/G'])
  })
})
