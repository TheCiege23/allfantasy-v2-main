import { describe, expect, it } from 'vitest'

import { bracketRoundForWeek, playoffAlertAllowed, playoffStakeForWeek } from '@/lib/chimmy-alerts/playoffStake'
import { storedBracketGames, type SleeperBracketGame } from '@/lib/league-import/sleeper/bracketPlacements'

/**
 * Owner, 2026-12-19: lineup alerts only for a team playing for the title THIS week — not a first-round bye,
 * not a team already out, not a consolation / toilet-bowl team.
 *
 * Sleeper's 6-team, two-bye winners bracket, as the API lists it: round 1 is seeds 3v6 and 4v5, the byes
 * already sit in their round-2 seats, and the 5th- and 3rd-place games are in the same bracket. Teams
 * 7–12 are in the losers bracket (consolation), which is a different array and never reaches here.
 */
const R1: SleeperBracketGame[] = [
  { r: 1, m: 1, t1: 3, t2: 6 },
  { r: 1, m: 2, t1: 4, t2: 5 },
]
const R2: SleeperBracketGame[] = [
  { r: 2, m: 3, t1: 1, t2: null, t2_from: { w: 2 } },
  { r: 2, m: 4, t1: 2, t2: null, t2_from: { w: 1 } },
  { r: 2, m: 5, p: 5, t1_from: { l: 1 }, t2_from: { l: 2 } },
]
const R3: SleeperBracketGame[] = [
  { r: 3, m: 6, p: 1, t1_from: { w: 3 }, t2_from: { w: 4 } },
  { r: 3, m: 7, p: 3, t1_from: { l: 3 }, t2_from: { l: 4 } },
]
const BEFORE_ROUND_1 = [...R1, ...R2, ...R3]

/** Round 1 played: 3 beat 6, 5 beat 4, and Sleeper filled the round-2 seats. */
const AFTER_ROUND_1: SleeperBracketGame[] = [
  { r: 1, m: 1, t1: 3, t2: 6, w: 3, l: 6 },
  { r: 1, m: 2, t1: 4, t2: 5, w: 5, l: 4 },
  { r: 2, m: 3, t1: 1, t2: 5, t2_from: { w: 2 } },
  { r: 2, m: 4, t1: 2, t2: 3, t2_from: { w: 1 } },
  { r: 2, m: 5, p: 5, t1: 6, t2: 4, t1_from: { l: 1 }, t2_from: { l: 2 } },
  ...R3,
]

/** Semifinals played: 1 beat 5, 3 beat 2. */
const AFTER_ROUND_2: SleeperBracketGame[] = [
  ...AFTER_ROUND_1.filter((g) => g.r === 1),
  { r: 2, m: 3, t1: 1, t2: 5, w: 1, l: 5, t2_from: { w: 2 } },
  { r: 2, m: 4, t1: 2, t2: 3, w: 3, l: 2, t2_from: { w: 1 } },
  { r: 2, m: 5, p: 5, t1: 6, t2: 4, t1_from: { l: 1 }, t2_from: { l: 2 } },
  { r: 3, m: 6, p: 1, t1: 1, t2: 3, t1_from: { w: 3 }, t2_from: { w: 4 } },
  { r: 3, m: 7, p: 3, t1: 5, t2: 2, t1_from: { l: 3 }, t2_from: { l: 4 } },
]

const stake = (rosterId: number | null, week: number, games: readonly SleeperBracketGame[], over: Record<string, unknown> = {}) =>
  playoffStakeForWeek({ week, playoffStartWeek: 15, roundType: 0, games, rosterId, ...over })

describe('playoffStakeForWeek — a Sleeper bracket, week by week', () => {
  it('before the first playoff week every lineup counts', () => {
    expect(stake(9, 14, BEFORE_ROUND_1)).toBe('regular_season')
  })

  it('round 1: the teams in a round-1 game play; the byes and everyone else wait', () => {
    expect(stake(3, 15, BEFORE_ROUND_1)).toBe('playing')
    expect(stake(6, 15, BEFORE_ROUND_1)).toBe('playing')
    // The owner's case: a first-round bye is named in round 2 from the start, but round 2 is NEXT week.
    expect(stake(1, 15, BEFORE_ROUND_1)).toBe('bye')
    expect(stake(2, 15, BEFORE_ROUND_1)).toBe('bye')
    // Not in the winners bracket at all: missed the playoffs, playing consolation / the toilet bowl.
    expect(stake(9, 15, BEFORE_ROUND_1)).toBe('out')
  })

  it('round 2: the byes and the round-1 winners play; the round-1 losers are out, 5th-place game or not', () => {
    expect(stake(1, 16, AFTER_ROUND_1)).toBe('playing')
    expect(stake(3, 16, AFTER_ROUND_1)).toBe('playing')
    expect(stake(5, 16, AFTER_ROUND_1)).toBe('playing')
    expect(stake(6, 16, AFTER_ROUND_1)).toBe('out')
    expect(stake(4, 16, AFTER_ROUND_1)).toBe('out')
  })

  it('a bracket stored before round 1 finished still lets the semifinalists through (fails open)', () => {
    // Week 16 read against the week-15 bracket: the byes are seated, the round-1 teams feed empty seats.
    expect(stake(1, 16, BEFORE_ROUND_1)).toBe('playing')
    expect(stake(3, 16, BEFORE_ROUND_1)).toBe('playing')
    // A round-1 loser cannot be told apart yet — an extra alert, never a silenced one.
    expect(stake(6, 16, BEFORE_ROUND_1)).toBe('playing')
    expect(stake(9, 16, BEFORE_ROUND_1)).toBe('out')
  })

  it('the final: only the finalists; the 3rd-place game is not on the title path', () => {
    expect(stake(1, 17, AFTER_ROUND_2)).toBe('playing')
    expect(stake(3, 17, AFTER_ROUND_2)).toBe('playing')
    expect(stake(2, 17, AFTER_ROUND_2)).toBe('out')
    expect(stake(5, 17, AFTER_ROUND_2)).toBe('out')
  })

  it('after the final week nobody has a lineup to fix', () => {
    expect(stake(1, 18, AFTER_ROUND_2)).toBe('out')
  })

  it('reads the bracket as the importer stores it', () => {
    const stored = storedBracketGames({ winnersBracket: [
      { round: 1, matchup: 1, team1: 3, team2: 6 },
      { round: 2, matchup: 3, team1: 1, team2: null, team2From: { w: 1 } },
      { round: 3, matchup: 6, placement: 1, team1From: { w: 3 }, team2: 2 },
    ] })
    expect(stake(1, 15, stored)).toBe('bye')
    expect(stake(3, 15, stored)).toBe('playing')
  })
})

