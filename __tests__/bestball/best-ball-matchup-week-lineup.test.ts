/**
 * Best ball audit item C (2026-12-04): a best ball team's Matchup tab lists the lineup scoring counts, not the
 * saved lineup slots. Mid-week that is the counted players (their points add up to the score beside them);
 * before the week is scored it is the best lineup by projection. The scoreboard and week cards project the
 * same lineup. A lineup league is unchanged.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({ seasons: [] as any[], matchups: [] as any[], players: [] as any[], scores: [] as any[] }))
const af = vi.hoisted(() => ({ byId: new Map<string, number>(), calls: [] as string[][] }))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    redraftSeason: { findMany: vi.fn(async () => db.seasons) },
    redraftMatchup: {
      findMany: vi.fn(async ({ where }: any) => db.matchups.filter((m) => m.seasonId === where.seasonId && m.week === where.week && !m.isMedianMatchup)),
    },
    redraftPlayoffRound: { findMany: vi.fn(async () => []) },
    redraftRosterPlayer: {
      findMany: vi.fn(async ({ where }: any) =>
        db.players.filter((p) => where.rosterId.in.includes(p.rosterId) && (where.droppedAt === undefined || p.droppedAt == null)),
      ),
    },
    roster: { findMany: vi.fn(async () => []), findFirst: vi.fn(async () => null) },
    sportsInjury: { findMany: vi.fn(async () => []) },
    afRosterLineupAssignment: { findMany: vi.fn(async () => []) },
    leaguePlayerWeeklyScore: {
      findMany: vi.fn(async ({ where }: any) => db.scores.filter((s) => s.week === where.week && where.rosterId.in.includes(s.rosterId))),
    },
  },
}))
vi.mock('@/lib/player-media', () => ({ attachPlayerMediaBatch: vi.fn(async () => new Map()) }))
vi.mock('@/lib/matchup-center/afProjections', async (orig) => ({
  ...(await orig<typeof import('@/lib/matchup-center/afProjections')>()),
  loadMatchupAfProjections: vi.fn(async ({ playerIds }: { playerIds: string[] }) => {
    af.calls.push([...playerIds])
    return new Map(playerIds.filter((id) => af.byId.has(id)).map((id) => [id, af.byId.get(id)!]))
  }),
}))
vi.mock('@/lib/redraft/nflRosterOutlook', () => ({ loadNflRosterOutlook: vi.fn(async () => new Map()) }))
vi.mock('@/lib/redraft/scoringEngine', () => ({ scoreRosterForWeek: vi.fn(async () => ({ playerPoints: [] })) }))

import { buildNativeMatchupCenterPayload, loadNativeScoreboard } from '@/server/services/nativeMatchupCenter'
import { bestBallMatchupSlot, bestBallWeekStarterIds } from '@/lib/bestball/matchupWeekLineup'
import { buildBestBallSlots } from '@/lib/bestball/productionLineup'
import { nativeRosterSeat } from '@/lib/redraft/nativePlayerWeeklyScores'

const LINEUP_LEAGUE = { id: 'L', season: 2026, sport: 'NFL', settings: {}, leagueVariant: null, platform: 'manual', playoffWeeksPerRound: 1 }
const BEST_BALL = { ...LINEUP_LEAGUE, bestBallMode: true, leagueType: null, guillotineMode: false }

const roster = (id: string, ownerId: string, teamName: string) => ({
  id, ownerId, managerUserId: null, ownerName: ownerId, teamName, avatarUrl: null, wins: 0, losses: 0, ties: 0,
})
// slotType is the saved slot: a position means "saved as a starter" (what the draft auto-filled).
const player = (rosterId: string, playerId: string, position: string, slotType: string) => ({
  rosterId, playerId, playerName: `Name ${playerId}`, position, team: 'KC', slotType, droppedAt: null, injuryStatus: null,
})
const score = (week: number, rosterId: string, playerId: string, points: number, isStarter: boolean) => ({
  week, rosterId: nativeRosterSeat(rosterId), playerId, points, isStarter, isFinalized: false,
})
const ok = <T,>(v: T | { error: string; status: number } | null): Exclude<T, null> => {
  if (!v || (typeof v === 'object' && 'error' in (v as object))) throw new Error(`expected a payload, got ${JSON.stringify(v)}`)
  return v as Exclude<T, null>
}
const ids = (rows: Array<{ playerId: string }> | undefined) => (rows ?? []).map((r) => r.playerId).sort()

// Week 1 live (mid-week), week 2 not started.
beforeEach(() => {
  af.byId = new Map()
  af.calls = []
  db.seasons = [{ id: 'S', season: 2026, currentWeek: 1, playoffStartWeek: 15, rosters: [roster('rA', 'me', 'Aces'), roster('rB', 'u2', 'Bears')] }]
  db.matchups = [
    { id: 'm1', seasonId: 'S', week: 1, homeRosterId: 'rA', awayRosterId: 'rB', homeScore: 64, awayScore: 30, status: 'active', isMedianMatchup: false },
    { id: 'm2', seasonId: 'S', week: 2, homeRosterId: 'rA', awayRosterId: 'rB', homeScore: 0, awayScore: 0, status: 'scheduled', isMedianMatchup: false },
  ]
  db.players = [
    player('rA', 'q1', 'QB', 'QB'),
    player('rA', 'r1', 'RB', 'RB'),
    player('rA', 'r2', 'RB', 'RB'),
    player('rA', 'r3', 'RB', 'bench'),
    player('rA', 'w1', 'WR', 'WR'),
    player('rA', 'w2', 'WR', 'bench'),
    player('rA', 'w3', 'WR', 'bench'),
    player('rA', 't1', 'TE', 'TE'),
    player('rA', 'r4', 'RB', 'IR'),
    player('rB', 'bq', 'QB', 'QB'),
    player('rB', 'bw', 'WR', 'bench'),
  ]
  // Week 1, mid-week: scoring counted the best lineup from the games played so far. r2 and w1 (saved
  // starters) have not played; r3, w2 and w3 (saved on the bench) have, and count.
  db.scores = [
    score(1, 'rA', 'q1', 20, true),
    score(1, 'rA', 'r3', 15, true),
    score(1, 'rA', 'r1', 8, true),
    score(1, 'rA', 'w2', 12, true),
    score(1, 'rA', 'w3', 3, true),
    score(1, 'rA', 't1', 6, true),
    score(1, 'rB', 'bq', 18, true),
    score(1, 'rB', 'bw', 12, true),
  ]
})

describe('bestBallWeekStarterIds (pure)', () => {
  const slots = buildBestBallSlots('NFL', {})
  const players = [
    { playerId: 'q1', position: 'QB', slotType: 'QB' },
    { playerId: 'r1', position: 'RB', slotType: 'RB' },
    { playerId: 'r2', position: 'RB', slotType: 'RB' },
    { playerId: 'r3', position: 'RB', slotType: 'bench' },
    { playerId: 'w1', position: 'WR', slotType: 'WR' },
    { playerId: 'w2', position: 'WR', slotType: 'bench' },
    { playerId: 'w3', position: 'WR', slotType: 'bench' },
    { playerId: 't1', position: 'TE', slotType: 'TE' },
    { playerId: 'r4', position: 'RB', slotType: 'IR' },
    { playerId: 'gone', position: 'RB', slotType: 'bench', droppedAt: new Date() },
  ]
  const projections = new Map([['q1', 18], ['r1', 4], ['r2', 5], ['r3', 14], ['w1', 9], ['w2', 11], ['w3', 2], ['t1', 7], ['r4', 30], ['gone', 40]])

  it('a scored week: exactly the players scoring counted', () => {
    const out = bestBallWeekStarterIds({ players, slots, projections, scores: [
      { playerId: 'q1', points: 20, isStarter: true }, { playerId: 'w3', points: 3, isStarter: true }, { playerId: 'r2', points: 1, isStarter: false },
    ] })
    expect(out.source).toBe('counted')
    expect([...out.ids].sort()).toEqual(['q1', 'w3'])
  })

  it('an unscored week: the best lineup by projection, over the real slots, never IR or a dropped player', () => {
    const out = bestBallWeekStarterIds({ players, slots, projections, scores: null })
    expect(out.source).toBe('projected')
    // QB q1; RB r3, r2; WR w2, w1; TE t1; FLEX r1 (4) over w3 (2). r4 (IR, 30) and the dropped player never.
    expect([...out.ids].sort()).toEqual(['q1', 'r1', 'r2', 'r3', 't1', 'w1', 'w2'])
  })

  it('no score and no projection for anyone: none, so the caller keeps the saved slots', () => {
    expect(bestBallWeekStarterIds({ players, slots, projections: new Map(), scores: null }).source).toBe('none')
    expect(bestBallWeekStarterIds({ players, slots: [], projections, scores: null }).source).toBe('none')
  })

  it('the bench is everyone who can count and is not in the lineup; IR keeps its own slot', () => {
    const lineup = new Set(['q1'])
    expect(bestBallMatchupSlot('QB', lineup, 'q1')).toBe('starter')
    expect(bestBallMatchupSlot('RB', lineup, 'r1')).toBe('bench')
    expect(bestBallMatchupSlot('IR', lineup, 'r4')).toBe('IR')
    expect(bestBallMatchupSlot('taxi', lineup, 'x')).toBe('taxi')
  })
})

describe('the Matchup tab of a best ball team', () => {
  it('🛑 mid-week: the lineup scoring is counting, adding up to the score; saved starters who have not played sit on the bench', async () => {
    const p = ok(await buildNativeMatchupCenterPayload({ league: BEST_BALL, viewerUserId: 'me', week: 1 }))
    expect(ids(p.left.starters)).toEqual(['q1', 'r1', 'r3', 't1', 'w2', 'w3'])
    // The rows add up to the team's score.
    expect(p.left.starters.reduce((s, x) => s + x.currentPoints, 0)).toBe(64)
    expect(p.left.totalPoints).toBe(64)
    // r2 and w1 were saved as starters and have not played: on the bench, with no points yet. IR r4: neither.
    expect(ids(p.left.bench?.players)).toEqual(['r2', 'w1'])
    expect(p.left.bench?.players.every((b) => b.points == null)).toBe(true)
    // The opponent too: bw counted from the saved bench.
    expect(ids(p.right.starters)).toEqual(['bq', 'bw'])
  })

  it('[control] a lineup league mid-week keeps its saved starters, plus anyone counted', async () => {
    const p = ok(await buildNativeMatchupCenterPayload({ league: LINEUP_LEAGUE, viewerUserId: 'me', week: 1 }))
    // The pre-fix shape: the saved starters r2 and w1 are listed though not counted.
    expect(ids(p.left.starters)).toEqual(['q1', 'r1', 'r2', 'r3', 't1', 'w1', 'w2', 'w3'])
  })

  it('🛑 before the week is scored: the best lineup by projection, not the saved slots', async () => {
    af.byId = new Map([['q1', 18], ['r1', 4], ['r2', 5], ['r3', 14], ['w1', 9], ['w2', 11], ['w3', 2], ['t1', 7], ['r4', 30]])
    const p = ok(await buildNativeMatchupCenterPayload({ league: BEST_BALL, viewerUserId: 'me', week: 2 }))
    expect(p.matchupStatus).toBe('upcoming')
    expect(ids(p.left.starters)).toEqual(['q1', 'r1', 'r2', 'r3', 't1', 'w1', 'w2'])
    expect(ids(p.left.bench?.players)).toEqual(['w3'])
    // Its projected total is that lineup's: 18 + 4 + 5 + 14 + 7 + 9 + 11.
    expect(p.left.afProjectedTotal).toBe(68)
  })

  it('before the week is scored, with no projection for anyone: the saved slots, as before', async () => {
    const p = ok(await buildNativeMatchupCenterPayload({ league: BEST_BALL, viewerUserId: 'me', week: 2 }))
    expect(ids(p.left.starters)).toEqual(['q1', 'r1', 'r2', 't1', 'w1'])
  })

  it('[control] a lineup league before the week is scored keeps the saved slots, projections or not', async () => {
    af.byId = new Map([['q1', 18], ['r1', 4], ['r2', 5], ['r3', 14], ['w1', 9], ['w2', 11], ['w3', 2], ['t1', 7]])
    const p = ok(await buildNativeMatchupCenterPayload({ league: LINEUP_LEAGUE, viewerUserId: 'me', week: 2 }))
    expect(ids(p.left.starters)).toEqual(['q1', 'r1', 'r2', 't1', 'w1'])
  })
})

describe('the scoreboard projects the same lineup', () => {
  beforeEach(() => {
    db.seasons[0].currentWeek = 2
    af.byId = new Map([['q1', 18], ['r1', 4], ['r2', 5], ['r3', 14], ['w1', 9], ['w2', 11], ['w3', 2], ['t1', 7], ['r4', 30], ['bq', 16], ['bw', 10]])
  })

  it('a best ball team: its best projected lineup (68), never the saved slots (43) or IR', async () => {
    const board = await loadNativeScoreboard({ league: BEST_BALL, viewerUserId: 'me', week: 2 })
    const g = board!.games[0]
    expect(g.home.projectedPoints).toBe(68)
    expect(g.away?.projectedPoints).toBe(26)
  })

  it('[control] a lineup league: its saved starters (18 + 4 + 5 + 9 + 7 = 43)', async () => {
    const board = await loadNativeScoreboard({ league: LINEUP_LEAGUE, viewerUserId: 'me', week: 2 })
    expect(board!.games[0].home.projectedPoints).toBe(43)
  })
})
