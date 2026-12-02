import { describe, expect, it } from 'vitest'

import { buildInjuredStarterSignals, withNflWeekLocks, withoutBestBallAppearances, withoutUnverifiedSleeperAppearances } from '@/lib/chimmy-alerts/hydrateInjuredStarters'
import { detectInjuredStarterAlerts } from '@/lib/chimmy-alerts/ChimmyAlertDetectors'

function item(over: Partial<Record<string, unknown>> = {}) {
  return {
    displayName: 'Player One',
    position: 'RB',
    injury: { status: 'out', freshness: { stale: false } },
    projection: { projectedPoints: 12 },
    leagueAppearances: [
      { canonicalLeagueId: 'lg-1', leagueName: 'IDP Dynasty', provider: 'sleeper', playerId: 'p1', rosterStatus: 'starter' },
    ],
    ...over,
  }
}

describe('buildInjuredStarterSignals', () => {
  it('emits one signal per league where the injured player STARTS', () => {
    const r = buildInjuredStarterSignals({
      items: [
        item({
          leagueAppearances: [
            { canonicalLeagueId: 'lg-1', leagueName: 'A', provider: 'sleeper', rosterStatus: 'starter' },
            { canonicalLeagueId: 'lg-2', leagueName: 'B', provider: 'espn', rosterStatus: 'starter' },
            { canonicalLeagueId: 'lg-3', leagueName: 'C', provider: 'sleeper', rosterStatus: 'bench' },
          ],
        }),
      ],
    } as never)
    // Two starting spots, not three — the bench appearance is not an emergency.
    expect(r.injuredStarters).toHaveLength(2)
    expect(r.injuredStarters.map((s) => s.leagueId).sort()).toEqual(['lg-1', 'lg-2'])
  })

  it('labels the platform the manager must actually go to', () => {
    const r = buildInjuredStarterSignals({ items: [item()] } as never)
    expect(r.injuredStarters[0]!.platform).toBe('Sleeper')
  })

  it('leaves platform null for native leagues, so the message does not misdirect', () => {
    const r = buildInjuredStarterSignals({
      items: [item({ leagueAppearances: [{ canonicalLeagueId: 'lg-1', leagueName: 'A', provider: 'manual', rosterStatus: 'starter' }] })],
    } as never)
    expect(r.injuredStarters[0]!.platform).toBeNull()
  })

  it('ignores healthy and questionable players', () => {
    const r = buildInjuredStarterSignals({
      items: [
        item({ injury: { status: 'healthy' } }),
        item({ injury: { status: 'questionable' } }),
        item({ injury: null }),
      ],
    } as never)
    expect(r.injuredStarters).toHaveLength(0)
  })

  it('picks the highest-projected BENCH player in the same league as replacement', () => {
    const r = buildInjuredStarterSignals({
      items: [
        item(),
        {
          displayName: 'Bench Low',
          position: 'RB',
          injury: null,
          projection: { projectedPoints: 5 },
          leagueAppearances: [{ canonicalLeagueId: 'lg-1', leagueName: 'IDP Dynasty', provider: 'sleeper', rosterStatus: 'bench' }],
        },
        {
          displayName: 'Bench High',
          position: 'RB',
          injury: null,
          projection: { projectedPoints: 14 },
          leagueAppearances: [{ canonicalLeagueId: 'lg-1', leagueName: 'IDP Dynasty', provider: 'sleeper', rosterStatus: 'bench' }],
        },
      ],
    } as never)
    expect(r.injuredStarters[0]!.replacement?.playerName).toBe('Bench High')
    expect(r.injuredStarters[0]!.replacement?.projectedPoints).toBe(14)
  })

  it('never suggests a bench player from a DIFFERENT league', () => {
    const r = buildInjuredStarterSignals({
      items: [
        item(),
        {
          displayName: 'Other League Bench',
          position: 'RB',
          injury: null,
          projection: { projectedPoints: 99 },
          leagueAppearances: [{ canonicalLeagueId: 'lg-OTHER', leagueName: 'Z', provider: 'sleeper', rosterStatus: 'bench' }],
        },
      ],
    } as never)
    expect(r.injuredStarters[0]!.replacement).toBeNull()
  })

  it('never suggests an injured bench player as the replacement', () => {
    const r = buildInjuredStarterSignals({
      items: [
        item(),
        {
          displayName: 'Hurt Bench',
          position: 'RB',
          injury: { status: 'out' },
          projection: { projectedPoints: 99 },
          leagueAppearances: [{ canonicalLeagueId: 'lg-1', leagueName: 'IDP Dynasty', provider: 'sleeper', rosterStatus: 'bench' }],
        },
      ],
    } as never)
    expect(r.injuredStarters[0]!.replacement).toBeNull()
  })

  it('does not suggest a higher projected quarterback to replace an injured tight end', () => {
    const appearance = { canonicalLeagueId: 'lg-1', leagueName: 'IDP Dynasty', provider: 'sleeper', rosterStatus: 'bench' }
    const r = buildInjuredStarterSignals({ items: [
      item({ position: 'TE' }),
      { displayName: 'Quarterback', position: 'QB', injury: null, projection: { projectedPoints: 25 }, leagueAppearances: [appearance] },
      { displayName: 'Tight end', position: 'TE', injury: null, projection: { projectedPoints: 8 }, leagueAppearances: [appearance] },
    ] } as never)
    expect(r.injuredStarters[0]!.replacement?.playerName).toBe('Tight end')
  })

  it('keeps an unprojected bench player as a candidate rather than dropping him', () => {
    // "We have no number for him" is not "he is a bad option" — he sorts last, not out.
    const r = buildInjuredStarterSignals({
      items: [
        item(),
        {
          displayName: 'No Projection',
          position: 'RB',
          injury: null,
          projection: null,
          leagueAppearances: [{ canonicalLeagueId: 'lg-1', leagueName: 'IDP Dynasty', provider: 'sleeper', rosterStatus: 'bench' }],
        },
      ],
    } as never)
    expect(r.injuredStarters[0]!.replacement?.playerName).toBe('No Projection')
    expect(r.injuredStarters[0]!.replacement?.projectedPoints).toBeNull()
  })

  it('marks every signal stale when the injury FEED is stale', () => {
    const r = buildInjuredStarterSignals({ items: [item()], injuryPort: { feedStale: true } } as never)
    expect(r.injuredStarters[0]!.stale).toBe(true)
    expect(r.feedStale).toBe(true)
  })

  it('marks an individually stale row stale even on a fresh feed', () => {
    const r = buildInjuredStarterSignals({
      items: [item({ injury: { status: 'out', freshness: { stale: true } } })],
      injuryPort: { feedStale: false },
    } as never)
    expect(r.injuredStarters[0]!.stale).toBe(true)
  })
})

