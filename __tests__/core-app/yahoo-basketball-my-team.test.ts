// @vitest-environment node
/**
 * My Team for a connected Yahoo basketball league.
 *
 * Its rosters hold our own player ids (`rolling_insights:<number>`), which no Sleeper-keyed read knows. Drives the REAL
 * `getMyTeamData` over a permissive prisma double: the registry read, the injury read, the seat rules and the slot
 * order are real code reading the double. Only the week, the slate and the league board's numbers are stubbed.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ answers: {} as Record<string, (args: any) => unknown>, points: {} as Record<string, number> }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => {
  const fallback = (method: string) => (method === 'count' ? 0 : method === 'findMany' || method.startsWith('$query') ? [] : null)
  const model = (name: string) => new Proxy({}, { get: (_t, method: string) =>
    vi.fn(async (args: unknown) => h.answers[`${name}.${method}`]?.(args) ?? fallback(method)) })
  const prisma = new Proxy({}, { get: (_t, key: string) =>
    key.startsWith('$query') || key.startsWith('$execute') ? vi.fn(async () => [])
      : key === '$transaction' ? vi.fn(async (ops: unknown) => (Array.isArray(ops) ? Promise.all(ops) : null))
      : key === 'then' ? undefined : model(key) })
  return { prisma, default: prisma }
})
vi.mock('@/lib/core-app/currentWeek', () => ({ resolveCurrentWeekForLeague: vi.fn(async () => ({ seasonYear: 2026, week: 10 })) }))
vi.mock('@/lib/core-app/sportsWeek', () => ({ resolveSportsWeek: vi.fn(async () => ({ season: 2026, week: 10, seasonType: 'regular' })), isPreseason: () => false, isRegularSeason: () => true }))
vi.mock('@/lib/projections/dailySportOutlook', () => ({
  loadDailySportOutlook: vi.fn(async (_db: unknown, args: { players: Array<{ key: string }> }) => ({
    byKey: new Map(args.players.map((p) => [p.key, { perGame: 1, recentGames: 5, seasonPoints: null, positionRank: null, projectedPoints: 1, periodGames: 3, opponent: null, homeAway: null }])),
    period: { kind: 'week', season: 2026, week: 10, day: null }, label: 'AF',
  })),
}))
vi.mock('@/lib/af-projections/leaguePlayerMetrics', () => ({
  loadLeaguePlayerMetrics: vi.fn(async ({ rosterIds }: { rosterIds: string[] }) => ({ unit: 'fantasy points',
    rows: rosterIds.filter((id) => id in h.points).map((id) => ({ rosterPlayerId: id, perGame: h.points[id]! / 3, weekly: h.points[id] })) })),
}))

const ID = (n: number) => `rolling_insights:${n}`
const [POINT, SHOOT, WING, BIG, SPARE] = [ID(1), ID(2), ID(3), ID(4), ID(5)]
/** A player our records do not hold: he keeps Yahoo's key, with the name Yahoo sent. */
const UNKNOWN = '466.p.77'
const registry = [
  { rollingInsightsId: '1', canonicalName: 'Pat Point', position: 'PG', currentTeam: 'BOSTON CELTICS' },
  { rollingInsightsId: '2', canonicalName: 'Sam Shooter', position: 'SG', currentTeam: 'BOSTON CELTICS' },
  { rollingInsightsId: '3', canonicalName: 'Will Wing', position: 'SF', currentTeam: 'MIAMI HEAT' },
  { rollingInsightsId: '4', canonicalName: 'Bo Big', position: 'C', currentTeam: 'MIAMI HEAT' },
  { rollingInsightsId: '5', canonicalName: 'Cy Spare', position: 'PG', currentTeam: 'DENVER NUGGETS' },
].map((row) => ({ sport: 'NBA', sleeperId: null, cfbdId: null, ...row }))

