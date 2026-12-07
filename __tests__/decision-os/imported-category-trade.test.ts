import { describe, expect, it, vi } from 'vitest'
import { importedCategoryComponents, importedCategoryMinimum, importedEspnCategoryTie, readImportedCategoryRules } from '@/lib/decision-os/trade/importedCategoryRules'
import { loadImportedCategoryHistory } from '@/lib/decision-os/trade/importedCategoryHistory'
import { expandImportedTradeSlots, readImportedPlayoffRules } from '@/lib/decision-os/trade/importedPlayoffRules'
import { isNonStarterSlot } from '@/lib/redraft/lineupValidation'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'
import { loadImportedTradeForecast } from '@/lib/decision-os/trade/importedTradeSeason'
import { readImportedPointsWeights, scoreImportedPoints } from '@/lib/decision-os/trade/importedPointsScoring'
import { importedTradeScheduleArgs, loadImportedRotoTradeValue, projectImportedCategoryPeriod, projectImportedPointsPeriod } from '@/lib/decision-os/trade/importedCategoryProjection'
import { normalizeNhlGameStats } from '@/lib/scoring-runtime/dailySportStatNormalization'
import { readEspnCategoryPlayoff } from '@/lib/league-import/espn/espnCategoryPlayoff'
import { parseEspnCategoryCalendar } from '@/lib/league-import/espn/espnCategoryCalendar'
import { tradeSeasonMatchup } from '@/lib/decision-os/trade/nativeTradeSeasonSim'
import { parseYahooSeasonCategoryTotals } from '@/lib/league-import/yahoo/YahooLeagueFetchService'
import { parseYahooRotoUsage } from '@/lib/league-import/yahoo/yahooRotoUsage'
import { parseFantraxCategoryRulesSummary } from '@/lib/league-import/fantrax/fantraxCategoryRulesSummary'
import { validateCategoryUpload } from '@/lib/decision-os/trade/importedCategoryUpload'
import { parseRotoTotalsTable, parseYahooUsageTable } from '@/lib/decision-os/trade/importedCategoryPaste'
import { fillLineup } from '@/lib/decision-os/trade/rosterImpact'
import { loadLockedImportedCategoryBracket } from '@/lib/decision-os/trade/importedCategoryBracket'

const db = vi.hoisted(() => ({ cache: vi.fn(), weekly: vi.fn(), project: vi.fn() }))
vi.mock('@/lib/prisma', () => ({ prisma: { sportsDataCache: { findMany: db.cache }, league: { findFirst: async () => null } } }))
vi.mock('@/lib/core-app/weekBoard', () => ({ readWeeklyHistory: db.weekly }))
vi.mock('@/lib/decision-os/trade/dailyTradeSchedule', () => ({
  readDailyTradeProjections: db.project, tradeEasternDay: (date: Date) => date.toISOString().slice(0, 10),
}))

const team = (externalId: string, wins: number, losses: number, ties = 0) => ({ externalId, teamName: externalId, wins, losses, ties })
const game = (week: number) => ({ week, homeRosterId: 'a', awayRosterId: 'b', home: 0, away: 0 })
const stat = (stat_id: string, name: string, enabled = 1) => ({ stat: { stat_id, name, enabled } })
const yahoo = { id: 'local', platform: 'yahoo', platformLeagueId: 'host', season: 2026, sport: 'NBA', leagueSize: 2, status: 'in_season',
  settings: { yahoo_settings: { scoring_type: 'head', uses_playoff: 1, num_playoff_teams: 2, playoff_start_week: 5,
    stat_categories: { stats: [stat('22', 'Points'), stat('11', 'Turnovers')] } } } }
const stored = (week: number, categories1: Record<string, number>, categories2: Record<string, number>) => ({
  data: { provider: 'yahoo', leagueId: 'host', season: 2026, week, pairs: [{ roster1: 'b', roster2: 'a', categories1, categories2 }] },
})

