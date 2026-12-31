// @vitest-environment node
/**
 * The 15-minute news check and leagues imported from Sleeper, ESPN, Yahoo or Fantrax.
 *
 * It sent to `redraft_rosters.ownerId`, which in an imported league is the platform's own id and not an
 * AllFantasy account: of 1,327 claimed teams, 35 were reached (production, 2026-12-30). The person is whoever
 * claimed the team. Leagues hosted here keep `ownerId`, which there IS the account.
 *
 * The fake roster table applies the real limit and the real roster filter, so a wrong query finds the wrong rows.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Spot = { rosterId: string; playerName: string; team: string; sport: string; slotType: string; roster: { ownerId: string; leagueId: string; season: { league: { platform: string } } } }
type Candidate = { seasonRosterId: string; leagueId: string; platformUserId: string | null; sourceTeamId: string | null; importTeamId: string | null; teamId: string; externalId: string; teamPlatformUserId: string | null; claimedByUserId: string | null }

const h = vi.hoisted(() => ({
  spots: [] as unknown[],
  candidates: [] as unknown[],
  teams: [] as Array<Record<string, unknown>>,
  news: [] as Array<Record<string, unknown>>,
  cache: new Map<string, unknown>(),
  spotQueries: [] as Array<Record<string, any>>,
  lookups: [] as Array<{ sql: string; args: unknown[] }>,
  lookupFails: 0,
  spotsFail: 0,
  category: 'injury',
  followers: [] as string[],
  dispatch: vi.fn(),
  lineupCheck: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    redraftRosterPlayer: {
      findMany: async (args: { where: Record<string, any>; take?: number }) => {
        h.spotQueries.push({ where: args.where, take: args.take })
        if (h.spotsFail-- > 0) throw new Error('database busy')
        const rows = (h.spots as Spot[]).filter((s) =>
          args.where.OR.some((c: any) => s.playerName.includes(c.playerName.contains)) && (!args.where.rosterId || args.where.rosterId.in.includes(s.rosterId)) &&
          (!args.where.roster || args.where.roster.season.league.platform.in.includes(s.roster.season.league.platform.toLowerCase())))
        return args.take ? rows.slice(0, args.take) : rows
      },
    },
    $queryRawUnsafe: async (sql: string, ...args: unknown[]) => {
      h.lookups.push({ sql, args })
      if (h.lookupFails-- > 0) throw new Error('database busy')
      return h.candidates
    },
    leagueTeam: { findMany: async ({ where }: { where: { leagueId: { in: string[] } } }) => h.teams.filter((t) => where.leagueId.in.includes(t.leagueId as string)) },
    playerNewsRecord: {
      findMany: async () => h.news.filter((n) => !n.sent),
      updateMany: async ({ where }: { where: { id: { in: string[] } } }) => { for (const n of h.news) if (where.id.in.includes(n.id as string)) n.sent = true },
    },
    userProfile: { findMany: async () => [] },
    sportsInjury: { findFirst: async () => null },
    sportsDataCache: {
      findMany: async ({ where }: { where: { cacheKey: { in: string[] } } }) => where.cacheKey.in.filter((k) => h.cache.has(k)).map((cacheKey) => ({ cacheKey, data: h.cache.get(cacheKey) })),
      findUnique: async () => null,
      upsert: async ({ where, create }: { where: { cacheKey: string }; create: { data: unknown } }) => { h.cache.set(where.cacheKey, create.data) },
      createMany: async ({ data }: { data: Array<{ cacheKey: string; data: unknown }> }) => {
        const fresh = data.filter((d) => !h.cache.has(d.cacheKey))
        for (const d of fresh) h.cache.set(d.cacheKey, d.data)
        return { count: fresh.length }
      },
      deleteMany: async ({ where }: { where: { cacheKey: unknown } }) => { if (typeof where.cacheKey === 'string') h.cache.delete(where.cacheKey) },
    },
  },
}))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: h.dispatch }))
vi.mock('@/lib/notifications/lineupImpact', () => ({ resolveLineupImpacts: h.lineupCheck }))
vi.mock('@/lib/notifications/newsPlayerBinding', () => ({
  resolveNewsPlayerBinding: async (_sport: string, name: string) => ({
    kind: 'resolved', identity: { id: `pim-${name}`, name, position: 'RB', team: 'DET', currentTeam: 'DET', sleeperId: null }, candidates: [], via: 'unique_name', teamRoutable: false }),
  rosterRowIsBoundPlayer: (_b: unknown, row: { sport: string }, sport: string) => row.sport === sport,
  currentTeamForBinding: async () => 'DET',
  teamNewsSubject: () => null,
}))
vi.mock('@/lib/news/player-news-category', () => ({ classifyPlayerNewsCategory: () => h.category }))
vi.mock('@/lib/follows/playerFollows', () => ({ listFollowerIdsForPlayerIdentity: async () => h.followers }))
vi.mock('@/lib/follows/teamFollows', () => ({ listFollowerIdsForTeam: async () => [] }))
vi.mock('@/lib/follows/teamFollowAlerts', () => ({ resolveNewsTeam: async () => null, withinTeamFollowDailyCap: async (ids: string[]) => ids }))

import { createRunBudget } from '@/lib/cron/runBudget'
import { NATIVE_PLATFORMS } from '@/lib/league/isNativeLeague'
import { loadClaimedImportedRosters } from '@/lib/notifications/importedRosterAccounts'
import { FINISHED_SEASON_STATUSES, LATEST_SEASON_OF_LEAGUE_SQL } from '@/lib/notifications/playerNewsRecipients'
import { dispatchPendingPlayerNewsNotifications as check } from '@/lib/notifications/PlayerNewsNotificationService'

const NAME = 'Test Runner'
/** One team in a stored league. `owner` is what `redraft_rosters.ownerId` holds: an account only when hosted. */
function team(platform: string, owner: string, over: { sport?: string; slotType?: string; playerName?: string; leagueId?: string } = {}) {
  const { sport = 'NFL', slotType = 'RB', playerName = NAME, leagueId = `league-${owner}` } = over
  h.spots.push({ rosterId: `roster-${owner}`, playerName, team: 'DET', sport, slotType, roster: { ownerId: owner, leagueId, season: { league: { platform } } } } satisfies Spot)
}
/** What the lookup finds for a team somebody claimed. */
function claim(owner: string, account: string, over: Partial<Candidate> = {}) {
  h.candidates.push({ seasonRosterId: `roster-${owner}`, leagueId: `league-${owner}`, platformUserId: owner, sourceTeamId: '1', importTeamId: null,
    teamId: `team-${owner}`, externalId: '1', teamPlatformUserId: owner, claimedByUserId: account, ...over } satisfies Candidate)
}
const story = (name = NAME, sport = 'NFL') => h.news.push({ id: `news-${name}-${h.news.length}`, sport, playerName: name, team: 'DET', headline: `${name} ruled out Sunday`, body: null, impact: 'medium', publishedAt: new Date() })
const sent = () => h.dispatch.mock.calls.map((c) => c[0] as { userIds: string[]; type: string; leagueIds?: string[] })
const people = () => sent().flatMap((s) => s.userIds).sort()
const unsent = () => h.news.filter((n) => !n.sent).length