const label = (name: string, position: string, eligiblePositions: string[]) => ({ name, position, team: 'BOS', eligiblePositions })
const playerData = () => ({
  source_provider: 'yahoo',
  // Yahoo lists a team in its own order, never the lineup's.
  players: [BIG, SPARE, POINT, UNKNOWN, WING, SHOOT],
  starters: [BIG, UNKNOWN, WING, SHOOT, POINT],
  starter_slot_by_id: { [BIG]: 'C', [UNKNOWN]: 'UTIL', [WING]: 'SF', [SHOOT]: 'SG', [POINT]: 'PG' },
  reserve: [],
  player_metadata: {
    [POINT]: label('Pat Point', 'PG', ['PG', 'G', 'UTIL']), [SHOOT]: label('Sam Shooter', 'SG', ['SG', 'G', 'UTIL']),
    [WING]: label('Will Wing', 'SF', ['SF', 'F', 'UTIL']), [BIG]: label('Bo Big', 'C', ['C', 'UTIL']),
    [SPARE]: label('Cy Spare', 'PG', ['PG', 'SG', 'G', 'UTIL']), [UNKNOWN]: label('Nobody Filed', 'PF', ['PF', 'F', 'UTIL']),
  },
})
const league = { id: 'L', name: 'Hoops', platform: 'yahoo', platformLeagueId: '466.l.424242', sport: 'NBA', season: 2026, leagueType: 'redraft', isDynasty: false, starters: null,
  settings: { roster_positions: ['PG:1', 'SG:1', 'SF:1', 'C:1', 'UTIL:1', 'BN:3', 'IL:2'], yahoo_settings: { scoring_type: 'headpoint' } } }

async function load() {
  const { getMyTeamData } = await import('@/lib/core-app/myTeam')
  const data = await getMyTeamData('L', 'u1', {
    leagueId: 'L', userId: 'u1', league: async () => league, claimedTeams: async () => [],
    claimedTeam: async () => ({ id: 'lt', externalId: '4', platformUserId: '466.l.424242.t.4', teamName: 'Mine', ownerName: 'me', avatarUrl: null, wins: 1, losses: 1, ties: 0, pointsFor: 1, pointsAgainst: 1, currentRank: 5 }),
  } as never)
  if (!data?.starters.available) throw new Error('no starters')
  const starters = data.starters.data
  return { data, starters, by: new Map(starters.flatMap((s) => (s.player ? [[s.player.name, s] as const] : []))) }
}

beforeAll(async () => { await import('@/lib/core-app/myTeam') }, 180_000)
beforeEach(() => {
  h.points = { [POINT]: 100, [SHOOT]: 40, [WING]: 80, [BIG]: 90, [SPARE]: 70 }
  h.answers = {
    'leagueTeam.findMany': () => [{ externalId: '4', teamName: 'Mine', ownerName: 'me', avatarUrl: null, platformUserId: '466.l.424242.t.4', claimedByUserId: 'u1' }],
    'roster.findFirst': () => ({ playerData: playerData() }),
    'roster.findMany': () => [{ id: 'r', platformUserId: '466.l.424242.t.4', playerData: playerData() }],
    'playerIdentityMap.findMany': (q) => registry.filter((row) => q.where.sport === 'NBA' && q.where.rollingInsightsId?.in?.includes(row.rollingInsightsId)),
    'sportsPlayer.findMany': (q) => (q.where.OR ?? []).flatMap((c: any) => (c.source === 'rolling_insights' ? c.externalId.in : []))
      .map((externalId: string) => ({ externalId, source: 'rolling_insights', imageUrl: `https://img.test/${externalId}.png`, sleeperId: null, team: null })),
  }
})