describe('live Sleeper lineup verification', () => {
  it('changes a cached starter to bench from the current scoring-week lineup', () => {
    const portfolio = { items: [item()], connectedLeagueCount: 1 } as never
    const verified = withoutUnverifiedSleeperAppearances(portfolio, new Map([
      ['lg-1', { starters: new Set(['someone-else']), players: new Set(['p1', 'someone-else']) }],
    ]))
    expect(buildInjuredStarterSignals(verified).injuredStarters).toEqual([])
  })

  it('fails closed when the current provider lineup cannot be verified', () => {
    const portfolio = { items: [item()], connectedLeagueCount: 1 } as never
    const verified = withoutUnverifiedSleeperAppearances(portfolio, new Map())
    expect(buildInjuredStarterSignals(verified).injuredStarters).toEqual([])
  })
})

describe('alert tap and best ball (2026-09-27)', () => {
  it("carries his Sleeper id and sport so the tap can open HIS card — never an ESPN id", () => {
    const r = buildInjuredStarterSignals({
      items: [
        item({
          sport: 'NFL',
          leagueAppearances: [
            { canonicalLeagueId: 'lg-e', leagueName: 'E', provider: 'espn', playerId: '4046', rosterStatus: 'starter' },
            { canonicalLeagueId: 'lg-s', leagueName: 'S', provider: 'sleeper', playerId: '6794', rosterStatus: 'starter' },
          ],
        }),
      ],
    } as never)
    expect(r.injuredStarters.map((s) => [s.leagueId, s.sleeperId, s.sport])).toEqual([
      ['lg-e', '6794', 'NFL'],
      ['lg-s', '6794', 'NFL'],
    ])
    const espnOnly = buildInjuredStarterSignals({
      items: [item({ leagueAppearances: [{ canonicalLeagueId: 'lg-e', leagueName: 'E', provider: 'espn', playerId: '4046', rosterStatus: 'starter' }] })],
    } as never)
    expect(espnOnly.injuredStarters[0]!.sleeperId).toBeNull()
  })

  it('drops every appearance in a best-ball league — nobody sets that lineup', () => {
    const portfolio = {
      items: [
        item({
          leagueAppearances: [
            { canonicalLeagueId: 'bb', leagueName: 'Best Ball', provider: 'sleeper', playerId: 'p1', rosterStatus: 'starter' },
            { canonicalLeagueId: 'lg-1', leagueName: 'KBFL', provider: 'sleeper', playerId: 'p1', rosterStatus: 'starter' },
          ],
        }),
      ],
    } as never
    const out = buildInjuredStarterSignals(withoutBestBallAppearances(portfolio, new Set(['bb'])))
    expect(out.injuredStarters.map((s) => s.leagueId)).toEqual(['lg-1'])
    // An empty set is the identity.
    expect(withoutBestBallAppearances(portfolio, new Set())).toBe(portfolio)
  })
})

