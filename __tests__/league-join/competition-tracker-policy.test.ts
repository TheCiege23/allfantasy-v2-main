import { describe, expect, it } from 'vitest'
import { competitionStatus, taskAllowedAfterCompetition } from '@/lib/league/competitionStatus'
import { trackerLeagueMembership } from '@/lib/league/competitionTrackerPolicy'

const league: Parameters<typeof competitionStatus>[0] = {
  season: 2026, settings: {}, zombieLeague: null, tournamentShellLeague: null,
  commissionerNetworkMembers: [{ networkId: 'rtg' }],
}

describe('connected competition lifecycle', () => {
  it('ignores last season’s manual closure and scopes alerts to the current season', () => {
    const settings = { competitionClosure: { season: 2025, closedAt: '2025-12-09T12:00:00Z' } }
    expect(competitionStatus({ ...league, settings })).toMatchObject({ state: 'active', suppressed: false })
    settings.competitionClosure.season = 2026
    expect(competitionStatus({ ...league, settings })).toMatchObject({ cause: 'commissioner', suppressed: true })
  })

  it('keeps a settled horde takeover finished even when correction review is open', () => {
    const zombieLeague = { season: 2026, hordeTakeoverWeek: 7, status: 'active', correctionHoldFromWeek: 7 }
    expect(competitionStatus({ ...league, zombieLeague })).toMatchObject({ cause: 'horde', week: 7, suppressed: true, correctionHeld: true, canClose: false })
  })

  it('requires the tournament to finish its own phase before closure', () => {
    const tournamentShellLeague = { status: 'active', round: { status: 'active', roundNumber: 1, weekEnd: 9 } }
    expect(competitionStatus({ ...league, tournamentShellLeague })).toMatchObject({ state: 'active', canClose: false })
  })

  it('reads an imported tournament phase closure independently of the outside league status', () => {
    const tournamentShellLeague = { status: 'active', round: { status: 'complete', roundNumber: 1, weekEnd: 9 } }
    expect(competitionStatus({ ...league, tournamentShellLeague })).toMatchObject({ cause: 'phase', week: 9, suppressed: true })
  })

  it('hides routine inactivity and waiver tasks while keeping stat correction review', () => {
    expect(taskAllowedAfterCompetition('inactive-managers:v1')).toBe(false)
    expect(taskAllowedAfterCompetition('daily-waiver-game-day-conflict:v1:2026-12-09')).toBe(false)
    expect(taskAllowedAfterCompetition('stat-correction:2026:9:v1')).toBe(true)
    expect(taskAllowedAfterCompetition('season-rollover:2026:v1')).toBe(true)
  })
})

describe('tracker membership', () => {
  it('uses explicit format membership before the commissioner network and skips empty slots', () => {
    expect(trackerLeagueMembership('one', [], [{ leagueId: null }, { leagueId: 'two' }], [{ leagueId: 'rtg' }])).toEqual(['one', 'two'])
    expect(trackerLeagueMembership('one', [{ leagueId: 'zombie' }], [], [{ leagueId: 'rtg' }])).toEqual(['one', 'zombie'])
  })
})