describe('My Team in a connected Yahoo basketball league', () => {
  it('names every starter, in the league’s own slot order', async () => {
    const { starters } = await load()
    expect(starters.map((s) => `${s.slotLabel} ${s.player?.name}`)).toEqual(['PG Pat Point', 'SG Sam Shooter', 'SF Will Wing', 'C Bo Big', 'UTIL Nobody Filed'])
    expect(starters[0]!.player).toMatchObject({ sleeperId: POINT, position: 'PG', imageUrl: 'https://img.test/1.png', afProjectedPoints: 100, gameContext: '3 games this week' })
    // Yahoo's word is all we have for him, so he has a name and no projection.
    expect(starters[4]!.player).toMatchObject({ sleeperId: UNKNOWN, name: 'Nobody Filed', position: 'PF', afProjectedPoints: null })
    expect(starters.every((s) => s.unresolvedId == null)).toBe(true)
  })

  it('offers a bench player at a seat only Yahoo says he can fill', async () => {
    const { by } = await load()
    // Our record of Cy Spare says point guard. Yahoo lets him start at shooting guard too.
    expect(by.get('Sam Shooter')!.benchCheck).toMatchObject({ verdict: 'swap', benchId: SPARE, benchName: 'Cy Spare', benchProjected: 70, starterProjected: 40 })
    expect(by.get('Bo Big')!.benchCheck ?? null).toBeNull()
  })

  it('lists him among the choices for that seat, and nowhere he may not play', async () => {
    const { eligibleComparisons } = await import('@/lib/core-app/teamWorkspace')
    const { data } = await load()
    const choices = eligibleComparisons(data, Date.now()).filter((c) => c.candidates.some((x) => x.player.sleeperId === SPARE))
    expect(choices.map((c) => c.slot.slotLabel)).toEqual(['PG', 'SG', 'UTIL'])
  })

  it('opens the league on Yahoo’s basketball site', async () => {
    const { data } = await load()
    expect(data.league.sourceLink?.href).toMatch(/^https:\/\/basketball\.fantasysports\.yahoo\.com\/nba\/\d+$/)
  })

  it('calls nobody out of position in his own seat', async () => {
    const { teamHealth } = await import('@/lib/core-app/teamWorkspace')
    const { data } = await load()
    expect(teamHealth(data).filter((c) => c.id.startsWith('eligibility-') || c.id.startsWith('identity-'))).toEqual([])
    // Control: the check does fire for a man in a seat he may not fill.
    const [first, ...rest] = data.starters.available ? data.starters.data : []
    const wrong = { ...data, starters: { available: true as const, data: [{ ...first!, slotLabel: 'C' }, ...rest] } }
    expect(teamHealth(wrong).map((c) => c.id)).toContain('eligibility-0')
    // A seat we have no rule for is not a mistake of his.
    const unknown = { ...data, starters: { available: true as const, data: [{ ...first!, slotLabel: 'Wing' }, ...rest] } }
    expect(teamHealth(unknown).map((c) => c.id)).not.toContain('eligibility-0')
  })

  it('🛑 a starter who is out projects zero, and the bench is offered for him', async () => {
    h.points[SHOOT] = 95
    h.answers['sportsInjury.findMany'] = (q) => q.where.sport === 'NBA' && q.where.playerName.in.some((n: string) => n.toLowerCase() === 'pat point')
      ? [{ sport: 'NBA', playerName: 'Pat Point', status: 'Out', type: 'Ankle', description: null, team: 'BOSTON CELTICS', position: 'PG',
          date: new Date(Date.now() - 86_400_000), fetchedAt: new Date(), expiresAt: new Date(Date.now() + 86_400_000) }]
      : []
    const { by } = await load()
    expect(by.get('Pat Point')!.player).toMatchObject({ injuryStatus: 'Out', ruledOut: true, afProjectedPoints: 0 })
    expect(by.get('Pat Point')!.benchCheck).toMatchObject({ verdict: 'swap', benchId: SPARE, starterProjected: 0 })
    expect(by.get('Sam Shooter')!.player).toMatchObject({ ruledOut: false, afProjectedPoints: 95 })
  })
})