beforeEach(() => {
  for (const list of [h.spots, h.candidates, h.teams, h.news, h.spotQueries, h.lookups]) list.length = 0
  h.cache.clear()
  h.lookupFails = 0
  h.spotsFail = 0
  h.category = 'injury'
  h.followers = []
  h.dispatch.mockReset().mockResolvedValue({ requested: 1, delivered: 1, suppressed: 0, failed: 0 })
  h.lineupCheck.mockReset().mockImplementation(async (a: { leagueIds: string[]; startingLeagueIds: string[] }) =>
    a.leagueIds.map((leagueId) => ({ leagueId, leagueName: 'League', kind: a.startingLeagueIds.includes(leagueId) ? 'starter_out' : 'none', startName: null, benchName: null, delta: null, freeAgent: null, fixHref: null })))
})

describe('who the check tells', () => {
  it.each(['sleeper', 'espn', 'yahoo', 'fantrax'])('🛑 a team imported from %s: the account that claimed it, never the platform id', async (platform) => {
    team(platform, '864321'); claim('864321', 'ann')
    story()
    await check()
    expect(people()).toEqual(['ann'])
    expect(sent()[0]).toMatchObject({ type: 'injured_starter', leagueIds: ['league-864321'] })
  })
  it.each(['NBA', 'NHL', 'NCAAB', 'NCAAF', 'MLB'])('%s too', async (sport) => {
    team('fantrax', 'f-1', { sport }); claim('f-1', 'ann')
    story(NAME, sport)
    await check()
    expect(people()).toEqual(['ann'])
  })
  it('🛑 an imported team nobody claimed tells nobody, and costs no lineup check', async () => {
    team('sleeper', '864321')
    story()
    await check()
    expect(sent()).toEqual([])
    expect(h.lineupCheck).not.toHaveBeenCalled()
    expect(unsent()).toBe(0)
  })
  it('🛑 one manager with two teams who claimed one: nothing about the other team\'s players', async () => {
    team('sleeper', 'second')
    claim('second', 'ann', { sourceTeamId: '2', teamId: 'team-first', externalId: '1', teamPlatformUserId: 'second' })
    h.teams.push(
      { id: 'team-first', leagueId: 'league-second', externalId: '1', platformUserId: 'second', claimedByUserId: 'ann' },
      { id: 'team-second', leagueId: 'league-second', externalId: '2', platformUserId: 'second', claimedByUserId: null },
    )
    story()
    await check()
    expect(sent()).toEqual([])
  })
  it('🛑 a claimed team is found behind any number of teams nobody claimed', async () => {
    for (let i = 0; i < 600; i++) team('sleeper', `stranger-${i}`)
    team('sleeper', '864321'); claim('864321', 'ann')
    story()
    await check()
    expect(people()).toEqual(['ann'])
  })
  it('one person with him in an imported league and in a league hosted here gets one alert for both', async () => {
    team('sleeper', '864321'); claim('864321', 'ann')
    team('manual', 'ann')
    story()
    await check()
    expect(people()).toEqual(['ann'])
    expect([...h.lineupCheck.mock.calls[0]![0].leagueIds].sort()).toEqual(['league-864321', 'league-ann'])
  })
})

