/**
 * A season-total Best Ball league has NO playoffs by default: the points leader over the whole season wins
 * (owner, 2026-12-04 — best ball season-end audit decision 1).
 *
 * Before: every season-total league defaulted to `playoffFormat: 'advancement'` with the sport profile's 4–6 playoff
 * teams. `'advancement'` is acted on only by a tournament, so a league that never plays head-to-head finished in a
 * head-to-head bracket — and soccer, whose profile says "no playoffs", got a 4-team one (audit findings 6 and 7).
 *
 * Only NEW leagues change. `normalizeBestBallSettings` also reads saved leagues, and a saved league already playing
 * a season built with playoff weeks must not be switched to "no playoffs" underneath it.
 */
import { describe, expect, it } from 'vitest'
import {
  BEST_BALL_FULL_SEASON_WEEKS,
  getBestBallSportProfile,
  getDefaultBestBallSettings,
  normalizeBestBallSettings,
} from '@/lib/bestball/rules'
import { isBestBallNoPlayoffLeague, noPlayoffChampionRule } from '@/lib/bestball/noPlayoffSeason'
import { getDefaultBestBallSetup } from '@/lib/create-league-v2/state'
import { withBestBallCompetition, withBestBallPlayoffTeams } from '@/lib/create-league-v2/bestBallWizard'

const SEASON_TOTAL_SPORTS = ['NBA', 'NHL', 'MLB', 'NCAAB', 'SOCCER'] as const
const H2H_SPORTS = ['NFL', 'NCAAF'] as const

const asLeague = (bb: object) => ({ leagueType: 'best_ball', bestBallMode: true, settings: { league_type: 'best_ball', best_ball_settings: bb } })

describe('a new season-total league defaults to no playoffs', () => {
  it.each(SEASON_TOTAL_SPORTS)('%s: no playoffs, the whole season, and the season engine crowns the points leader', (sport) => {
    const d = getDefaultBestBallSettings(sport)
    expect(d).toMatchObject({ matchupFormat: 'cumulative', cumulativeScoring: true, playoffFormat: 'none', playoffTeams: 0 })
    expect(d.regularSeasonLength).toBe(BEST_BALL_FULL_SEASON_WEEKS[sport])
    expect(isBestBallNoPlayoffLeague(asLeague(d))).toBe(true)
    expect(noPlayoffChampionRule(asLeague(d).settings)).toBe('points_leader')
  })

  it('soccer: the 38-week season its profile describes, not a 4-team bracket in weeks 35–36', () => {
    expect(getDefaultBestBallSettings('SOCCER')).toMatchObject({ playoffFormat: 'none', playoffTeams: 0, regularSeasonLength: 38 })
  })

  it('an Underdog-style league is season-total in every sport, so it has no playoffs either', () => {
    expect(getDefaultBestBallSettings('NFL', 'underdog')).toMatchObject({ cumulativeScoring: true, playoffFormat: 'none', playoffTeams: 0, regularSeasonLength: 17 })
  })

  it.each(H2H_SPORTS)('[control] %s head-to-head keeps its bracket', (sport) => {
    const profile = getBestBallSportProfile(sport)
    expect(getDefaultBestBallSettings(sport)).toMatchObject({
      matchupFormat: 'h2h', playoffFormat: 'bracket', playoffTeams: profile.defaultPlayoffTeams, regularSeasonLength: profile.defaultRegularSeasonLength,
    })
  })

  it('the wizard opens a season-total sport on no playoffs', () => {
    expect(getDefaultBestBallSetup('NBA')).toMatchObject({ playoffFormat: 'none', playoffTeams: 0, regularSeasonLength: 25 })
  })
})

describe('creating a league (newLeague) with no playoff choice made', () => {
  const create = (sport: string, bestBall: Record<string, unknown>) =>
    normalizeBestBallSettings({ newLeague: true, sport, teamCount: 12, conceptSetup: { bestBall } })

  it('🛑 an API caller asking only for season-total scoring gets no playoffs and the whole season', () => {
    expect(create('NFL', { cumulativeScoring: true })).toMatchObject({ playoffFormat: 'none', playoffTeams: 0, regularSeasonLength: 17 })
    expect(create('NBA', {})).toMatchObject({ playoffFormat: 'none', playoffTeams: 0, regularSeasonLength: 25 })
  })

  it('a season length the caller chose is kept', () => {
    expect(create('NBA', { regularSeasonLength: 20 })).toMatchObject({ playoffFormat: 'none', playoffTeams: 0, regularSeasonLength: 20 })
  })

  it('a commissioner who asks for playoffs still gets them', () => {
    expect(create('NBA', { playoffTeams: 6 })).toMatchObject({ playoffTeams: 6, playoffFormat: 'advancement' })
    expect(create('NBA', { playoffFormat: 'bracket', playoffTeams: 4 })).toMatchObject({ playoffTeams: 4, playoffFormat: 'bracket' })
  })

  it('[control] head-to-head is untouched', () => {
    expect(create('NFL', {})).toMatchObject({ matchupFormat: 'h2h', playoffFormat: 'bracket', playoffTeams: 6 })
  })

  it('[control] a tournament is untouched: its rounds are its post-season', () => {
    expect(create('NFL', { tournamentEnabled: true })).toMatchObject({ contestStructure: 'tournament', playoffFormat: 'advancement', playoffTeams: 0 })
  })
})