describe('imported league category trade evidence', () => {
  it('scores daily leagues with the host weights and refuses unsupported ESPN slot overrides', () => {
    const league = { ...yahoo, platform: 'espn', settings: { espn_settings: { scoringSettings: { scoringItems: [
      { statId: 0, points: 1 }, { statId: 3, points: 2 }, { statId: 14, points: -1 },
    ] } } } }
    const result = readImportedPointsWeights(league)
    expect(scoreImportedPoints(result.weights!, { pts: 22, ast: 7, fga: 13, reb: 12 })).toBe(23)
    league.settings.espn_settings.scoringSettings.scoringItems.push({ statId: 17, points: 1, pointsOverrides: { 4: 2 } } as never)
    expect(readImportedPointsWeights(league)).toEqual({ missing: ['threes by lineup slot'] })
    const mlb = { ...yahoo, sport: 'MLB', settings: { yahoo_settings: {
      stat_categories: { stats: [{ stat: { stat_id: '6', name: 'Walks', position_type: 'B' } },
        { stat: { stat_id: '30', name: 'Walks', position_type: 'P' } }] },
      stat_modifiers: { stats: [{ stat: { stat_id: '6', value: '2.6' } }, { stat: { stat_id: '30', value: '-1.3' } }] },
    } } }
    expect(readImportedPointsWeights(mlb)).toEqual({ weights: { bb: 2.6, p_bb: -1.3 } })
    const nhl = { ...league, sport: 'NHL', settings: { espn_settings: { scoringSettings: {
      scoringItems: [{ statId: 22, points: 5 }, { statId: 33, points: 1.4 }],
    } } } }
    expect(readImportedPointsWeights(nhl)).toEqual({ weights: { gwg: 5, defense_points: 1.4 } })
    expect(scoreImportedPoints(readImportedPointsWeights(nhl).weights!, { gwg: 0.2, defense_points: 0.5 })).toBe(1.7)
  })

  it('projects points in the host period with the saved lock and goalie minimum', async () => {
    const host = { ...yahoo, sport: 'NHL', settings: {
      yahoo_settings: { scoring_type: 'headpoint', roster_type: 'weekly', min_goalie_appearances: 3 },
      category_trade_calendar: [{ week: 2, startDay: '2027-02-01', endDay: '2027-02-07' }],
    } }
    const args = { league: host, sides: [], slots: ['G'], eligibility: { G: ['G'] } }
    db.project.mockResolvedValue({ scored: [{ id: 'a', before: { points: 12 }, after: { points: 19 } },
      { id: 'b', before: { points: 16 }, after: { points: 12 } }] })
    expect(await projectImportedPointsPeriod(args, 2)).toEqual({ deltas: new Map([['a', 7], ['b', -4]]) })
    expect(db.project).toHaveBeenLastCalledWith(expect.objectContaining({
      window: { week: 2, start: new Date('2027-02-01'), end: new Date('2027-02-08') },
      categories: false, requireUnstarted: true, lockLineupForWindow: true,
      pointsQualification: { stat: 'goalieAppearances', count: 3 },
    }))
    expect(importedTradeScheduleArgs(host, ['G'], 'points', new Date('2027-02-01T12:00:00Z')).gap).toContain('dated upcoming Yahoo')
  })

  it('uses the configured categories and handles the two record modes', async () => {
    const teams = [team('a', 4, 2), team('b', 2, 4)]
    db.cache.mockResolvedValue([stored(1, { 22: 120, 11: 13 }, { 22: 148, 11: 9 }),
      stored(2, { 22: 129, 11: 14 }, { 22: 151, 11: 11 }), stored(3, { 22: 160, 11: 9 }, { 22: 155, 11: 12 })])
    const read = await loadImportedCategoryHistory(yahoo, [1, 2, 3].map(game), teams)
    expect(read).toMatchObject({ displayOnly: false, scoring: { recordMode: 'each' } })
    const schedule = [1, 2, 3, 4].flatMap((week) => ['a', 'b'].map((rosterId) => ({
      week, rosterId, matchupId: 1, finalized: week < 4, leagueId: 'yahoo:host', seasonYear: 2026,
      pointsFor: 0, pointsAgainst: 0, win: 0,
    })))
    db.weekly.mockResolvedValue({ rows: schedule, periodsByLeague: new Map([['yahoo:host', { week: 4, season: 2026 }]]) })
    const project = vi.fn(async () => ({ deltas: new Map([['a', { points_scored: 10 }], ['b', { points_scored: -10 }]]), coverageLimited: true }))
    const result = await loadImportedTradeForecast({ league: yahoo, userId: 'u', teams, project })
    expect(project).toHaveBeenCalledWith(4, expect.objectContaining({ recordMode: 'each' }))
    expect(result.odds?.get('a')).toMatchObject({ currentPlayoffPct: 100, offerPlayoffPct: 100, currentTitlePct: null })
    expect(result.gaps.join(' ')).toContain('Unprojected players are excluded')
    const single = { ...yahoo, settings: { yahoo_settings: { ...yahoo.settings.yahoo_settings, scoring_type: 'headone' } } }
    expect(await loadImportedCategoryHistory(single, [1, 2, 3].map(game), [team('a', 2, 1), team('b', 1, 2)]))
      .toMatchObject({ scoring: { recordMode: 'most' } })
  })

  it('allows baseline odds for displayed ratio values and names what is missing from the adjustment', async () => {
    const league = { ...yahoo, sport: 'NHL', settings: { yahoo_settings: { ...yahoo.settings.yahoo_settings, min_goalie_appearances: 0,
      stat_categories: { stats: [stat('12', 'Save Percentage'), stat('14', 'Goals Against Average')] } } } }
    db.cache.mockResolvedValue([1, 2, 3].map((week) => stored(week, { 12: .9, 14: 3 }, { 12: .92, 14: 2 })))
    const read = await loadImportedCategoryHistory(league, [1, 2, 3].map(game), [team('a', 6, 0), team('b', 0, 6)])
    expect(read.displayOnly).toBe(true)
    expect(read.gaps[0]).toMatch(/SV%.*GAA/)
    const invalid = await loadImportedCategoryHistory(league, [1, 2, 3].map(game), [team('a', 4, 2), team('b', 2, 4)])
    expect(invalid.history).toBeUndefined()
    expect(invalid.gaps[0]).toContain('disagree')
  })

  it('uses published paired components and awards pitching categories to a team meeting the innings minimum', () => {
    const rules = readImportedCategoryRules({ ...yahoo, sport: 'MLB', settings: { yahoo_settings: { scoring_type: 'roto',
      stat_categories: { stats: [stat('2', 'Batting Average'), stat('3', 'H/AB', 0)] } } } }).value!
    expect(importedCategoryComponents({ '3.made': 9, '3.attempts': 27 }, rules, 'yahoo'))
      .toMatchObject({ totals: { h: 9, ab: 27 }, missing: [] })
    const k = { id: 'k', label: 'K', direction: 'higher' as const, computation: { kind: 'sum' as const, statKey: 'so' } }
    expect(tradeSeasonMatchup([{ outs: 18, so: 30 }], [{ outs: 22, so: 10 }], {
      categories: [k], recordMode: 'each', minimum: { stat: 'outs', count: 21, categories: ['k'] },
    })).toEqual({ home: 0, away: 1, ties: 0 })
  })

  it('breaks an ESPN most-categories tie with the configured ERA category', () => {
    const league = { ...yahoo, sport: 'MLB', platform: 'espn', settings: { espn_settings: { scoringSettings: {
      scoringType: 'H2H_MOST_CATEGORIES', matchupTieRule: 'STAT_POINTS', matchupTieRuleBy: 47,
      scoringItems: [{ statId: 47, isReverseItem: true }, { statId: 5, isReverseItem: false }],
    } } } }
    const rules = readImportedCategoryRules(league).value!
    const tie = importedEspnCategoryTie(league, rules)
    expect(tie).toEqual({ categoryId: 'era' })
    if (!tie) throw new Error('Expected a configured ESPN tiebreaker')
    expect(tradeSeasonMatchup([{ er: 1, outs: 27, hr: 0 }], [{ er: 3, outs: 27, hr: 4 }],
      { categories: rules.categories, recordMode: 'most', regularTie: tie }, true)).toEqual({ home: 2, away: 1, ties: 0 })
  })

  it('applies ESPN ineligibility and the configured regular-season tiebreak separately', () => {
    const cat = { id: 'w', label: 'W', direction: 'higher' as const, computation: { kind: 'sum' as const, statKey: 'w' } }
    const scoring = { categories: [cat], recordMode: 'most' as const, regularTie: { stat: 'espn_tie_stat', lowerWins: false } }
    expect(tradeSeasonMatchup([{ w: 3, ineligible_w: 1 }], [{ w: 1 }], scoring, true)).toMatchObject({ home: 0, away: 1 })
    expect(tradeSeasonMatchup([{ w: 2, espn_tie_stat: 5 }], [{ w: 2, espn_tie_stat: 4 }], scoring, true)).toMatchObject({ home: 1, away: 0 })
    expect(tradeSeasonMatchup([{ w: 2, espn_tie_stat: 5 }], [{ w: 2, espn_tie_stat: 4 }], scoring)).toMatchObject({ home: 0, away: 0 })
  })

  it('reads the ESPN MLB ratios from raw outs and makes Fantrax scoring-config IDs usable', () => {
    const espn = { ...yahoo, sport: 'MLB', platform: 'espn', settings: { espn_settings: { scoringSettings: { scoringType: 'ROTO',
      scoringItems: [{ statId: 2 }, { statId: 47, isReverseItem: true }, { statId: 41, isReverseItem: true }] } } } }
    const rules = readImportedCategoryRules(espn).value!
    const data = importedCategoryComponents({ 0: 100, 1: 26, 34: 90, 37: 20, 39: 11, 45: 8 }, rules, 'espn')
    expect(data).toMatchObject({ missing: [], totals: { h: 26, ab: 100, outs: 90, p_h: 20, p_bb: 11, er: 8 } })
    const fantrax = { ...espn, platform: 'fantrax', settings: { fantrax_settings: { scoringSystem: { type: 'HEAD_TO_HEAD_ROTI_MULTI_WIN',
      scoringCategorySettings: [{ configs: [{ scoringCategory: { id: '0200', shortName: 'HR' } },
        { scoringCategory: { id: '0500', shortName: 'ERA' } }] }] } } } }
    expect(readImportedCategoryRules(fantrax).value?.stats.map((row) => [row.sourceId, row.definition.id]))
      .toEqual([['0200', 'hr'], ['0500', 'era']])
  })

  it('recovers Fantrax NBA shot attempts only when the published rate and makes identify a unique count', () => {
    const league = { ...yahoo, platform: 'fantrax', settings: { fantrax_settings: { scoringSystem: {
      type: 'HEAD_TO_HEAD_ROTI_SINGLE_WIN', scoringCategorySettings: [{ configs: [
        { scoringCategory: { id: '1', shortName: '3PTM', name: 'Three Pointers Made' } },
        { scoringCategory: { id: '2', shortName: '3PT%', name: 'Three Point %' } },
      ] }],
    } } } }
    const rules = readImportedCategoryRules(league).value!
    expect(importedCategoryComponents({ 'Three Pointers Made': 34, 'Three Point %': 0.361702 }, rules, 'fantrax'))
      .toMatchObject({ totals: { three_point_made: 34, three_point_attempted: 94 }, missing: [] })
    expect(importedCategoryComponents({ '1': 0, '2': 0 }, rules, 'fantrax').missing).toEqual(['3P%'])
  })

  it('reads the Yahoo season stats subresource alongside nested team metadata', () => {
    const data = { fantasy_content: { team: [[{ team_key: '461.l.3.t.1' }], { team_stats: { coverage_type: 'season',
      stats: [{ stat: { stat_id: '1', value: '25' } }, { stat: { stat_id: '3', value: '25/78' } }] } }] } }
    expect(parseYahooSeasonCategoryTotals(data, '461.l.3.t.1')).toEqual({ '1': 25, '3.made': 25, '3.attempts': 78 })
    expect(parseYahooSeasonCategoryTotals(data, '461.l.3.t.2')).toBeUndefined()
  })

  it('projects imported roto with an explicit slot maximum and settled team totals', async () => {
    const league = { ...yahoo, sport: 'MLB', settings: { end_week: 2,
      yahoo_settings: { scoring_type: 'roto', stat_categories: { stats: [stat('1', 'Home Runs')] } },
      category_trade_calendar: [{ week: 2, startDay: '2026-06-01', endDay: '2026-06-08' }],
      category_trade_lineup: { mode: 'daily', limits: { gamesPlayedCaps: { C: 2 } } },
      category_trade_totals: { season: 2026, asOf: '2026-06-02T00:00:00Z', teams: { a: { 1: 5 }, b: { 1: 9 } } },
      category_trade_usage: { season: 2026, asOf: '2026-06-02T00:00:00Z',
        teams: { a: { C: { played: 1, max: 2 } }, b: { C: { played: 2, max: 2 } } } },
    } }
    const side = (redraftRosterId: string) => ({ redraftRosterId, before: [], after: [] })
    const score = (hr: number) => ({ totals: { hr }, ledger: [{ day: '2026-06-03', playerId: 'p',
      slot: 'C', positions: ['C'], gamesPlayed: 1, stats: { hr } }] })
    db.project.mockResolvedValue({ periods: [{ week: 2, scored: [{ id: 'a', before: score(3), after: score(5) },
      { id: 'b', before: score(30), after: score(30) }] }] })
    const args = { league, sides: [side('a'), side('b')], slots: ['C'], eligibility: { C: ['C'] } }
    const result = await loadImportedRotoTradeValue(args, new Date('2026-06-02T12:00:00Z'))
    expect(result.impact?.get('a')).toMatchObject({ beforePoints: 1, afterPoints: 2, delta: 1 })
    expect(result).toMatchObject({ tradeWeek: 2, throughWeek: 2 })
    const stale = await loadImportedRotoTradeValue(args, new Date('2026-06-04T12:00:00Z'))
    expect(stale.gap).toContain('current Yahoo season totals')
    const missing = await projectImportedCategoryPeriod({ ...args, league: yahoo }, 2)
    expect(missing.gap).toContain('lineup change cadence')
  })

  it('reads host usage and rejects a stale or differently capped league snapshot', async () => {
    const html = `<section id="position-caps-roto"><table><thead><tr><th>Pos</th><th>Played</th><th>Remaining</th><th>Projected</th><th>Max</th></tr></thead>
      <tbody><tr><td>OF</td><td>312</td><td>174</td><td>440</td><td>486</td></tr>
      <tr><td>Pitchers</td><td>1,122.2</td><td>217.1</td><td>1,310</td><td>1,340</td></tr></tbody></table></section>`
    expect(parseYahooRotoUsage(html)).toEqual({ OF: { played: 312, max: 486 }, pitchingOuts: { played: 3368, max: 4020 } })
    expect(parseYahooRotoUsage(html.replace('1,122.2', '1,122.3'))).toBeNull()
    expect(parseYahooRotoUsage(html.replace('position-caps-roto', 'other'))).toBeNull()
  })

  it('reads ordered Fantrax category and seeding tiebreakers from the host summary', () => {
    const html = `<ul><li><span>Lineup changes are executed:</span> Daily </li>
      <li><span>Playoffs will begin in this Scoring Period:</span> 20 (Mar 22/27 - Mar 28/27) <span>and last for</span> 3 periods (rounds).</li>
      <li><span>Number of teams qualifying for playoffs:</span> 8</li><li><span>Reseed each playoff round:</span> No</li></ul>
      <table><tr><th>Standings Tie Breakers</th></tr><tr><td><p>1. Head-to-head record vs. all teams tied with</p></td></tr>
      <tr><td><p>2. Most wins in entire season</p></td></tr><tr><td><p>3. Randomly selected</p></td></tr>
      <tr><th>Matchup Tie Breakers</th></tr><tr><td><p>1. Ahead in specific scoring category - Points</p></td></tr>
      <tr><td><p>2. Ahead in specific scoring category - Steals</p></td></tr>
      <tr><th>Playoff Tie Breakers</th></tr><tr><td><p>1. Head-to-head record vs. all teams tied with</p></td></tr></table>`
    const info = { playoffs: { used: true, firstPlayoffPeriod: 20, numPlayoffTeams: 8, mergePlayoffPeriods: false },
      scoringPeriods: [20, 21, 22].map((number) => ({ number })) }
    expect(parseFantraxCategoryRulesSummary(html, info)).toEqual({ standings: ['head_to_head', 'more_wins', 'coin_flip'],
      matchupCategories: ['Points', 'Steals'], higherSeedWins: false, playoffHeadToHead: true,
      bracket: { reseed: false, roundLengths: [1, 1, 1] }, lineupMode: 'daily', lineupLimitsKnown: false, minimum: null })
    expect(parseFantraxCategoryRulesSummary(html.replace('Most wins in entire season', 'Other'), info).standings).toBeNull()
  })

  it('forecasts a custom postseason from the host’s fixed seeds and settled winners', async () => {
    const ids = ['a', 'b', 'c', 'd']
    const days = [1, 2, 3]
    const league = { ...yahoo, leagueSize: 4, settings: { yahoo_settings: { ...yahoo.settings.yahoo_settings,
      scoring_type: 'headone', num_playoff_teams: 4, playoff_start_week: 4, playoff_end_week: 5, uses_playoff_reseeding: 0,
      playoff_tiebreaker: 'higher_seed', stat_categories: { stats: [stat('22', 'Points')] }, categoryPlayoff: {
        season: 2026, firstWeek: 4, currentWeek: 5, fieldSize: 4,
        seeds: [{ id: 'b', seed: 1 }, { id: 'a', seed: 2 }, { id: 'd', seed: 3 }, { id: 'c', seed: 4 }],
        games: [{ id: 's1', week: 4, home: 'b', away: 'a', winner: 'AWAY' },
          { id: 's2', week: 4, home: 'd', away: 'c', winner: 'AWAY' },
          { id: 'f', week: 5, home: 'a', away: 'c', winner: 'UNDECIDED' },
          { id: 'third', week: 5, home: 'b', away: 'd', winner: 'UNDECIDED' }],
      } } } }
    const rows = days.flatMap((week) => ids.map((rosterId, i) => ({ week, rosterId, matchupId: Math.floor(i / 2),
      finalized: true, leagueId: 'yahoo:host', seasonYear: 2026, pointsFor: 0, pointsAgainst: 0 })))
    db.weekly.mockResolvedValue({ rows, periodsByLeague: new Map([['yahoo:host', { week: 5, season: 2026 }]]) })
    db.cache.mockResolvedValue(days.map((week) => ({ data: { ...stored(week, {}, {}).data, pairs: [
      { roster1: 'a', roster2: 'b', categories1: { 22: 140 }, categories2: { 22: 110 } },
      { roster1: 'c', roster2: 'd', categories1: { 22: 130 }, categories2: { 22: 121 } },
    ] } })))
    const teams = [team('a', 3, 0), team('b', 0, 3), team('c', 3, 0), team('d', 0, 3)]
    const project = vi.fn(async () => ({ deltas: new Map([['a', { points_scored: -30 }], ['c', { points_scored: 30 }]]) }))
    const forecast = await loadImportedTradeForecast({ league, userId: 'u', teams, project })
    expect(project).toHaveBeenCalledTimes(1)
    expect(project).toHaveBeenCalledWith(5, expect.anything())
    expect(forecast.odds?.get('a')).toMatchObject({ currentPlayoffPct: 100, currentTitlePct: 100, offerTitlePct: 0 })
    expect(forecast.odds?.get('b')).toMatchObject({ currentPlayoffPct: 100, currentTitlePct: 0 })
    expect(forecast.odds?.get('c')).toMatchObject({ currentPlayoffPct: 100, currentTitlePct: 0, offerTitlePct: 100 })
    expect(loadLockedImportedCategoryBracket(league, ids, 6, { start: 4, fieldSize: 4, roundLengths: [1, 1], reseed: false })).toBeNull()
  })

  it('uses ESPN’s edited points bracket and preserves its settled winners', async () => {
    const ids = ['1', '2', '3', '4']
    const scoringSettings = { scoringType: 'H2H_POINTS', playoffMatchupTieRule: 'HIGHER_SEED' }
    const scheduleSettings = { matchupPeriodCount: 3, playoffTeamCount: 4, playoffSeedingRule: 'TOTAL_POINTS_SCORED',
      playoffReseed: false, matchupPeriods: { 1: [1], 2: [2], 3: [3], 4: [4], 5: [5] } }
    const host = {
      seasonId: 2026, settings: { scoringSettings, scheduleSettings },
      status: { currentMatchupPeriod: 5, isPlayoffMatchupEdited: true },
      teams: ids.map((id, index) => ({ id: Number(id), playoffSeed: index + 1 })),
      schedule: [
        { id: 7, matchupPeriodId: 4, playoffTierType: 'WINNERS_BRACKET', home: { teamId: 1 }, away: { teamId: 2 }, winner: 'AWAY', nextMatchupId: 9 },
        { id: 8, matchupPeriodId: 4, playoffTierType: 'WINNERS_BRACKET', home: { teamId: 3 }, away: { teamId: 4 }, winner: 'AWAY', nextMatchupId: 9 },
        { id: 9, matchupPeriodId: 5, playoffTierType: 'WINNERS_BRACKET', home: { teamId: 2, pointsByScoringPeriod: { 5: 9 } }, away: { teamId: 4 }, winner: 'UNDECIDED' },
      ],
    }
    const bracket = readEspnCategoryPlayoff(host)
    expect(bracket).toMatchObject({ edited: true, games: [{}, {}, { underway: true }] })
    const league = { ...yahoo, platform: 'espn', leagueSize: 4, settings: { espn_settings: {
      scoringSettings, scheduleSettings, categoryPlayoff: bracket, playoffMatchupsEdited: true,
    } } }
    expect(readImportedPlayoffRules(league, ids).value).toMatchObject({
      roundLengths: null, bracketGap: expect.stringContaining('commissioner-edited'),
    })
    const rows = [1, 2, 3].flatMap((week) => ids.map((rosterId, index) => ({ week, rosterId,
      matchupId: Math.floor(index / 2), finalized: true, leagueId: 'espn:host', seasonYear: 2026,
      pointsFor: index % 2 ? 100 : 130, pointsAgainst: index % 2 ? 130 : 100, win: index % 2 ? 0 : 1 })))
    db.weekly.mockResolvedValue({ rows, periodsByLeague: new Map([['espn:host', { week: 5, season: 2026 }]]) })
    const project = vi.fn(async () => ({ deltas: new Map([['2', 80], ['4', -80]]) }))
    const teams = ids.map((id, index) => team(id, index % 2 ? 0 : 3, index % 2 ? 3 : 0))
    const forecast = await loadImportedTradeForecast({ league, teams, userId: 'u', project })
    expect(project).toHaveBeenCalledWith(5, null)
    expect(forecast.odds?.get('1')).toMatchObject({ currentPlayoffPct: 100, currentTitlePct: 0 })
    expect(forecast.odds?.get('2')).toMatchObject({ currentPlayoffPct: 100, currentTitlePct: 100, offerTitlePct: 100 })

    scheduleSettings.matchupPeriods[5].push(6)
    const underway = await loadImportedTradeForecast({ league, teams, userId: 'u', project })
    expect(underway.odds?.get('2')).toMatchObject({ currentPlayoffPct: 100, currentTitlePct: null })
    scheduleSettings.playoffSeedingRule = 'UNKNOWN'
    const missingSeedingRule = await loadImportedTradeForecast({ league, teams, userId: 'u', project })
    expect(missingSeedingRule.odds?.get('2')).toMatchObject({ currentPlayoffPct: 100, currentTitlePct: null })
    expect(missingSeedingRule.gaps.join(' ')).toContain('seeding tiebreakers')
  })

  it('reads Fantrax skater time on ice as a ratio and requires both components for adjusted forecasts', () => {
    const league = { ...yahoo, sport: 'NHL', platform: 'fantrax', settings: { fantrax_settings: { scoringSystem: {
      type: 'HEAD_TO_HEAD_ROTI_MULTI_WIN', scoringCategorySettings: [{ configs: [
        { scoringCategory: { id: '2347', name: 'Time On Ice Per Game', shortName: 'TOI' } },
        { enabled: false, scoringCategory: { id: 'games', name: 'Skater Games Played' } },
        { enabled: false, scoringCategory: { id: 'minutes', name: 'Skater Minutes Played' } },
      ] }],
    } } } }
    const rules = readImportedCategoryRules(league).value!
    expect(rules.categories).toMatchObject([{ id: 'nhl_skater_toi_per_game', computation: {
      numeratorStatKey: 'skater_toi', denominatorStatKey: 'skater_gp',
    } }])
    expect(importedCategoryComponents({ '2347': 19.164189 }, rules, 'fantrax').missing).toEqual(['Time On Ice Per Game'])
    expect(importedCategoryComponents({ games: 7, minutes: 130 }, rules, 'fantrax')).toEqual({
      totals: { skater_gp: 7, skater_toi: 130 }, missing: [],
    })
    expect(normalizeNhlGameStats({ group: 'skaters', stats: { goals: 0, time_on_ice_minutes: 19.5 } }).stats)
      .toMatchObject({ skater_toi: 19.5, skater_gp: 1 })
    expect(normalizeNhlGameStats({ group: 'goalies', stats: { saves: 20, time_on_ice_minutes: 60 } }).stats)
      .not.toHaveProperty('skater_gp')
  })

  it('reads raw combined roto counts and rejects inconsistent or percentage-only exports', () => {
    const teams = [team('a', 0, 0), team('b', 0, 0)]
    const fields = ['h', 'ab', 'outs', 'obp_times_on_base', 'obp_opportunities']
    const table = 'Team\tH/AB\tIP\tBB\tHBP\tSF\na\t37/120\t10.2\t9\t3\t2\nb\t28/100\t15.1\t5\t1\t0'
    expect(parseRotoTotalsTable(table, teams, fields)).toEqual({
      a: { h: 37, ab: 120, outs: 32, obp_times_on_base: 49, obp_opportunities: 134 },
      b: { h: 28, ab: 100, outs: 46, obp_times_on_base: 34, obp_opportunities: 106 },
    })
    expect(parseRotoTotalsTable(table.replace('37/120', '0.308'), teams, fields)).toBeNull()
    expect(parseRotoTotalsTable(table.replace('37/120', '125/120'), teams, fields)).toBeNull()
    expect(parseRotoTotalsTable('Team,FGM/FGA,FGMa\na,4/8,5/8\nb,6/9,6/9', teams,
      ['field_goals_made', 'field_goals_attempted'])).toBeNull()
  })

  it('excludes imported Yahoo injured reserve slots from NHL trade lineups', () => {
    const settings = { roster_positions: ['C:2', 'G:2', 'BN:4', 'IR+:2', 'IL+:1', 'NA:1'] }
    const starters = expandImportedTradeSlots(settings, null).filter((slot) => !isNonStarterSlot(slot))
    expect(starters).toEqual(['C', 'C', 'G', 'G'])
    const roster = resolveRedraftRosterConfig('NHL', { starter_slots: { C: 2, G: 2, BN: 4, 'IR+': 2, 'IL+': 1, NA: 1 } })
    expect([...roster.starterCapacities]).toEqual([['C', 2], ['G', 2]])
    expect(roster.irSlots).toBe(4)
  })

  it('reads a cumulative Fantrax skater clock interval and separate official goalie stats', () => {
    const clock = { ranges: [{ range: { start: 0, end: 60 }, points: 2, interval: 23 }],
      rangeType: 'PER_GAME', position: { code: 'DEFAULT' }, cumulative: true, points: 0,
      scoringCategory: { code: 'INDIVIDUAL_TIME_ON_ICE_SKATERS_PER_GAME', name: 'Time On Ice Per Game' } }
    const goalie = (code: string, points: number) => ({
      scoringCategory: { code }, position: { code: 'DEFAULT' }, points,
    })
    const configs = [{ group: { code: 'HOCKEY_SKATING' }, configs: [clock] },
      { group: { code: 'HOCKEY_GOALIE' }, configs: [
        goalie('INDIVIDUAL_GOALS', 10), goalie('INDIVIDUAL_ASSISTS', 4), goalie('INDIVIDUAL_PENALTY_MINUTES', -1),
      ] }]
    const league = { ...yahoo, sport: 'NHL', platform: 'fantrax', settings: { fantrax_settings: { scoringSystem: {
      type: 'HEAD_TO_HEAD_POINTS_BASED', scoringCategorySettings: configs,
    } } } }
    const scoring = readImportedPointsWeights(league)
    expect(scoring.nhlTimeOnIceTier).toEqual({ end: 60, interval: 23, points: 2 })
    expect(scoring.weights).toEqual({ skater_toi_intervals: 2, goalie_goals: 10, goalie_assists: 4, goalie_penalty_minutes: -1 })
    clock.cumulative = false
    expect(readImportedPointsWeights(league)).toEqual({ missing: ['Time On Ice Per Game uses scoring tiers'] })
  })

  it('reads Fantrax’s observed goalie appearance penalty and recovers unambiguous ratio components', () => {
    const settings = '<li><span>Lineup changes are executed:</span>Daily</li><h5>Scoring</h5>' +
      '<p>Team Minimum and Maximum Requirements per Scoring Period</p><table><tr><th>Scoring Category</th></tr>' +
      '<tr><td>Games Played - Goalies</td><td>3</td><td>None</td></tr></table>' +
      '<p>The team will get a loss for each averaged skater stat (PPG, FO%, etc.) or goalie stat (e.g. GAA, SV%, etc.), depending on the scoring category whose minimum has not been met, for the scoring period.</p>' +
      '<p>Prorate Min/Max according to period length: No</p><h5>Other Scoring Preferences</h5>'
    const summary = parseFantraxCategoryRulesSummary(settings, {})
    expect(summary).toMatchObject({ lineupLimitsKnown: true, minimum: { scope: 'matchup', count: 3 } })
    const league = { ...yahoo, sport: 'NHL', platform: 'fantrax', settings: { fantrax_settings: {
      categoryRulesSummary: summary,
      scoringSystem: { type: 'HEAD_TO_HEAD_ROTI_MULTI_WIN', scoringCategorySettings: [{ configs: [
        { scoringCategory: { id: 'sv', name: 'Saves' } },
        { scoringCategory: { id: 'svp', name: 'Save Percentage' } },
        { scoringCategory: { id: 'gaa', name: 'Goals Against Average' } },
      ] }] },
    } } }
    const rules = readImportedCategoryRules(league).value!
    expect(importedCategoryMinimum(league, rules)).toEqual({ stat: 'g_start', scope: 'matchup', count: 3,
      categories: ['nhl_sv_pct', 'nhl_gaa'] })
    const recovered = importedCategoryComponents({ sv: 92, svp: 0.92, gaa: 2 }, rules, 'fantrax')
    expect(recovered).toEqual({ missing: [], totals: { g_sv: 92, g_sa: 100, g_ga: 8, g_toi: 240 } })
    expect(importedCategoryComponents({ sv: 0, svp: 0, gaa: 0 }, rules, 'fantrax').missing)
      .toEqual(['SV%', 'GAA'])
  })

  it('uses host lineup eligibility for imported multi-position players', () => {
    const lineup = fillLineup([
      { playerId: 'first', position: 'C', eligibleSlots: ['UTIL'], projectedPoints: 10 },
      { playerId: 'second', position: '1B', eligibleSlots: ['C', 'UTIL'], projectedPoints: 7 },
    ], ['C', 'UTIL'], { C: ['C'], UTIL: ['C', '1B'] })
    expect(lineup.assignments).toEqual([{ slot: 'C', playerId: 'second' }, { slot: 'UTIL', playerId: 'first' }])
  })

  it('accepts a fresh Fantrax export with the actual lineup policy and uses roto rank in the offer scenario', async () => {
    const now = new Date('2026-12-07T12:00:00Z')
    const league = { ...yahoo, platform: 'fantrax', starters: ['PG'], settings: { fantrax_settings: {
      lastPeriod: 4, scoringPeriods: [{ number: 4, startDate: '2026-12-08T19:00:00.0-0500', endDate: '2026-12-11T18:59:59.0-0500' }],
      scoringSystem: { type: 'ROTISSERIE', scoringCategorySettings: [{ configs: [
        { weight: 2, scoringCategory: { id: '17', name: 'Points', shortName: 'PTS' } },
      ] }] },
    } } }
    const teams = [team('a', 0, 0), team('b', 0, 0)]
    const totals = parseRotoTotalsTable('Team,PTS\na,50\nb,60', teams, ['points_scored'])
    const upload = { leagueId: league.id, platform: league.platform, season: 2026, asOf: now.toISOString(),
      totals, lineup: { mode: 'daily', gamesPlayedCaps: {}, seasonPitchingOuts: null } }
    expect(validateCategoryUpload({ ...upload, leagueId: 'other' }, league, teams, ['PG'], now).error).toMatch(/different league/)
    expect(validateCategoryUpload(upload, league, teams, ['PG'], now).data).toBeDefined()
    const slot = 'PG'
    const score = (points_scored: number) => ({ totals: { points_scored }, ledger: [{ day: '2026-12-09', playerId: 'p',
      slot, positions: ['PG'], gamesPlayed: 1, stats: { points_scored } }] })
    db.project.mockResolvedValue({ periods: [{ week: 4, scored: [{ id: 'a', before: score(10), after: score(30) },
      { id: 'b', before: score(12), after: score(9) }] }] })
    const result = await loadImportedRotoTradeValue({ league: { ...league, settings: { ...league.settings, category_trade_upload: upload } },
      sides: teams.map(({ externalId }) => ({ redraftRosterId: externalId, before: [], after: [] })), slots: [slot],
      eligibility: { PG: ['PG'] } }, now)
    expect(result.impact?.get('a')).toMatchObject({ beforePoints: 2, afterPoints: 4, delta: 2 })
    expect(result).toMatchObject({ basis: expect.stringMatching(/league data you supplied/) })
    expect(parseYahooUsageTable('Pos\tPlayed\tRemaining\tProjected\tMax\nOF\t312\t174\t440\t486\nPitchers\t1122.2\t217.1\t1310\t1340', ['OF']))
      .toEqual({ OF: { played: 312, max: 486 }, pitchingOuts: { played: 3368, max: 4020 } })
  })

  it('joins private Yahoo full team keys to the numeric matchup ledger and uses uploaded custom round periods', async () => {
    const a = '461.l.88.t.1', b = '461.l.88.t.2'
    const league = { ...yahoo, settings: { yahoo_settings: { ...yahoo.settings.yahoo_settings, playoff_start_week: 4,
      scoring_type: 'headone', stat_categories: { stats: [stat('22', 'Points')] } }, category_trade_upload: {
        season: 2026, bracket: { currentWeek: 5, reseed: false, tiebreaker: 'higher_seed',
          rounds: [{ week: 4, length: 1 }], seeds: [{ id: b, seed: 1 }, { id: a, seed: 2 }],
          games: [{ id: 'final', week: 4, home: a, away: b, winner: 'UNDECIDED', next: null }],
        },
      } } }
    const days = [1, 2, 3]
    db.cache.mockResolvedValue(days.map((week) => ({ data: { ...stored(week, {}, {}).data, pairs: [
      { roster1: '1', roster2: '2', categories1: { 22: 140 }, categories2: { 22: 110 } },
    ] } })))
    const rows = days.flatMap((week) => ['1', '2'].map((rosterId) => ({ week, rosterId, matchupId: 1,
      finalized: true, leagueId: 'yahoo:host', seasonYear: 2026, pointsFor: 0, pointsAgainst: 0 })))
    const slate = (week: number) => ({ rows, periodsByLeague: new Map([['yahoo:host', { week, season: 2026 }]]) })
    const project = vi.fn(async () => ({ deltas: new Map([[a, { points_scored: -40 }], [b, { points_scored: 40 }]]) }))
    const teams = [team(a, 3, 0), team(b, 0, 3)]
    db.weekly.mockResolvedValue(slate(5))
    expect((await loadImportedTradeForecast({ league, userId: 'u', teams, project })).odds?.get(a)?.currentTitlePct).toBeNull()
    league.settings.category_trade_upload.bracket.currentWeek = 4
    db.weekly.mockResolvedValue(slate(4))
    const result = await loadImportedTradeForecast({ league, userId: 'u', teams, project })
    expect(result.odds?.get(a)).toMatchObject({ currentPlayoffPct: 100, currentTitlePct: 100, offerTitlePct: 0 })
    expect(result).toMatchObject({ basis: expect.stringContaining('host bracket you supplied') })
    const bracket = league.settings.category_trade_upload.bracket
    bracket.rounds[0]!.length = 2
    const partialGame = { ...bracket.games[0]!, underway: true, partial: { completed: 1,
      home: { points_scored: 20 }, away: { points_scored: 150 } } }
    const withPartial = { ...league, settings: { ...league.settings, category_trade_upload: { ...league.settings.category_trade_upload,
      bracket: { ...bracket, games: [partialGame] } } } }
    const projected = await loadImportedTradeForecast({ league: withPartial, userId: 'u', teams, project })
    expect(projected.odds?.get(a)).toMatchObject({ currentPlayoffPct: 100, currentTitlePct: 0, offerTitlePct: null })
    expect(projected.odds?.get(b)?.currentTitlePct).toBe(100)
  })

  it('maps ESPN pro dates to real matchup periods instead of confusing them with daily scoring IDs', () => {
    const pro = { proTeams: [{ proGamesByScoringPeriod: { 1: [{ date: Date.parse('2026-06-01T23:00:00Z') }],
      3: [{ date: Date.parse('2026-06-03T23:00:00Z') }] } }] }
    const league = { status: { firstScoringPeriod: 1, finalScoringPeriod: 4 },
      schedule: [{ matchupPeriodId: 1, home: { pointsByScoringPeriod: { 1: 0, 2: 0 } } },
        { matchupPeriodId: 2, home: { pointsByScoringPeriod: { 3: 0, 4: 0 } } }] }
    expect(parseEspnCategoryCalendar(pro, league)).toEqual([
      { week: 1, startDay: '2026-06-01', endDay: '2026-06-02' }, { week: 2, startDay: '2026-06-03', endDay: '2026-06-04' },
    ])
  })
})
