import { describe, expect, it } from 'vitest'
import { buildCommissionerHealthSnapshot } from '@/lib/commissioner-hub/commissionerHubHealth'

const NOW = new Date('2026-09-15T12:00:00.000Z')

function roster(overrides: Record<string, unknown> = {}) {
  return {
    id: 'roster-1',
    platformUserId: 'owner-1',
    updatedAt: NOW,
    playerData: {
      players: ['p1', 'p2', 'p3'],
      starters: ['p1', 'p2'],
      lineup_sections: {
        starters: [
          { id: 'p1', position: 'QB', weekProjection: 18, projectionConfidenceLevel: 'high' },
          { id: 'p2', position: 'RB', weekProjection: 12, projectionConfidenceLevel: 'medium' },
        ],
        bench: [{ id: 'p3', position: 'WR' }],
      },
    },
    ...overrides,
  }
}

describe('commissioner hub health builder', () => {
  it('combines real manager actions with lineup and injury evidence from roster snapshots', () => {
    const snapshot = buildCommissionerHealthSnapshot({
      now: NOW,
      managerActions: new Map([['roster-1', NOW], ['roster-2', NOW], ['roster-3', new Date('2026-08-01T00:00:00.000Z')]]),
      league: {
        id: 'league-1',
        name: 'Redraft Main',
        status: 'in_season',
        sport: 'NFL',
        leagueType: 'redraft',
        season: 2026,
        leagueSize: 4,
        starters: { QB: 1, RB: 1, WR: 1 },
        rosters: [
          roster(),
          roster({
            id: 'roster-2',
            platformUserId: 'owner-2',
            playerData: {
              players: ['p4', 'p5'],
              lineup_sections: {
                starters: [{ id: 'p4', position: 'QB', injuryStatus: 'Questionable', weekProjection: 9, projectionConfidenceLevel: 'low' }],
                bench: [{ id: 'p5', position: 'RB' }],
              },
            },
          }),
          roster({
            id: 'roster-3',
            platformUserId: 'owner-3',
          }),
          roster({
            id: 'roster-4',
            platformUserId: '',
            playerData: { players: [], lineup_sections: { starters: [], bench: [] } },
          }),
        ],
      },
      counts: {
        tradeActivity: 2,
        waiverActivity: 5,
        pendingWaiverClaims: 3,
        pendingTrades: 1,
        chatMessagesLast7Days: 8,
        commissionerActions: 4,
      },
    })

    expect(snapshot.metrics.inactiveTeams).toBe(2)
    expect(snapshot.metrics.missedLineups).toBe(4)
    expect(snapshot.metrics.injuredStarters).toBe(1)
    expect(snapshot.metrics.tradeActivity).toBe(2)
    expect(snapshot.metrics.waiverActivity).toBe(5)
    expect(snapshot.metrics.pendingWaiverClaims).toBe(3)
    expect(snapshot.metrics.pendingTrades).toBe(1)
    expect(snapshot.metrics.lineupSubmissionRate).toBe(0)
    expect(snapshot.metrics.projectionCoveragePct).toBeGreaterThan(0)
    expect(snapshot.metrics.lowConfidenceProjectionStarters).toBe(1)
    expect(snapshot.overallStatus).toMatch(/watch|at_risk|critical/)
  })

  it('builds the commissioner action set and gates pending-only controls', () => {
    const snapshot = buildCommissionerHealthSnapshot({
      now: NOW,
      league: {
        id: 'league-2',
        name: 'Healthy League',
        sport: 'NFL',
        leagueType: 'redraft',
        leagueSize: 2,
        starters: { QB: 1 },
        rosters: [roster(), roster({ id: 'roster-2', platformUserId: 'owner-2' })],
        lockAllMoves: false,
      },
      counts: {
        pendingWaiverClaims: 0,
        pendingTrades: 0,
      },
    })

    const labels = snapshot.actions.map((action) => action.label)
    expect(labels).toEqual(
      expect.arrayContaining([
        'Force Lineup',
        'Force Add/Drop',
        'Adjust Scores',
        'Reverse Trade',
        'Process Waivers',
        'Lock all roster moves',
      ]),
    )
    expect(snapshot.actions.find((action) => action.key === 'process_waivers')?.enabled).toBe(false)
    expect(snapshot.actions.find((action) => action.key === 'reverse_trade')?.enabled).toBe(false)
    expect(snapshot.actions.find((action) => action.key === 'lock_rosters')?.requiresConfirmation).toBe(true)
  })

  it('grounds assistant questions in available commissioner metrics', () => {
    const snapshot = buildCommissionerHealthSnapshot({
      now: NOW,
      league: {
        id: 'league-3',
        name: 'Tuesday League',
        sport: 'NCAAF',
        leagueType: 'redraft',
        leagueSize: 12,
        rosters: [],
      },
      counts: {
        pendingWaiverClaims: 7,
      },
    })

    expect(snapshot.assistantQuestions.map((q) => q.label)).toEqual(
      expect.arrayContaining([
        "Who hasn't set lineups?",
        'Who has the most injuries?',
        "Which owners haven't logged in?",
        'Suggest waiver run now.',
        'Generate league update.',
      ]),
    )
    expect(snapshot.assistantQuestions.find((q) => q.key === 'waiver_run')?.answer).toContain('7 pending claims')
    // A league with ZERO rosters is the least-known state there is. This asserted
    // 'medium' before -- rating the emptiest possible input above the floor.
    expect(snapshot.dataConfidence).toBe('low')
  })

  it('marks dashboard-only snapshots as low confidence fallback data', () => {
    const snapshot = buildCommissionerHealthSnapshot({
      now: NOW,
      source: 'dashboard-fallback',
      league: {
        id: 'league-4',
        name: 'Fallback League',
        sport: 'NFL',
        leagueType: 'redraft',
        leagueSize: 10,
        rosters: [],
      },
    })

    expect(snapshot.source).toBe('dashboard-fallback')
    expect(snapshot.dataConfidence).toBe('low')
    expect(snapshot.metrics.inactiveTeams).toBe(0)
  })

  it('builds healthy metrics from imported Sleeper canonical roster rows', () => {
    const snapshot = buildCommissionerHealthSnapshot({
      now: NOW,
      importedActivity: { active: 1, inactive: 0 },
      league: {
        id: 'league-imported',
        platform: 'sleeper',
        status: 'in_season',
        // Required for 'high'. Without it the league has never been read, and the
        // metrics below would all be zero-by-absence rather than measured.
        lastSyncedAt: NOW,
        name: 'Imported Sleeper League',
        sport: 'NFL',
        leagueType: 'redraft',
        leagueSize: 1,
        starters: { QB: 1, RB: 1 },
        rosters: [
          {
            id: 'roster-imported',
            platformUserId: 'sleep-123',
            playerData: {
              players: ['p1', 'p2', 'p3', 'p4'],
              starters: ['p1', 'p2'],
              reserve: ['p3'],
              taxi: ['p4'],
              import: {
                provider: 'sleeper',
                sourceLeagueId: '12345',
                sourceManagerId: 'sleep-123',
              },
            },
          },
        ],
      },
    })

    expect(snapshot.source).toBe('database')
    expect(snapshot.dataConfidence).toBe('high')
    expect(snapshot.teamCount).toBe(1)
    expect(snapshot.metrics.activeManagers).toBe(1)
    expect(snapshot.metrics.missedLineups).toBe(0)
  })
})

