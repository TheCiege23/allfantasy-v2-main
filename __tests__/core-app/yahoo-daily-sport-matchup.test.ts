// @vitest-environment node
/**
 * The Matchup board for a connected Yahoo basketball or baseball league.
 *
 * It read "None of the 10 players in this lineup could be identified" for a lineup whose every player is in our
 * records, because those sports have no Sleeper id to translate to, and one "1B" slot refused a whole baseball lineup.
 * Drives the REAL `getMatchupData` and its lineup reads over a prisma double. Only the week and the league board's
 * numbers are stubbed.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LeagueContext } from '@/lib/core-app/leagueContext'

const h = vi.hoisted(() => ({ answers: {} as Record<string, (args: any) => unknown>, points: {} as Record<string, number> }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => {
  const fallback = (method: string) => (method === 'count' ? 0 : method === 'findMany' || method === 'groupBy' ? [] : null)
  const model = (name: string) => new Proxy({}, { get: (_t, method: string) =>
    vi.fn(async (args: unknown) => h.answers[`${name}.${method}`]?.(args) ?? fallback(method)) })
  const prisma = new Proxy({}, { get: (_t, key: string) =>
    key.startsWith('$query') || key.startsWith('$execute') ? vi.fn(async () => []) : key === 'then' ? undefined : model(key) })
  return { prisma, default: prisma }
})
vi.mock('@/lib/core-app/currentWeek', async (original) => ({
  ...(await original<Record<string, unknown>>()),
  resolveCurrentWeekForLeague: vi.fn(async () => ({ seasonYear: 2026, week: 10 })),
}))
vi.mock('@/lib/af-projections/leaguePlayerMetrics', () => ({
  loadLeaguePlayerMetrics: vi.fn(async ({ rosterIds, week }: { rosterIds: string[]; week: number }) => ({ season: 2026, week, unit: 'fantasy points',
    rows: rosterIds.filter((id) => id in h.points).map((id) => ({ rosterPlayerId: id, weekly: h.points[id] })) })),
}))

const ID = (n: number) => `rolling_insights:${n}`
type Man = { n?: number; id?: string; name: string; position: string; club: string; seat: string; seats: string[]; points?: number }
const idOf = (m: Man) => m.id ?? ID(m.n!)

/** What the import stores for one team. Yahoo lists players in its own order, so nothing here is in lineup order. */
const playerData = (team: Man[]) => ({
  source_provider: 'yahoo', players: team.map(idOf), starters: team.filter((m) => m.seat !== 'BN').map(idOf),
  starter_slot_by_id: Object.fromEntries(team.map((m) => [idOf(m), m.seat])),
  player_metadata: Object.fromEntries(team.map((m) => [idOf(m), { name: m.name, position: m.position, team: null, eligiblePositions: m.seats }])),
})

