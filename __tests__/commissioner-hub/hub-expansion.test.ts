import { describe, expect, it, vi } from 'vitest'
vi.mock('server-only', () => ({}))
import { replayRotoCategories, replayScoringWeight, rotoPeriodsFromMatchups, teamStats, type ScoreReplayRow } from '@/lib/core-app/commissioner/scoringReplay'
import { applyReplayedRule } from '@/lib/core-app/commissioner/scoringReplayService'
import { commissionerScoringForSeason } from '@/lib/redraft/commissionerScoringHistory'
import { scoringRulesFingerprint } from '@/lib/bestball/resultRuleStamp'
import { resolveLeagueScoringRules } from '@/lib/redraft/leagueScoringRules'
import { readManagerFollowUpPolicy, parseManagerFollowUpPolicy } from '@/lib/commissioner-hub/followUpPolicy'
import { commissionerActivityRules } from '@/lib/commissioner-hub/activityRules'
import { workbookRows } from '@/lib/core-app/commissioner/roadToGloryWorkbook'
import { matchingPublisherUrl } from '@/lib/storyline-studio/sourceLinks'
import { resolveLeagueCategories } from '@/lib/category-scoring/leagueScoringType'

const game = (week: number, a: string, b: string, homeScore: number, awayScore: number, aStats: Record<string, number>, bStats: Record<string, number>, roto = false): ScoreReplayRow =>
  ({ week, homeRosterId: a, awayRosterId: b, homeScore, awayScore, lineupSnapshots: {
    ...(roto ? { categoryRecordMode: 'roto' } : {}), redraftScoring: { home: { statTotals: aStats }, away: { statTotals: bStats } },
  } })

describe('scoring proposals', () => {
  it('replays real fixture inputs, reports changed results, and measures standings spread', () => {
    const fixtures = [
      game(1, 'A', 'B', 100, 99, {}, {}), game(1, 'C', 'D', 90, 50, {}, {}),
      game(2, 'A', 'C', 100, 99, {}, {}), game(2, 'B', 'D', 90, 50, {}, {}),
      game(3, 'A', 'D', 100, 99, {}, { rec_yd: 200 }), game(3, 'B', 'C', 95, 94, {}, {}),
    ]
    const value = (game: ScoreReplayRow, side: 'home' | 'away') => teamStats(game, side)?.rec_yd ?? 0
    expect(replayScoringWeight(fixtures, .01, value)).toMatchObject({
      weeks: 3, games: 6, changedResults: 1, beforeSpread: 100, afterSpread: 33.33,
    })
    expect(replayScoringWeight(fixtures.slice(0, 4), .01, value)).toBeNull()
  })

  it('normalizes roto standings per category when comparing a smaller set', () => {
    const categories = resolveLeagueCategories({}, 'nba_9cat')!
    const fixtures = [1, 2, 3].flatMap((week) => [
      game(week, 'A', 'B', 0, 0, { pts: 20, reb: 1, ast: 1 }, { pts: 1, reb: 8, ast: 2 }, true),
      game(week, 'C', 'D', 0, 0, { pts: 17, reb: 10, ast: 1 }, { pts: 19, reb: 4, ast: 6 }, true),
    ])
    expect(replayRotoCategories(rotoPeriodsFromMatchups(fixtures), categories, categories.slice(1))).toMatchObject({ weeks: 3, games: null, changedResults: null })
    expect(replayRotoCategories(rotoPeriodsFromMatchups(fixtures.slice(0, 4)), categories, categories.slice(1))).toBeNull()
  })

  it('writes the real rule for the target season, preserves the earlier season and rejects changed rules', () => {
    const league = { id: 'L', sport: 'NFL', platform: 'allfantasy', leagueType: 'dynasty', settings: {} }
    const rule = { kind: 'weight', key: 'te_premium', label: 'TE reception bonus', before: 0, after: .25, basis: scoringRulesFingerprint(league)! } as const
    const next = applyReplayedRule(league, rule, 2027)!
    expect(resolveLeagueScoringRules({ ...league, settings: next, season: 2027 })?.overrides.te_premium).toBe(.25)
    expect(resolveLeagueScoringRules({ ...league, settings: next, season: 2026 })?.overrides.te_premium).toBeUndefined()
    expect(applyReplayedRule({ ...league, settings: next }, rule, 2027)).toBeNull()
    expect(commissionerScoringForSeason(next, 2026)).toMatchObject({ sportConfig: null })
  })
})

it('applies a configured offseason inactivity window and leaves the default paused', () => {
  expect(readManagerFollowUpPolicy(null)).toEqual({ inSeasonDays: 14, offseasonDays: 0 })
  expect(parseManagerFollowUpPolicy({ inSeasonDays: 0, offseasonDays: 15 })).toBeNull()
  const league = { leagueType: 'dynasty', lifecycleState: 'offseason' }
  expect(commissionerActivityRules(league).inactivityExpected).toBe(false)
  expect(commissionerActivityRules({ ...league, settings: { commissionerManagerFollowUp: { inSeasonDays: 10, offseasonDays: 45 } } }))
    .toMatchObject({ inactivityDays: 45, inactivityExpected: true, lineupsExpected: false })
})

it('returns workbook rows only for connected leagues the commissioner can read', () => {
  expect(workbookRows([['one', 'Promotion deadline', 'January 5', '2026-12-07'], ['secret', 'Other league', 2], ['one', '', 1]], new Set(['one'])))
    .toEqual([{ leagueId: 'one', title: 'Promotion deadline', value: 'January 5', updated: '2026-12-07' }])
})

it('links only an unambiguous HTTPS article from the recorded publisher', () => {
  const publishedAt = new Date('2026-12-07T13:00:00Z')
  const news = { headline: 'A new starting goalie', source: 'Sports Feed', publishedAt }
  const article = { title: news.headline, source: 'sports feed', publishedAt, sourceUrl: 'https://example.com/story' }
  expect(matchingPublisherUrl(news, [{ ...article, source: 'Other publisher' }, article])).toBe(article.sourceUrl)
  expect(matchingPublisherUrl(news, [article, { ...article, sourceUrl: 'https://example.com/another-story' }])).toBeUndefined()
  expect(matchingPublisherUrl(news, [{ ...article, sourceUrl: 'javascript:alert(1)' }])).toBeUndefined()
})