/**
 * The confidence ladder is a claim about whether anyone has READ this league.
 *
 * Regression cover for the production case recorded in `lib/core-app/todayStrip.ts`:
 * 873 rosters across 69 leagues with `lastSyncedAt` null on all 98, which the engine
 * reported as "high confidence, 57, DRIFTING". Row count is not readership.
 */
describe('commissioner health: confidence reflects readership, not row count', () => {
  const leagueWith = (over: Record<string, unknown>) => ({
    id: 'lg-ladder',
    name: 'Ladder League',
    sport: 'NFL',
    leagueType: 'redraft',
    leagueSize: 12,
    starters: { QB: 1 },
    rosters: [
      {
        id: 'r1',
        platformUserId: 'u1',
        updatedAt: NOW,
        playerData: { players: ['p1'], starters: ['p1'] },
      },
    ],
    ...over,
  })

  it('NEVER synced is low, even with roster rows present', () => {
    const snap = buildCommissionerHealthSnapshot({
      now: NOW,
      league: leagueWith({ lastSyncedAt: null }) as never,
    })
    expect(snap.dataConfidence).toBe('low')
  })

  it('synced but stale is medium, not high', () => {
    const stale = new Date(NOW.getTime() - 8 * 86_400_000) // 8d > the 7d threshold
    const snap = buildCommissionerHealthSnapshot({
      now: NOW,
      league: leagueWith({ lastSyncedAt: stale }) as never,
    })
    expect(snap.dataConfidence).toBe('medium')
  })

  it('recently synced with rosters is high', () => {
    const snap = buildCommissionerHealthSnapshot({
      now: NOW,
      league: leagueWith({ lastSyncedAt: new Date(NOW.getTime() - 3_600_000) }) as never,
    })
    expect(snap.dataConfidence).toBe('high')
  })

  it('a fresh sync does NOT rescue a league with no rosters', () => {
    const snap = buildCommissionerHealthSnapshot({
      now: NOW,
      league: leagueWith({ lastSyncedAt: NOW, rosters: [] }) as never,
    })
    expect(snap.dataConfidence).toBe('low')
  })

  it('accepts an ISO string as well as a Date', () => {
    const snap = buildCommissionerHealthSnapshot({
      now: NOW,
      league: leagueWith({ lastSyncedAt: NOW.toISOString() }) as never,
    })
    expect(snap.dataConfidence).toBe('high')
  })

  it('an unparseable timestamp is treated as never synced, never as fresh', () => {
    const snap = buildCommissionerHealthSnapshot({
      now: NOW,
      league: leagueWith({ lastSyncedAt: 'not-a-date' }) as never,
    })
    expect(snap.dataConfidence).toBe('low')
  })
})