describe('playoffStakeForWeek — round lengths', () => {
  it('two weeks a round (type 2): a bye lasts two weeks', () => {
    expect(stake(1, 16, BEFORE_ROUND_1, { roundType: 2 })).toBe('bye')
    expect(stake(3, 16, BEFORE_ROUND_1, { roundType: 2 })).toBe('playing')
    expect(stake(1, 17, AFTER_ROUND_1, { roundType: 2 })).toBe('playing')
  })

  it('a two-week final (type 1): both weeks of the final count', () => {
    expect(stake(1, 17, AFTER_ROUND_2, { roundType: 1 })).toBe('playing')
    expect(stake(1, 18, AFTER_ROUND_2, { roundType: 1 })).toBe('playing')
    expect(stake(1, 19, AFTER_ROUND_2, { roundType: 1 })).toBe('out')
  })

  it('maps weeks to rounds the way the trade engine reads playoff_round_type', () => {
    expect(bracketRoundForWeek(15, 15, 0, 3)).toBe(1)
    expect(bracketRoundForWeek(17, 15, 0, 3)).toBe(3)
    expect(bracketRoundForWeek(16, 15, 2, 3)).toBe(1)
    expect(bracketRoundForWeek(18, 15, 1, 3)).toBe(3)
    expect(bracketRoundForWeek(15, 15, 7, 3)).toBeNull()
  })
})

describe('playoffStakeForWeek — what it cannot read, it does not silence', () => {
  it('unknown, and therefore still alerted, when the inputs are missing', () => {
    expect(stake(null, 15, BEFORE_ROUND_1)).toBe('unknown')
    expect(stake(1, 15, BEFORE_ROUND_1, { playoffStartWeek: 0 })).toBe('unknown')
    expect(stake(1, 15, BEFORE_ROUND_1, { playoffStartWeek: null })).toBe('unknown')
    expect(stake(1, 15, R1)).toBe('unknown') // no title game
    expect(stake(1, 15, BEFORE_ROUND_1, { roundType: 9 })).toBe('unknown')
    expect(stake(1, 15, [{ r: 1, m: 1, p: 1 }])).toBe('unknown') // a bracket with nobody in it
  })

  it('a stored bracket that lost its round-2 feeder links never silences a round-1 team (production, 2026-12-19)', () => {
    // League 8ae91ca1…, exactly as stored: round 2 seats the byes but says nothing about who fills the other seat.
    const stored = storedBracketGames({ winnersBracket: [
      { round: 1, matchup: 1, team1: 12, team2: 2, winner: null, loser: null, placement: null, team1From: null, team2From: null },
      { round: 1, matchup: 2, team1: 3, team2: 4, winner: null, loser: null, placement: null, team1From: null, team2From: null },
      { round: 2, matchup: 3, team1: 7, team2: null, winner: null, loser: null, placement: null, team1From: null, team2From: null },
      { round: 2, matchup: 4, team1: 5, team2: null, winner: null, loser: null, placement: null, team1From: null, team2From: null },
      { round: 2, matchup: 5, team1: null, team2: null, winner: null, loser: null, placement: 5, team1From: null, team2From: null },
      { round: 3, matchup: 6, team1: null, team2: null, winner: null, loser: null, placement: 1, team1From: { w: 3 }, team2From: { w: 4 } },
      { round: 3, matchup: 7, team1: null, team2: null, winner: null, loser: null, placement: 3, team1From: { l: 3 }, team2From: { l: 4 } },
    ] })
    expect(stake(12, 15, stored)).toBe('unknown')
    expect(stake(3, 15, stored)).toBe('unknown')
    // What it CAN read still holds: the seated bye team is on a bye this week.
    expect(stake(7, 15, stored)).toBe('bye')
    expect(stake(5, 15, stored)).toBe('bye')
  })

  it('only a positive bye or out reading keeps an alert quiet', () => {
    expect(playoffAlertAllowed('bye')).toBe(false)
    expect(playoffAlertAllowed('out')).toBe(false)
    expect(playoffAlertAllowed('playing')).toBe(true)
    expect(playoffAlertAllowed('regular_season')).toBe(true)
    expect(playoffAlertAllowed('unknown')).toBe(true)
    expect(playoffAlertAllowed(undefined)).toBe(true)
  })
})