describe('leagues hosted here', () => {
  const hostedAlerts = async () => {
    h.dispatch.mockClear(); h.cache.clear(); h.news.length = 0
    story()
    await check()
    return sent().filter((s) => s.userIds.some((u) => u.startsWith('hosted-')))
  }
  it('🛑 the same alerts, word for word, whoever has claimed an imported team', async () => {
    team('manual', 'hosted-starter'); team('manual', 'hosted-bench', { slotType: 'BN' }); team('AllFantasy', 'hosted-other')
    const before = await hostedAlerts()
    expect(before.flatMap((s) => s.userIds).sort()).toEqual(['hosted-bench', 'hosted-other', 'hosted-starter'])
    team('sleeper', '864321'); claim('864321', 'ann')
    expect(await hostedAlerts()).toEqual(before)
  })
  it('🛑 a hosted manager is found behind any number of imported teams', async () => {
    for (let i = 0; i < 600; i++) team('sleeper', `stranger-${i}`)
    team('manual', 'hosted-1'); story()
    await check()
    expect(people()).toEqual(['hosted-1'])
  })
  it('are asked for in the query itself, with no limit', async () => {
    team('manual', 'hosted-1'); story()
    await check()
    expect(h.spotQueries).toEqual([{ where: { OR: [{ playerName: { contains: NAME, mode: 'insensitive' } }], droppedAt: null,
      roster: { season: { league: { platform: { in: [...NATIVE_PLATFORMS], mode: 'insensitive' } } } } }, take: undefined }])
  })
})

describe('what reaches the phone (owner, 2026-12-31): only news that changes a lineup', () => {
  const BELL = { sms: true, email: true, push: true }
  const channels = () => Object.fromEntries((h.dispatch.mock.calls as Array<[{ userIds: string[]; skipChannels: unknown }]>).flatMap(([c]) => c.userIds.map((u) => [u, c.skipChannels])))
  const tell = async (category: string, headline: string) => {
    h.category = category
    h.news.push({ id: `news-${category}`, sport: 'NFL', playerName: NAME, team: 'DET', headline, body: null, impact: 'high', publishedAt: new Date() })
    await check()
    expect(unsent()).toBe(0)
  }
  beforeEach(() => {
    team('sleeper', '864321'); claim('864321', 'imported-starter')
    team('sleeper', '864322', { slotType: 'bench' }); claim('864322', 'imported-bench')
    team('manual', 'hosted-starter')
    team('manual', 'hosted-bench', { slotType: 'bench' })
  })
  it('🛑 an injury: a starter by push and email, a bench player in the bell only, hosted and imported alike', async () => {
    await tell('injury', `${NAME} ruled out Sunday`)
    expect(channels()).toEqual({ 'imported-starter': { sms: true }, 'hosted-starter': { sms: true }, 'imported-bench': BELL, 'hosted-bench': BELL })
  })
  it.each([['trade', `${NAME} traded to the Bills`], ['signing', `${NAME} signs a two-year contract extension`]])('🛑 a %s: the bell only, for starters too', async (category, headline) => {
    await tell(category, headline)
    expect(channels()).toEqual({ 'imported-starter': BELL, 'hosted-starter': BELL, 'imported-bench': BELL, 'hosted-bench': BELL })
  })
  it.each([['suspension', `${NAME} suspended six games`], ['release', `Lions release ${NAME}`]])('🛑 a %s still pushes to whoever starts him: he cannot play', async (category, headline) => {
    await tell(category, headline)
    const push = { sms: true, email: true }
    expect(channels()).toEqual({ 'imported-starter': push, 'hosted-starter': push, 'imported-bench': BELL, 'hosted-bench': BELL })
  })
  it.each([['injury', `${NAME} ruled out Sunday`], ['trade', `${NAME} traded to the Bills`]])('🛑 someone who only follows him still gets the push: %s', async (category, headline) => {
    h.followers = ['fan', 'hosted-bench']
    await tell(category, headline)
    expect(channels().fan).toEqual({ sms: true, email: true })
    // Having him on a team wins over following him, as it always has: one alert, by the roster's rule.
    expect(channels()['hosted-bench']).toEqual(BELL)
  })
})