describe('an NFL starter locks at his game this week (owner report 2026-11-29)', () => {
  // Week 12, 2026: GB played Thanksgiving; the alert went out Sunday morning.
  const kickoffs = { GB: '2026-11-26T18:30:00.000Z', BUF: '2026-11-29T18:00:00.000Z' }
  const SUNDAY_MORNING = new Date('2026-11-29T16:47:00Z')
  const watson = {
    playerName: 'Christian Watson', position: 'WR', sport: 'NFL', team: 'GB', designation: 'Out',
    leagueId: 'lg-1', leagueName: 'You Play to Win the Game', platform: 'Sleeper', lockAt: null,
  }

  it('the portfolio carries his team onto the signal', () => {
    const r = buildInjuredStarterSignals({ items: [item({ sport: 'NFL', professionalTeam: 'GB' })] } as never)
    expect(r.injuredStarters[0]!.team).toBe('GB')
  })

  it('says nothing about a player whose game was Thursday', () => {
    const signals = withNflWeekLocks([watson], kickoffs)
    expect(signals[0]!.lockAt).toBe(kickoffs.GB)
    expect(detectInjuredStarterAlerts({ now: SUNDAY_MORNING, signalBundle: { injuredStarters: signals } } as never)).toEqual([])
    // Before the control above means anything: with no lock, the same signal DID alert.
    expect(detectInjuredStarterAlerts({ now: SUNDAY_MORNING, signalBundle: { injuredStarters: [watson] } } as never)).toHaveLength(1)
  })

  it('still alerts for a Sunday game that has not kicked off, with the real minutes to lock', () => {
    const [s] = withNflWeekLocks([{ ...watson, playerName: 'Bills Guy', team: 'BUF' }], kickoffs)
    const [a] = detectInjuredStarterAlerts({ now: SUNDAY_MORNING, signalBundle: { injuredStarters: [s!] } } as never)
    expect(a!.metadata).toMatchObject({ minutesToLock: 73 })
  })

  it('fails open: no schedule, no team, a club missing from the week, or another sport changes nothing', () => {
    expect(withNflWeekLocks([watson], {})).toEqual([watson])
    expect(withNflWeekLocks([{ ...watson, team: null }], kickoffs)).toEqual([{ ...watson, team: null }])
    expect(withNflWeekLocks([{ ...watson, team: 'NYJ' }], kickoffs)).toEqual([{ ...watson, team: 'NYJ' }])
    const nba = { ...watson, sport: 'NBA', team: 'GB' }
    expect(withNflWeekLocks([nba], kickoffs)).toEqual([nba])
  })
})
