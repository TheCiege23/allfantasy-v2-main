import type { LineupPlayer, MyTeamData } from '@/lib/core-app/myTeam'
import { optimizeLineup } from '@/lib/decision-os/lineup/bestLineup'

/**
 * SAMPLE data: a dynasty roster with every kind of advice My team can give at once — a straight swap, a FLEX
 * chain (one start that moves another starter), a starter out, a starter on bye nobody on the bench can cover,
 * and a questionable one. Players and figures are invented. The changes themselves come from the REAL
 * optimizer, so this page shows what the live page would.
 */
const HOUR = 3_600_000

export function planFixture(now: number, opts: { native?: boolean } = {}): MyTeamData {
  const kickoff = new Date(now + 49 * HOUR)
  const p = (id: string, name: string, position: string, points: number, over: Record<string, unknown> = {}) => ({
    sleeperId: id, name, position, team: 'KC', sport: 'NFL', imageUrl: null, logoUrl: null,
    gameContext: 'KC vs DEN · Sun 1:00p ET', kickoff, preseason: false, venue: null, injuryStatus: null, ruledOut: false,
    projectedPoints: points, afProjectedPoints: points, afEngineProjectedPoints: Math.round((points + 0.6) * 10) / 10,
    indoors: false, weather: null, market: { ownPct: 0.8, startPct: 0.5 }, onBye: false, ...over,
  } as unknown as LineupPlayer)
  const why = (...reasons: string[]) => ({ afFactors: { multiplier: 0.9, reasons } })
  const seat = (slotLabel: string, player: LineupPlayer) => ({ slotLabel, player, empty: false, unresolvedId: null })
  const starters = [
    seat('QB', p('s1', 'Marcus Vale', 'QB', 21.4, why('questionable -8%', 'hot over last 3 games +6%'))),
    seat('RB', p('s2', 'Dre Holloway', 'RB', 14.8)),
    seat('RB', p('s3', 'Isaiah Penn', 'RB', 7.2, why('tough matchup -10%'))),
    seat('WR', p('s4', 'Terrance Okafor', 'WR', 16.9)),
    seat('WR', p('s5', 'Jalen Brightwater', 'WR', 6.1, why('cold over last 3 games -20%'))),
    seat('TE', p('s6', 'Cole Anders', 'TE', 0, { ruledOut: true, injuryStatus: 'Out' })),
    seat('FLEX', p('s7', 'Devon Marsh', 'WR', 12.3, { injuryStatus: 'Questionable' })),
    seat('K', p('s8', 'Owen Pratt', 'K', 8.1)),
    seat('DEF', p('s9', 'Bears Defense', 'DEF', 0, { onBye: true, gameContext: null })),
  ]
  const bench = [
    p('b1', 'Andre Castellanos', 'RB', 13.6, why('workload up +9%')),
    p('b6', 'Rashad Quill', 'RB', 9.4),
    p('b2', 'Ty Emerson', 'TE', 10.4),
    p('b3', 'Malik Rowe', 'WR', 5.2),
    p('b4', 'Jordan Finch', 'QB', 15.9),
    p('b5', 'Caleb Strand', 'RB', 4.4, { injuryStatus: 'Doubtful' }),
  ]
  const total = Math.round(starters.reduce((n, s) => n + (s.player.afProjectedPoints ?? 0), 0) * 10) / 10
  const positions = [
    { position: 'QB', value: 9100, rank: 6, outOf: 14, playerCount: 2 },
    { position: 'RB', value: 11600, rank: 9, outOf: 14, playerCount: 4 },
    { position: 'WR', value: 18400, rank: 4, outOf: 14, playerCount: 6 },
    { position: 'TE', value: 2100, rank: 12, outOf: 14, playerCount: 2 },
  ]
  return {
    league: {
      id: 'L1', name: 'Sample Dynasty', platform: opts.native ? 'allfantasy' : 'sleeper', format: 'dynasty', sport: 'NFL',
      sourceLink: opts.native ? null : { href: 'https://sleeper.com/leagues/1/team', label: 'Fix Lineup in Sample Dynasty!', platform: 'sleeper' },
    },
    team: { available: true, data: { teamName: 'Sample Jets', ownerName: 'samplemanager', managerAvatarUrl: null, record: '2-7', recordKnown: true, rank: 12, pointsFor: 0, pointsAgainst: 0, teamCount: 14 } },
    starters: { available: true, data: starters },
    bench: { available: true, data: bench },
    ir: { available: true, data: [p('i1', 'Reggie Stokes', 'WR', 0, { injuryStatus: 'IR', ruledOut: true })] },
    taxi: { available: true, data: [{ ...p('x1', 'Nico Albright', 'WR', 3.1), tenure: null, eligibilityYearsLeft: 1 }] },
    lock: { available: true, data: { at: kickoff, anyEmptySlot: false, week: 15, season: 2026, daysAway: 2, asOf: now } },
    projections: { available: true, data: { total, projected: 9, unprojected: 0, season: '2026', week: 15, afTotal: total, afEngineTotal: total + 4, afProjected: 9, standardComparable: true } },
    projectionBasis: { notes: ['Tight ends score an extra half point per catch'], scoringKnown: true },
    nextMatchup: {
      available: true,
      data: {
        seasonYear: 2026, week: 15, bye: false, unpricedReason: null,
        you: { rosterId: 4, teamName: 'Sample Jets', managerName: 'samplemanager', avatarUrl: null, projected: total, projectedFrom: 9, starterCount: 9 },
        opponent: { rosterId: 7, teamName: 'Sample Rival', managerName: 'rival', avatarUrl: null, projected: 112.6, projectedFrom: 9, starterCount: 9 },
        forecast: { available: true, pWin: 0.31, projectedMargin: -21, confidence: 'LOW', detail: '' },
      },
    },
    upcomingByes: [{ week: 16, names: ['Terrance Okafor', 'Ty Emerson'] }],
    rosterGrade: {
      available: true,
      data: {
        rank: 9, outOf: 14, value: 41200, median: 43000, strongest: positions[2], weakest: positions[3], positions,
        pricedPlayers: 14, totalPlayers: 17, basis: { format: 'DYNASTY', qbFormat: 'ONE_QB', capturedAt: new Date(now).toISOString(), leagueScored: true },
      },
    },
    liveScore: { available: false, reason: 'no live scoring' },
    lineupReadAt: now,
    lineupOptimizer: optimizeLineup({ starters: starters as never, bench, sport: 'NFL', now: new Date(now) }),
    lineupVerification: { checkedAt: new Date(now).toISOString(), week: 15 },
    nativeLineup: opts.native
      ? { rosterId: 'R1', week: 15, starterIds: starters.map((s) => s.player.sleeperId), benchIds: Object.fromEntries(bench.map((b) => [b.sleeperId, b.sleeperId])) }
      : undefined,
    dynasty: {
      picks: {
        available: true, coverage: 'complete',
        bySeason: [
          { season: 2027, picks: [{ season: 2027, round: 1, label: '1st', fromTeamName: null }, { season: 2027, round: 2, label: '2nd', fromTeamName: 'Taco Tuesday' }] },
          { season: 2028, picks: [{ season: 2028, round: 1, label: '1st', fromTeamName: null }] },
        ],
      },
      ages: { available: true, medianStarterAge: 26.5, known: 9, total: 9, youngCore: 2, aging: [] },
    },
  } as unknown as MyTeamData
}