describe('🛑 a SAVED league is read exactly as before', () => {
  // A saved season-total block missing its playoff keys: it was built with playoff weeks, so it must not turn into
  // a no-playoff league on read — a no-playoff finish would wait on weeks that have no games.
  const read = (sport: string, bestBall: Record<string, unknown>) =>
    normalizeBestBallSettings({ sport, teamCount: 12, conceptSetup: { bestBall } })

  it.each(SEASON_TOTAL_SPORTS)('%s: a missing playoff key still reads as the old bracket', (sport) => {
    const profile = getBestBallSportProfile(sport)
    const r = read(sport, {})
    expect(r).toMatchObject({ playoffFormat: 'advancement', playoffTeams: profile.defaultPlayoffTeams, regularSeasonLength: profile.defaultRegularSeasonLength })
    expect(isBestBallNoPlayoffLeague(asLeague(r))).toBe(false)
  })

  it('a saved no-playoff league still reads as no playoffs', () => {
    expect(read('NBA', { playoffFormat: 'none', playoffTeams: 0, regularSeasonLength: 25 })).toMatchObject({ playoffFormat: 'none', playoffTeams: 0, regularSeasonLength: 25 })
  })
})

describe('the wizard: switching competition', () => {
  const nfl = getDefaultBestBallSetup('NFL')
  const ctx = { sport: 'NFL' as const, teamCount: 12, defaults: nfl }

  it('🛑 head-to-head → season total turns playoffs off and plays the whole season', () => {
    expect(withBestBallCompetition(nfl, 'season_total', ctx)).toMatchObject({
      matchupFormat: 'cumulative', cumulativeScoring: true, playoffFormat: 'none', playoffTeams: 0, regularSeasonLength: 17,
    })
  })

  it('season total → head-to-head brings the bracket back, with weeks left to play it', () => {
    const back = withBestBallCompetition(withBestBallCompetition(nfl, 'season_total', ctx), 'h2h', ctx)
    expect(back).toMatchObject({ matchupFormat: 'h2h', playoffFormat: 'bracket', playoffTeams: nfl.playoffTeams, regularSeasonLength: nfl.regularSeasonLength })
  })

  it('a season-total sport switched to head-to-head gets its sport bracket, not the empty season-total default', () => {
    const nba = getDefaultBestBallSetup('NBA')
    const profile = getBestBallSportProfile('NBA')
    expect(withBestBallCompetition(nba, 'h2h', { sport: 'NBA', teamCount: 4, defaults: nba })).toMatchObject({
      matchupFormat: 'h2h', playoffFormat: 'bracket', playoffTeams: Math.min(profile.defaultPlayoffTeams, 4), regularSeasonLength: profile.defaultRegularSeasonLength,
    })
  })

  it('adding playoffs to a season-total league leaves weeks for them', () => {
    const nba = getDefaultBestBallSetup('NBA')
    const withPlayoffs = withBestBallPlayoffTeams(nba, 6, { sport: 'NBA', defaults: nba })
    expect(withPlayoffs).toMatchObject({ playoffTeams: 6, playoffFormat: 'advancement' })
    expect(withPlayoffs.regularSeasonLength).toBe(getBestBallSportProfile('NBA').defaultRegularSeasonLength)
    expect(withPlayoffs.regularSeasonLength).toBeLessThan(BEST_BALL_FULL_SEASON_WEEKS.NBA)
  })

  it('choosing season total again does not reset a league already on it', () => {
    const nba = withBestBallPlayoffTeams(getDefaultBestBallSetup('NBA'), 4, { sport: 'NBA', defaults: getDefaultBestBallSetup('NBA') })
    expect(withBestBallCompetition(nba, 'season_total', { sport: 'NBA', teamCount: 12, defaults: nba })).toMatchObject({ playoffTeams: 4 })
  })
})
