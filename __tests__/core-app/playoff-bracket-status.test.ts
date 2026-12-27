import { describe, expect, it } from 'vitest'
import { bracketTeamStatus, sleeperBracketStatus } from '@/lib/core-app/playoffBracketStatus'
import { storedBracketGames } from '@/lib/league-import/sleeper/bracketPlacements'

describe('current title bracket status', () => {
  const semifinal = { m: 1, t1: 1, t2: 2 }
  const final = { m: 3, p: 1, t1_from: { w: 1 }, t2: 3 }
  const thirdPlace = { m: 4, p: 3, t1_from: { l: 1 }, t1: 2, t2: 4, w: 2 }

  it('distinguishes a bye, an active round, and a title finalist', () => {
    const current = [semifinal, final, thirdPlace]
    expect(sleeperBracketStatus(1, current)).toBe('competing')
    expect(sleeperBracketStatus(3, current)).toBe('clinched')
    expect(sleeperBracketStatus(1, [{ ...semifinal, w: 1 }, { ...final, t1: 1 }])).toBe('contention')
  })

  it('ignores placement wins and recognizes completed title games', () => {
    const settled = [{ ...semifinal, w: 1 }, { ...final, t1: 1, w: 1 }, thirdPlace]
    expect(sleeperBracketStatus(1, settled)).toBe('champion')
    expect(sleeperBracketStatus(2, settled)).toBe('eliminated')
    expect(sleeperBracketStatus(3, settled)).toBe('eliminated')
    expect(sleeperBracketStatus(4, settled)).toBeNull()
  })

  it('reads imported matchup links and requires an identified title game', () => {
    const stored = storedBracketGames({ winnersBracket: [
      { matchup: 1, team1: 1, team2: 2, winner: 1 },
      { matchup: 3, placement: 1, team1From: { w: 1 }, team2: 3 },
    ] })
    expect(sleeperBracketStatus(2, stored)).toBe('eliminated')
    expect(sleeperBracketStatus(1, [semifinal])).toBeNull()
  })

  it('🛑 a round-1 winner is still in it when the league re-seeds and Sleeper stores no link to round 2', () => {
    // League a9829c4a, production 2026-12-26: a 12-2 team won round 1 and read as eliminated during its semifinal.
    const games = storedBracketGames({ winnersBracket: [
      { round: 1, matchup: 1, team1: 4, team2: 5, winner: 4, loser: 5 },
      { round: 1, matchup: 2, team1: 3, team2: 6, winner: 3, loser: 6 },
      { round: 2, matchup: 3, team1: 1, team2: null },
      { round: 2, matchup: 4, team1: 2, team2: null },
      { round: 2, matchup: 5, team1: null, team2: null, placement: 5 },
      { round: 3, matchup: 6, placement: 1, team1From: { w: 3 }, team2From: { w: 4 } },
      { round: 3, matchup: 7, placement: 3, team1From: { l: 3 }, team2From: { l: 4 } },
    ] })
    expect([1, 2, 3, 4].map((team) => sleeperBracketStatus(team, games))).toEqual(['clinched', 'clinched', 'competing', 'competing'])
    expect([5, 6].map((team) => sleeperBracketStatus(team, games))).toEqual(['eliminated', 'eliminated'])
    expect(sleeperBracketStatus(9, games)).toBeNull()
  })

  it('uses a hosted seed as proof of qualification before an opponent is assigned', () => {
    expect(bracketTeamStatus('team-1', true, [])).toBe('clinched')
    expect(bracketTeamStatus('team-1', false, [])).toBeNull()
    const final = { teams: ['team-1', 'team-2'], winner: null, title: true }
    expect(bracketTeamStatus('team-1', true, [final])).toBe('contention')
  })
})
