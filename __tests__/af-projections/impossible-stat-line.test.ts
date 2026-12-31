/** Which season stat lines no player could have (lib/af-projections/impossibleStatLine.ts). */
import { describe, expect, it } from 'vitest'

import { impossibleStatLine } from '@/lib/af-projections/impossibleStatLine'

const stats = (position: string, regular_season: Record<string, unknown>) => ({ position, riPlayerName: 'x', regular_season })

describe('a line is impossible when its average is more than one game can hold', () => {
  it.each([
    // Production, 2026-12-30: one exhibition game counted 11 or 15 times over.
    ['a skater on the ice 216 minutes a game', 'NHL', stats('D', { games_played: 1, time_on_ice: 12_978 }), /time_on_ice/],
    ['11 goals in the one game he played', 'NHL', stats('RW', { games_played: 1, time_on_ice: 900, goals: 11 }), /goals 11\.0/],
    ['33 hits a game', 'NHL', stats('D', { games_played: 1, hits: 33 }), /hits/],
    ['a goalie in net 110 minutes a game', 'NHL', stats('G', { games_played: 1, time_on_ice: 6_642 }), /time_on_ice/],
    ['99 saves a game', 'NHL', stats('G', { games_played: 1, saves: 99 }), /saves/],
    ['an NBA player on the floor 90 minutes a game', 'NBA', stats('PG', { games_played: 2, minutes: 10_800 }), /minutes/],
    ['a college player on the floor 80 minutes a game', 'NCAAB', stats('G', { games_played: 2, minutes: 160 }), /minutes/],
    ['six home runs a game', 'MLB', stats('RF', { games_played: 1, batting: { HR: 6 } }), /batting\.HR/],
    ['30 innings an outing', 'MLB', stats('P', { games_played: 1, pitching: { IP: '30.0' } }), /pitching\.IP/],
  ])('%s', (_name, sport, line, why) => {
    expect(impossibleStatLine(sport as string, line)).toMatch(why as RegExp)
  })
})

describe('an honest line passes', () => {
  it.each([
    ['the most ice time any skater averages', 'NHL', stats('D', { games_played: 82, time_on_ice: 28.4 * 60 * 82, blocks: 200 })],
    // A goalie plays the whole game: a skater's limit would reject every starter in the league.
    ['a goalie with overtime in every game', 'NHL', stats('G', { games_played: 24, time_on_ice: 3_929 * 24, saves: 33 * 24 })],
    ['the busiest NBA player', 'NBA', stats('PG', { games_played: 70, minutes: 2_281 * 70, points: 36 * 70 })],
    ['a college player who never sits', 'NCAAB', stats('G', { games_played: 6, minutes: 39.8 * 6 })],
    ['a rookie with a home run in his only game', 'MLB', stats('C', { games_played: 1, batting: { HR: 1, RBI: 3, H: 2, AB: 4 } })],
    ['a starter', 'MLB', stats('P', { games_played: 32, pitching: { IP: '187.2', K: 216 } })],
  ])('%s', (_name, sport, line) => {
    expect(impossibleStatLine(sport as string, line)).toBeNull()
  })

  it('judges the average, not the season total', () => {
    expect(impossibleStatLine('NHL', stats('C', { games_played: 82, goals: 60, time_on_ice: 22 * 60 * 82 }))).toBeNull()
  })
})

describe('what it does not judge', () => {
  it('football, whatever the numbers', () => {
    expect(impossibleStatLine('NFL', stats('RB', { games_played: 1, rushing_yards: 9_999, minutes: 9_999 }))).toBeNull()
  })
  it('a line with no games, which the writer refuses for its own reason', () => {
    expect(impossibleStatLine('NHL', stats('C', { games_played: 0, time_on_ice: 9_999 }))).toBeNull()
    expect(impossibleStatLine('NHL', null)).toBeNull()
  })
})