function league(sport: string, slots: string[], mine: Man[], theirs: Man[], injuries: Array<{ name: string; club: string; status: string }> = []) {
  const everyone = [...mine, ...theirs]
  h.points = Object.fromEntries(everyone.filter((m) => m.points != null).map((m) => [idOf(m), m.points!]))
  const row = { id: 'L', name: 'League', platform: 'yahoo', platformLeagueId: '466.l.424242', sport, season: 2026, status: 'in_season', leagueType: 'redraft',
    settings: { roster_positions: slots, yahoo_settings: { scoring_type: 'headpoint' } } }
  h.answers = {
    'league.findUnique': () => row,
    'weeklyMatchup.findMany': () => ['1', '2'].map((rosterId) => ({ rosterId, matchupId: 7, pointsFor: 0, pointsAgainst: 0, win: null })),
    'leagueTeam.findMany': () => ['1', '2'].map((externalId) => ({ externalId, teamName: `Team ${externalId}`, ownerName: null, wins: 0, losses: 0, ties: 0, platformUserId: `t${externalId}`, avatarUrl: null })),
    'roster.findMany': () => [{ platformUserId: 't1', playerData: playerData(mine) }, { platformUserId: 't2', playerData: playerData(theirs) }],
    'playerIdentityMap.findMany': (q) => everyone.filter((m) => m.n != null && q.where.sport === sport && q.where.rollingInsightsId?.in?.includes(String(m.n)))
      .map((m) => ({ sport, canonicalName: m.name, position: m.position, currentTeam: m.club, rollingInsightsId: String(m.n), sleeperId: null, cfbdId: null })),
    'sportsPlayer.findMany': (q) => (q.where.OR ?? []).flatMap((c: any) => (c.source === 'rolling_insights' ? c.externalId.in : []))
      .map((externalId: string) => ({ externalId, source: 'rolling_insights', imageUrl: `https://img.test/${externalId}.png`, sleeperId: null, team: null })),
    'sportsInjury.findMany': (q) => injuries.filter((i) => q.where.sport === sport && q.where.playerName.in.some((n: string) => n.toLowerCase() === i.name.toLowerCase()))
      .map((i) => ({ sport, playerName: i.name, status: i.status, type: 'Ankle', description: null, team: i.club, position: null,
        date: new Date(Date.now() - 86_400_000), fetchedAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000) })),
  }
  return { leagueId: 'L', userId: 'u', league: async () => row, claimedTeam: async () => ({ externalId: '1', platformUserId: 't1' }), claimedTeams: async () => [] } as unknown as LeagueContext
}

async function board(ctx: LeagueContext) {
  const { getMatchupData } = await import('@/lib/core-app/matchup')
  const data = await getMatchupData('L', 'u', null, ctx)
  if (!data?.lineups.available) throw new Error(`no lineups: ${data?.lineups.available === false ? data.lineups.reason : 'no data'}`)
  return { data, slots: data.lineups.data, lines: data.lineups.data.map((s) => `${s.slotLabel}: ${s.you?.name ?? '-'} v ${s.opponent?.name ?? '-'}`) }
}

const man = (n: number, name: string, position: string, club: string, seat: string, seats: string[], points?: number): Man => ({ n, name, position, club, seat, seats, points })
const HOOPS = ['PG:1', 'SG:1', 'SF:1', 'C:1', 'UTIL:1', 'BN:3', 'IL:2']
const mine = (): Man[] => [
  man(4, 'Bo Big', 'C', 'MIAMI HEAT', 'C', ['C', 'UTIL'], 90),
  man(3, 'Will Wing', 'SF', 'MIAMI HEAT', 'SF', ['SF', 'UTIL'], 80),
  { id: '466.p.77', name: 'Nobody Filed', position: 'PF', club: '', seat: 'UTIL', seats: ['PF', 'UTIL'] },
  man(1, 'Pat Point', 'PG', 'BOSTON CELTICS', 'PG', ['PG', 'UTIL'], 100),
  man(2, 'Sam Shooter', 'SG', 'BOSTON CELTICS', 'SG', ['SG', 'UTIL'], 40),
]
const theirs = (): Man[] => [
  man(12, 'Opp Shooter', 'SG', 'DENVER NUGGETS', 'SG', ['SG', 'UTIL'], 50),
  man(11, 'Opp Point', 'PG', 'DENVER NUGGETS', 'PG', ['PG', 'UTIL'], 60),
  man(14, 'Opp Big', 'C', 'DENVER NUGGETS', 'C', ['C', 'UTIL'], 70),
  man(13, 'Opp Wing', 'SF', 'DENVER NUGGETS', 'SF', ['SF', 'UTIL'], 55),
]

beforeAll(async () => { await import('@/lib/core-app/matchup') }, 180_000)
beforeEach(() => { h.answers = {}; h.points = {} })