describe('the lookup', () => {
  it('leaves out hosted leagues, finished seasons and last year\'s copies', async () => {
    await loadClaimedImportedRosters()
    expect(h.lookups[0]!.args).toEqual([[...NATIVE_PLATFORMS], [...FINISHED_SEASON_STATUSES]])
    expect(h.lookups[0]!.sql).toContain(`l.season = ${LATEST_SEASON_OF_LEAGUE_SQL}`)
  })
  it('is read once a run, however many stories there are', async () => {
    for (const n of ['A One', 'B Two', 'C Three']) { team('sleeper', n, { playerName: n }); claim(n, 'ann'); story(n) }
    await check()
    expect(sent()).toHaveLength(3)
    expect(h.lookups).toHaveLength(1)
  })
  it('🛑 failing, leaves the story for the next run instead of calling it told', async () => {
    team('sleeper', '864321'); claim('864321', 'ann'); story()
    h.lookupFails = 1
    const out = await check()
    expect(sent()).toEqual([])
    expect(out.retryScheduled).toBe(1)
    expect(unsent()).toBe(1)
    await check()
    expect(people()).toEqual(['ann'])
    expect(unsent()).toBe(0)
  })
  it('failing for one story, is tried again for the next', async () => {
    for (const n of ['A One', 'B Two']) { team('sleeper', n, { playerName: n }); claim(n, 'ann'); story(n) }
    h.lookupFails = 1
    await check()
    expect(sent()).toHaveLength(1)
    expect(unsent()).toBe(1)
  })
  it('🛑 a failed roster read is retried too', async () => {
    team('sleeper', '864321'); claim('864321', 'ann'); story()
    h.spotsFail = 1
    await check()
    expect(sent()).toEqual([])
    expect(unsent()).toBe(1)
  })
})

describe('a run with many managers', () => {
  const managers = (name: string, n: number) => { for (let i = 0; i < n; i++) { team('sleeper', `${name}-${i}`, { playerName: name }); claim(`${name}-${i}`, `${name}-account-${i}`) } }

  it('checks four lineups at a time', async () => {
    managers(NAME, 10); story()
    let running = 0, most = 0
    h.lineupCheck.mockImplementation(async () => { most = Math.max(most, ++running); await new Promise((r) => setTimeout(r, 5)); running--; return [] })
    await check()
    expect(h.lineupCheck).toHaveBeenCalledTimes(10)
    expect(most).toBe(4)
  })
  it('🛑 stops checking while there is still time to send, sends what is ready, and leaves the rest whole', async () => {
    managers('First', 2); managers('Second', 20)
    story('First'); story('Second')
    let clock = 0
    const budget = createRunBudget(240_000, () => clock)
    const real = h.lineupCheck.getMockImplementation()!
    h.lineupCheck.mockImplementation(async (a) => { clock += 12_000; return real(a) })
    const out = await check({ budget })
    expect(people()).toEqual(['First-account-0', 'First-account-1'])
    expect(budget.exhausted()).toBe(false)
    expect(out.deferred).toBe(1)
    expect(h.news.map((n) => Boolean(n.sent))).toEqual([true, false])

    h.dispatch.mockClear()
    await check()
    expect(people()).toHaveLength(20)
    expect(new Set(people()).size).toBe(20)
    expect(unsent()).toBe(0)
  })
})