/*
 * 2026-12-03 best ball audit: a native Classic Best Ball league is `leagueType 'best_ball'` + `bestBallMode`, with no
 * `settings.best_ball`, so the hub read every team as a missed lineup (measured 69 vs 78), and its trades and
 * waivers — off by the format's rule — counted as a dead market.
 */
describe('a native Classic Best Ball league is judged as best ball', () => {
  const bestBallLeague = (over: Record<string, unknown> = {}) => ({
    id: 'bb-1',
    name: 'Best Ball Main',
    status: 'in_season',
    platform: 'allfantasy',
    sport: 'NFL',
    leagueType: 'best_ball',
    bestBallMode: true,
    bbTradesEnabled: false,
    bbWaiversEnabled: false,
    bbFaEnabled: false,
    season: 2026,
    leagueSize: 4,
    starters: { QB: 1, RB: 1, WR: 1 },
    settings: { current_week: 6 },
    rosters: [1, 2, 3, 4].map((n) =>
      roster({ id: `r${n}`, platformUserId: `o${n}`, playerData: { players: ['a', 'b'], lineup_sections: { starters: [], bench: [{ id: 'a' }, { id: 'b' }] } } })),
    ...over,
  })

  it('counts no missed lineups — the lineup sets itself', () => {
    const snap = buildCommissionerHealthSnapshot({ now: NOW, league: bestBallLeague() as never })
    expect(snap.metrics.missedLineups).toBe(0)
    expect(snap.metrics.lineupSubmissionRate).toBeNull()
  })

  it('scores higher than the same rosters read as a lineup league (positive control)', () => {
    const bb = buildCommissionerHealthSnapshot({ now: NOW, league: bestBallLeague() as never })
    const lineup = buildCommissionerHealthSnapshot({ now: NOW, league: bestBallLeague({ leagueType: 'redraft', bestBallMode: false }) as never })
    expect(lineup.metrics.missedLineups).toBe(4)
    expect(bb.healthScore).toBeGreaterThan(lineup.healthScore)
  })

  it('excludes disabled transactions and includes waivers when the commissioner turns them on', () => {
    const off = buildCommissionerHealthSnapshot({ now: NOW, league: bestBallLeague() as never, counts: { tradeActivity: 0, waiverActivity: 0, chatMessagesLast7Days: 8 } })
    const on = buildCommissionerHealthSnapshot({ now: NOW, league: bestBallLeague({ bbWaiversEnabled: true }) as never, counts: { tradeActivity: 0, waiverActivity: 0, chatMessagesLast7Days: 8 } })
    expect(off.metrics.leagueEngagement).toBeGreaterThan(on.metrics.leagueEngagement)
  })
})

/*
 * Dynasty best ball (lib/dynasty/dynastyBestBall.ts) carries `settings.best_ball` like an import, but trades and
 * claims like any dynasty league. Its lineups set themselves (no missed lineups), and an empty market still counts.
 */
describe('a dynasty best ball league is judged as a dynasty league that sets its own lineups', () => {
  const dynastyLeague = (settings: Record<string, unknown>) => ({
    id: 'dbb-1',
    name: 'Forever Best Ball',
    status: 'in_season',
    platform: 'allfantasy',
    sport: 'NFL',
    leagueType: 'dynasty',
    isDynasty: true,
    season: 2026,
    leagueSize: 4,
    starters: { QB: 1, RB: 1, WR: 1 },
    settings: { current_week: 6, ...settings },
    rosters: [1, 2, 3, 4].map((n) =>
      roster({ id: `r${n}`, platformUserId: `o${n}`, playerData: { players: ['a', 'b'], lineup_sections: { starters: [], bench: [{ id: 'a' }, { id: 'b' }] } } })),
  })

  it('counts no missed lineups', () => {
    const snap = buildCommissionerHealthSnapshot({ now: NOW, league: dynastyLeague({ best_ball: true, dynasty_best_ball: true }) as never })
    expect(snap.metrics.missedLineups).toBe(0)
  })

  it('still counts a quiet trade and waiver market, where Classic Best Ball (trades and waivers off) does not', () => {
    // Same rosters and no missed lineups on either side, so the only difference is whether the market counts.
    const counts = { tradeActivity: 0, waiverActivity: 0, chatMessagesLast7Days: 8 }
    const dynastyBb = buildCommissionerHealthSnapshot({ now: NOW, league: dynastyLeague({ best_ball: true, dynasty_best_ball: true }) as never, counts })
    const classic = buildCommissionerHealthSnapshot({
      now: NOW, counts,
      league: { ...dynastyLeague({}), leagueType: 'best_ball', isDynasty: false, bestBallMode: true, bbTradesEnabled: false, bbWaiversEnabled: false, bbFaEnabled: false } as never,
    })
    expect(dynastyBb.metrics.missedLineups).toBe(classic.metrics.missedLineups)
    expect(dynastyBb.metrics.leagueEngagement).toBeLessThan(classic.metrics.leagueEngagement)
  })
})