describe('the Matchup board in a connected Yahoo basketball league', () => {
  it('names both lineups, seat against seat, and projects them', async () => {
    const { data, slots, lines } = await board(league('NBA', HOOPS, mine(), theirs()))
    expect(lines).toEqual(['PG: Pat Point v Opp Point', 'SG: Sam Shooter v Opp Shooter', 'SF: Will Wing v Opp Wing', 'C: Bo Big v Opp Big', 'UTIL: Nobody Filed v -'])
    expect(slots[0]!.you).toMatchObject({ playerId: ID(1), team: 'BOS', position: 'PG', imageUrl: 'https://img.test/1.png', projected: 100 })
    // The import's own word is all there is for him: a name, and no number.
    expect(slots[4]!.you).toMatchObject({ playerId: '466.p.77', position: 'PF', projected: null })
    expect(data.projectedFinal.available).toBe(true)
  })

  it('🛑 a starter who is out counts zero, and says so; a questionable one keeps his number and is marked', async () => {
    const out = { name: 'Pat Point', club: 'BOSTON CELTICS', status: 'Out' }
    const doubt = { name: 'Bo Big', club: 'MIAMI HEAT', status: 'Questionable' }
    const healthy = await board(league('NBA', HOOPS, mine(), theirs()))
    const hurt = await board(league('NBA', HOOPS, mine(), theirs(), [out, doubt]))
    expect(hurt.slots[0]!.you).toMatchObject({ name: 'Pat Point', projected: 0, unavailable: 'out', designation: 'Out', injury: null })
    expect(hurt.slots[3]!.you).toMatchObject({ name: 'Bo Big', projected: 90, unavailable: null, injury: 'Questionable' })
    const total = (d: typeof hurt.data) => (d.projectedFinal.available ? d.projectedFinal.data.you : null)
    expect(total(healthy.data)).toBe(310)
    expect(total(hurt.data)).toBe(210)
  })

  it('with no seats stored, places a point guard at shooting guard when his own list allows it', async () => {
    const team = mine().map((m) => (m.name === 'Sam Shooter' ? { ...m, position: 'PG', seats: ['PG', 'SG', 'UTIL'] } : m))
    const ctx = league('NBA', HOOPS, team, theirs())
    const read = h.answers['roster.findMany']!
    h.answers['roster.findMany'] = (q) => (read(q) as Array<{ playerData: Record<string, unknown> }>).map((r) => ({ ...r, playerData: { ...r.playerData, starter_slot_by_id: undefined } }))
    const { lines } = await board(ctx)
    expect(lines.slice(0, 2)).toEqual(['PG: Pat Point v Opp Point', 'SG: Sam Shooter v Opp Shooter'])
  })

  it('does not hand him a namesake’s injury from another club', async () => {
    const { slots } = await board(league('NBA', HOOPS, mine(), theirs(), [{ name: 'Pat Point', club: 'UTAH JAZZ', status: 'Out' }]))
    expect(slots[0]!.you).toMatchObject({ projected: 100, unavailable: null })
  })
})

describe('the Matchup board in a connected Yahoo baseball league', () => {
  it('🛑 seats a lineup with a first baseman, which football’s slot list has never heard of', async () => {
    const team = (base: number, club: string): Man[] => [
      man(base + 1, `Starter ${base}`, 'P', club, 'SP', ['SP', 'P'], 20),
      man(base + 2, `Outfielder ${base}`, 'OF', club, 'OF', ['OF', 'UTIL'], 11),
      man(base + 3, `First Baseman ${base}`, '1B', club, '1B', ['1B', 'UTIL'], 12),
      man(base + 4, `Catcher ${base}`, 'C', club, 'C', ['C'], 9),
    ]
    const { lines } = await board(league('MLB', ['C:1', '1B:1', 'OF:1', 'SP:1', 'BN:4', 'IL+:2', 'NA:1'], team(100, 'NEW YORK YANKEES'), team(200, 'CHICAGO WHITE SOX')))
    expect(lines).toEqual(['C: Catcher 100 v Catcher 200', '1B: First Baseman 100 v First Baseman 200', 'OF: Outfielder 100 v Outfielder 200', 'SP: Starter 100 v Starter 200'])
  })
})
