/**
 * The mock pool carries the live room's season stat columns (2026-11-19): the same Postgres
 * readers the live pool uses, joined by identity, scored with the mock's own PPR setting. A row
 * with no match keeps its dashes, and a failed read leaves the pool as it was.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const riSeason = vi.fn()
const riDetail = vi.fn()
const stored = vi.fn()
const ncaabBoxes = vi.fn()
const recorded = vi.fn()

vi.mock('@/lib/draft/analytics/nfl-rolling-insights-draft-analytics', () => ({
  defaultNflPlayerStatsSeason: () => '2025',
  loadRollingInsightsSeasonByDraftPoolKey: (...a: unknown[]) => riSeason(...a),
  loadRollingInsightsStatsDetailByPlayerIds: (...a: unknown[]) => riDetail(...a),
}))
vi.mock('@/lib/draft-room/storedDraftSeasonStats', () => ({
  loadStoredDraftSeasonStats: (...a: unknown[]) => stored(...a),
}))

vi.mock('@/lib/sport-teams/ncaabSeasonBoxes', () => ({
  loadNcaabSeasonBoxes: (...a: unknown[]) => ncaabBoxes(...a),
}))
vi.mock('@/lib/waiver-wire/recordedPlayerSeasonStats', () => ({
  loadRecordedPlayerSeasonStats: (...a: unknown[]) => recorded(...a),
}))

import { attachSeasonStatsToMockPool, mergeSeasonStatsIntoEntry, mockScoringPreset } from '@/lib/mock-draft/mockPoolSeasonStats'
import { mockPoolPhoneStatLine, mockPoolStatCells } from '@/components/mock-draft/MockDraftSleeperRoomClient'

beforeEach(() => {
  riSeason.mockReset()
  riDetail.mockReset()
  stored.mockReset()
  ncaabBoxes.mockReset()
  recorded.mockReset()
})

describe('mock scoring → scoring preset', () => {
  it('maps the three football settings, PPR by default', () => {
    expect(['PPR', 'Half PPR', 'half-ppr', 'Standard', null, 'Points'].map(mockScoringPreset)).toEqual([
      'PPR', 'HALF_PPR', 'HALF_PPR', 'STANDARD', 'PPR', 'PPR',
    ])
  })
})

describe('mergeSeasonStatsIntoEntry', () => {
  it('adds numbers to display.stats and keeps the rest of the row', () => {
    const row = { name: 'A', display: { assets: { headshotUrl: 'h' }, stats: { old: 1 } } }
    const out = mergeSeasonStatsIntoEntry(row, { stats: { pointsPerGame: 27.1, bad: null }, statSeason: '2025–26' })
    expect(out).toEqual({
      name: 'A',
      display: { assets: { headshotUrl: 'h' }, stats: { old: 1, pointsPerGame: 27.1 } },
      statSeason: '2025–26',
    })
    expect(mergeSeasonStatsIntoEntry(row, null)).toBe(row)
  })

  it('marks a line from the season before, and only beside a season label', () => {
    const row = { name: 'A' }
    expect(mergeSeasonStatsIntoEntry(row, { stats: { pointsPerGame: 19.5 }, statSeason: '2025–26', statSeasonIsPrevious: true }))
      .toMatchObject({ statSeason: '2025–26', statSeasonIsPrevious: true })
    expect(mergeSeasonStatsIntoEntry(row, { stats: { pointsPerGame: 27.1 }, statSeason: '2026–27', statSeasonIsPrevious: false }))
      .not.toHaveProperty('statSeasonIsPrevious')
    expect(mergeSeasonStatsIntoEntry(row, { stats: { pointsPerGame: 27.1 }, statSeasonIsPrevious: true }))
      .not.toHaveProperty('statSeasonIsPrevious')
  })

  it('the mock room keeps the mark and shows the live room\'s tag for it', () => {
    const room = readFileSync(resolve(process.cwd(), 'components/mock-draft/MockDraftSleeperRoomClient.tsx'), 'utf8')
    expect(room).toMatch(/^\s*statSeasonIsPrevious: raw\.statSeasonIsPrevious === true,/m)
    expect(room).toMatch(/^\s*\{player\.statSeason && player\.statSeasonIsPrevious \? \(/m)
    expect(room).toMatch(/data-testid=\{`mock-draft-player-last-season-\$\{player\.id\}`\}/)
    expect(room).toMatch(/tPool\('draftRoom\.pool\.lastSeasonStats'\)/)
  })
})

describe('attachSeasonStatsToMockPool', () => {
  it('NBA: joins stored season rates on the Rolling Insights id; an unmatched row keeps its dashes', async () => {
    stored.mockResolvedValue(new Map([['111', { nbaDraftStats: { pointsPerGame: 26.4, reboundsPerGame: 12.4, minutesPerGame: 34.6 }, seasonStatLine: null, statSeason: '2025–26' }]]))
    const out = await attachSeasonStatsToMockPool(
      [{ name: 'Nikola Jokic', position: 'C', playerId: '111' }, { name: 'Nobody', position: 'PG', playerId: 'name:x' }],
      { sport: 'NBA' },
    )
    expect(stored).toHaveBeenCalledWith('NBA', ['111'], expect.any(Number))
    expect((out[0] as { display: { stats: Record<string, number> } }).display.stats.pointsPerGame).toBe(26.4)
    expect(out[1]).toEqual({ name: 'Nobody', position: 'PG', playerId: 'name:x' })
  })

  it('NFL: identity → season box → splits, one season for the pool', async () => {
    riSeason.mockResolvedValue({ identityByPoolKey: new Map([['bijan robinson|rb', { rollingInsightsPlayerId: 'ri-1', confidence: 'high' }]]), riSeasonByPlayerId: new Map() })
    riDetail.mockResolvedValue(new Map([['ri-1', {
      stats: { rushing_attempts: 300, rushing_yards: 1450, rushing_touchdowns: 14, receptions: 60, receiving_yards: 500, receiving_touchdowns: 2 },
      fantasyPoints: null, fantasyPointsPerGame: null, season: '2025', gamesPlayed: 17,
    }]]))
    const out = await attachSeasonStatsToMockPool(
      [{ name: 'Bijan Robinson', position: 'RB', sleeperId: '9509', playerId: '9509' }],
      { sport: 'NFL', scoring: 'PPR' },
    )
    expect(riSeason).toHaveBeenCalledWith({ rows: [{ nk: 'bijan robinson', pk: 'rb', sleeperCandidate: '9509' }] })
    expect(riDetail).toHaveBeenCalledWith(['ri-1'], { candidateSeasons: ['2025', '2024'] })
    const row = out[0] as { nflDraftProjectionSplits?: { rushing?: { yds?: number } }; statSeason?: string }
    expect(row.nflDraftProjectionSplits?.rushing?.yds).toBe(1450)
    expect(row.statSeason).toBe('2025')
  })

  it('uses college basketball box scores linked by provider identity and labels a previous-season line', async () => {
    ncaabBoxes.mockResolvedValue({
      season: 2026,
      byRiId: new Map([['123', {
        previous: { season: 2025, games: 19, rates: { points: 12.2, total_rebounds: 4.7 } },
      }]]),
    })
    const rows = [
      { name: 'Guard', position: 'G', playerId: '123', rollingInsightsId: '123' },
      { name: 'Namesake', position: 'G', playerId: '123' },
    ]
    const result = await attachSeasonStatsToMockPool(rows, { sport: 'NCAAB' })
    expect(result[0]).toMatchObject({
      statSeason: '2025–26', statSeasonIsPrevious: true,
      display: { stats: { pointsPerGame: 12.2, reboundsPerGame: 4.7 } },
    })
    expect(result[1]).toBe(rows[1])
  })

  it('uses the recorded soccer season line and adapts its scoring keys to the draft columns', async () => {
    recorded.mockResolvedValue(new Map([['123', {
      recordedSeason: '2026', regular_season: {
        games_played: 13, goals: 0, assists: 5, shots_on_target: 8, clean_sheet_def: 3,
      },
    }]]))
    const result = await attachSeasonStatsToMockPool(
      [{ name: 'Defender', position: 'DEF', playerId: '123', rollingInsightsId: '111' }],
      { sport: 'SOCCER' },
    )
    expect(recorded).toHaveBeenCalledWith('SOCCER', [{ player_id: '123', full_name: 'Defender', team_abbreviation: null, rollingInsightsId: '111' }])
    expect(result[0]).toMatchObject({
      statSeason: '2026', display: { stats: { cleanSheets: 3, goals: 0, assists: 5, shotsOnGoal: 8 } },
    })
  })

  it('a failed read leaves the pool exactly as it was', async () => {
    stored.mockRejectedValue(new Error('db down'))
    const rows = [{ name: 'A', position: 'C', playerId: '1' }]
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await attachSeasonStatsToMockPool(rows, { sport: 'MLB' })).toBe(rows)
    warn.mockRestore()
  })
})

describe('mockPoolStatCells', () => {
  it('a receiver gets points, average, catches and yards; a missing value is a dash', () => {
    const cells = mockPoolStatCells(
      { position: 'WR', adp: 5, display: { stats: { fantasyPointsPerGame: 18.2 } }, nflDraftProjectionSplits: { receiving: { rec: 110, yds: 1500 } } as never },
      'NFL',
    )
    expect(cells.map((c) => c.label)).toEqual(['PTS', 'AVG', 'REC', 'REC YDS'])
    expect(cells.map((c) => c.value)).toEqual(['—', '18.2', '110', '1,500'])
  })

  it('a basketball row gets basketball columns', () => {
    const cells = mockPoolStatCells({ position: 'C', adp: 1, display: { stats: { pointsPerGame: 26.4 } }, nflDraftProjectionSplits: null }, 'NBA')
    expect(cells.length).toBeGreaterThan(0)
    expect(cells.some((c) => c.value === '26.4')).toBe(true)
    expect(cells.every((c) => !/YDS|REC/.test(c.label))).toBe(true)
  })
})

describe('mockPoolPhoneStatLine', () => {
  // ~20 characters fit beside the Draft and Queue buttons on a 390px phone at 11px.
  const FITS = 20

  it('football: points per game, then the position stat — short enough to fit', () => {
    const wr = mockPoolPhoneStatLine(
      { position: 'WR', adp: 5, display: { stats: { fantasyPointsPerGame: 21.6 } }, nflDraftProjectionSplits: { projectedPoints: 373, receiving: { rec: 104, yds: 1428 } } as never },
      'NFL',
    )
    expect(wr).toBe('AVG 21.6 · REC 104')
    expect(wr!.length).toBeLessThanOrEqual(FITS)
    const qb = mockPoolPhoneStatLine(
      { position: 'QB', adp: 2, display: { stats: { fantasyPointsPerGame: 24.1 } }, nflDraftProjectionSplits: { passing: { yds: 4306, td: 32 } } as never },
      'NFL',
    )
    expect(qb).toBe('AVG 24.1 · PA YDS 4,306')
  })

  it('basketball: two stats, never three', () => {
    const line = mockPoolPhoneStatLine(
      { position: 'PG', adp: 3, display: { stats: { pointsPerGame: 29.4, reboundsPerGame: 6, minutesPerGame: 34.2 } }, nflDraftProjectionSplits: null },
      'NBA',
    )
    expect(line).toBe('PPG 29.4 · RPG 6')
    expect(line!.length).toBeLessThanOrEqual(FITS)
  })

  it('skips missing stats instead of showing dashes, and is empty with none', () => {
    expect(mockPoolPhoneStatLine({ position: 'RB', adp: 9, display: { stats: { fantasyPointsPerGame: 15 } }, nflDraftProjectionSplits: null }, 'NFL')).toBe('AVG 15.0')
    expect(mockPoolPhoneStatLine({ position: 'C', adp: 9, display: null, nflDraftProjectionSplits: null }, 'NBA')).toBeNull()
  })
})
