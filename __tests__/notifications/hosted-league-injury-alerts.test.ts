// @vitest-environment node
/**
 * Instant injury alerts outside football: leagues hosted here (NBA, NHL, men's college basketball, MLB) and
 * NBA leagues imported from Sleeper.
 *
 * Hosted rosters hold Rolling Insights numbers, and the alert looked only for Sleeper, CFBD and Fantrax ids,
 * so no hosted manager in these sports was ever told by the instant path. Sleeper NBA rosters hold Sleeper's
 * NBA numbers, and the alert asked for them in the football column. One number is a different person in
 * every sport, and again in a Sleeper-imported league, so the roster table below holds the same number in all
 * of them. The fake database applies the real `where`, so these tests fail on the wrong rows, not on wording.
 *
 * Football, and teams claimed on any platform, are here too: who is told must not depend on how many other teams
 * hold the player, so the fake database also keeps to a limit when the code sets one.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>

const h = vi.hoisted(() => ({
  spots: [] as Array<Record<string, unknown>>,
  identities: [] as Array<Record<string, unknown>>,
  injuries: [] as Array<Record<string, unknown>>,
  news: [] as Array<Record<string, unknown>>,
  cache: new Map<string, { data: unknown }>(),
  spotQueries: [] as unknown[],
  /** `rosters`: the imported leagues, as their platform sent them. */
  rosters: [] as Array<Record<string, any>>,
  /** Imported teams somebody here has claimed, as `importedRosterAccounts` finds them. */
  claimed: [] as Array<Record<string, unknown>>,
  claimReads: 0,
  claimReadsFail: 0,
  profiles: [] as Array<Record<string, unknown>>,
  rosterQueries: [] as unknown[][],
  lineupChecks: [] as Array<Record<string, unknown>>,
  dispatch: vi.fn(),
  duringLineupCheck: null as null | (() => Promise<void>),
}))

/** Enough of Prisma's `where` for these queries: equals, in, notIn, contains, OR, NOT and nested relations. */
function matches(row: unknown, where: Row): boolean {
  return Object.entries(where).every(([field, want]) => {
    if (field === 'OR') return (want as Row[]).some((w) => matches(row, w))
    if (field === 'NOT') return !matches(row, want as Row)
    const have = (row as Row | null)?.[field]
    if (want === null || typeof want !== 'object') return have === want
    const w = want as Row
    const fold = (v: unknown) => (w.mode === 'insensitive' ? String(v).toLowerCase() : v)
    if ('equals' in w) return fold(have) === fold(w.equals)
    if ('in' in w) return (w.in as unknown[]).map(fold).includes(fold(have))
    if ('notIn' in w) return !(w.notIn as unknown[]).includes(have)
    if ('contains' in w) return String(fold(have)).includes(String(fold(w.contains)))
    return matches(have, w)
  })
}

vi.mock('@/lib/prisma', () => {
  const put = (cacheKey: string, data: unknown) => { h.cache.set(cacheKey, { data }) }
  return {
    prisma: {
      redraftRosterPlayer: {
        findMany: async ({ where, take }: { where: Row; take?: number }) => { h.spotQueries.push(where); return h.spots.filter((s) => matches(s, where)).slice(0, take) },
      },
      // Only the columns asked for: an id the code forgets to select is an id it never has.
      playerIdentityMap: {
        findMany: async ({ where, select }: { where: Row; select: Record<string, boolean> }) =>
          h.identities.filter((p) => matches(p, where)).map((p) => Object.fromEntries(Object.entries(p).filter(([column]) => select[column]))),
      },
      sportsInjury: { findMany: async ({ where }: { where: { sport: string } }) => h.injuries.filter((i) => i.sport === where.sport), findFirst: async () => null },
      playerNewsRecord: { findMany: async () => h.news.filter((n) => !n.sent), updateMany: async ({ where }: { where: { id: { in: string[] } } }) => { for (const n of h.news) if (where.id.in.includes(n.id as string)) n.sent = true } },
      roster: { findMany: async ({ where }: { where: Row }) => h.rosters.filter((r) => matches(r, where)) },
      userProfile: {
        findMany: async ({ where }: { where: Row }) => h.profiles.filter((p) => matches(p, where)),
        findUnique: async ({ where }: { where: Row }) => h.profiles.find((p) => matches(p, where)) ?? null,
      },
      /*
       * The real query picks platform and sport, then any roster with the id anywhere in its JSON; the code confirms
       * it. The two parts that decide who is left out are read from the SQL: only teams somebody here has, and a
       * limit. (`importedRosterAccounts.db.test.ts` runs the real thing.)
       */
      $queryRawUnsafe: async (sql: string, ...args: unknown[]) => {
        if (Array.isArray(args[0])) {
          h.claimReads++
          if (h.claimReadsFail-- > 0) throw new Error('database busy')
          return h.claimed
        }
        h.rosterQueries.push(args)
        const [platform, sport, , , id, , claimedIds] = args
        const somebodyHere = (r: Record<string, any>) => !sql.includes('$7::text[]') || (claimedIds as string[]).includes(r.redraftRosterId) ||
          h.profiles.some((p) => p.userId === r.platformUserId || (platform === 'sleeper' && p.sleeperUserId === r.platformUserId))
        const limit = /LIMIT (\d+)/.exec(sql)
        return h.rosters.filter((r) => r.league.platform === platform && r.league.sport === sport && JSON.stringify(r.playerData).includes(`"${id}"`))
          .filter(somebodyHere).slice(0, limit ? Number(limit[1]) : undefined)
          .map((r) => ({ leagueId: r.leagueId, platformUserId: r.platformUserId, playerData: r.playerData, seasonRosterId: r.redraftRosterId ?? null }))
      },
      sportsDataCache: {
        findMany: async ({ where }: { where: { cacheKey: { in: string[] } } }) =>
          where.cacheKey.in.filter((k) => h.cache.has(k)).map((cacheKey) => ({ cacheKey, data: h.cache.get(cacheKey)!.data })),
        findUnique: async ({ where }: { where: { cacheKey: string } }) => h.cache.get(where.cacheKey) ?? null,
        upsert: async ({ where, create }: { where: { cacheKey: string }; create: { data: unknown } }) => put(where.cacheKey, create.data),
        createMany: async ({ data }: { data: Array<{ cacheKey: string; data: unknown }> }) => {
          const fresh = data.filter((d) => !h.cache.has(d.cacheKey))
          for (const d of fresh) put(d.cacheKey, d.data)
          return { count: fresh.length }
        },
        deleteMany: async ({ where }: { where: { cacheKey: string | { in: string[] }; expiresAt?: unknown } }) => {
          if (typeof where.cacheKey === 'string') h.cache.delete(where.cacheKey)
        },
      },
    },
  }
})
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: h.dispatch }))
vi.mock('@/lib/notifications/lineupImpact', () => ({
  resolveLineupImpacts: async (a: { leagueIds: string[]; startingLeagueIds: string[]; bucket: never; prior: never }) => {
    h.lineupChecks.push(a)
    const other = h.duringLineupCheck
    h.duringLineupCheck = null
    await other?.()
    const { lineupImpactKind } = await import('@/lib/notifications/lineupImpactCopy')
    return a.leagueIds.map((leagueId) => ({ leagueId, leagueName: 'League', kind: lineupImpactKind({ bucket: a.bucket, prior: a.prior, isStarting: a.startingLeagueIds.includes(leagueId), call: null }),
      startName: null, benchName: null, delta: null, freeAgent: null, fixHref: null }))
  },
}))
// The 15-minute check binds a headline to a player by name; that is its own tested module. Same person, same id here.
vi.mock('@/lib/notifications/newsPlayerBinding', () => ({
  resolveNewsPlayerBinding: async (sport: string, playerName: string) => {
    const p = h.identities.find((i) => i.sport === sport && i.canonicalName === playerName)!
    return { kind: 'resolved', identity: { id: p.id, name: p.canonicalName, position: 'G', team: p.currentTeam, currentTeam: p.currentTeam, sleeperId: null }, candidates: [], via: 'unique_name', teamRoutable: false }
  },
  rosterRowIsBoundPlayer: (_b: unknown, row: { sport: string }, sport: string) => row.sport === sport,
  currentTeamForBinding: async () => 'MIN',
  teamNewsSubject: () => null,
}))
vi.mock('@/lib/news/player-news-category', () => ({ classifyPlayerNewsCategory: () => 'injury' }))
vi.mock('@/lib/follows/playerFollows', () => ({ listFollowerIdsForPlayerIdentity: async () => [] }))
vi.mock('@/lib/follows/teamFollows', () => ({ listFollowerIdsForTeam: async () => [] }))
vi.mock('@/lib/follows/teamFollowAlerts', () => ({ resolveNewsTeam: async () => null, withinTeamFollowDailyCap: async (ids: string[]) => ids }))

import { notifySyncedInjuries } from '@/lib/engagement-alerts/injuryAlerts'
import { hostedRosterSpotWhere, isHostedAlertSport } from '@/lib/notifications/hostedRosterAlerts'
import { NATIVE_PLATFORMS } from '@/lib/league/isNativeLeague'
import { loadClaimedImportedRosters } from '@/lib/notifications/importedRosterAccounts'
import { claimPlayerNews, releasePlayerNews } from '@/lib/notifications/playerNewsGate'
import { dispatchPendingPlayerNewsNotifications } from '@/lib/notifications/PlayerNewsNotificationService'
import { resolvePlayerNewsIdentity, resolvePlayerNewsRecipients } from '@/lib/notifications/playerNewsRecipients'

const NUMBER = '2133'
const NAME = 'Same Number'

function spot(sport: string, platform: string, over: Row & { status?: string } = {}): Row {
  const { status = 'active', ownerId = `${platform}-${sport}`, ...rest } = over
  const leagueId = `league-${ownerId}`
  return { playerId: NUMBER, playerName: NAME, team: 'MIN', sport, slotType: 'UTIL', droppedAt: null, rosterId: `roster-${ownerId}`,
    roster: { ownerId, leagueId, season: { status, league: { platform } } }, ...rest }
}
function identity(sport: string, ids: Row): Row {
  return { id: `person-${sport}`, sport, canonicalName: NAME, normalizedName: 'same number', currentTeam: 'MIN', ...ids }
}
/** Whoever claimed the imported team whose season copy is owned by `owner`, the platform's id for that manager. */
function claimedBy(owner: string, account: string): Row {
  return { seasonRosterId: `roster-${owner}`, leagueId: `league-${owner}`, platformUserId: owner, sourceTeamId: '1', importTeamId: null,
    teamId: `team-${owner}`, externalId: '1', teamPlatformUserId: owner, claimedByUserId: account }
}
async function told(sport: string, playerName = NAME): Promise<string[]> {
  const r = await resolvePlayerNewsIdentity({ sport, playerName, team: 'MIN' })
  if (r.status !== 'resolved') throw new Error(r.reason)
  return [...(await resolvePlayerNewsRecipients(r.identity, await loadClaimedImportedRosters())).byUser.keys()].sort()
}
const sent = () => h.dispatch.mock.calls.map((c) => c[0] as { userIds: string[]; title: string; category: string; skipChannels: Row; meta: Row })
const sentTo = (user: string) => sent().filter((s) => s.userIds.includes(user))
const injured = (sport: string, status = 'Out') => { h.injuries = [{ sport, playerName: NAME, team: 'MIN', status, source: 'espn', externalId: '1', date: new Date() }] }
const story = (sport: string, headline: string) => { h.news = [{ id: `news-${headline}`, sport, playerName: NAME, team: 'MIN', headline, body: null, impact: 'medium', publishedAt: new Date() }] }

beforeEach(() => {
  h.dispatch.mockReset()
  h.dispatch.mockResolvedValue({ requested: 1, delivered: 1, suppressed: 0, failed: 0 })
  h.cache.clear()
  h.spotQueries.length = 0
  h.rosterQueries.length = 0
  h.lineupChecks.length = 0
  h.rosters = []
  h.claimed = []
  h.claimReads = 0
  h.claimReadsFail = 0
  h.profiles = []
  h.injuries = []
  h.news = []
  h.duringLineupCheck = null
  // One number, nine different people: five hosted sports, and four more in Sleeper-imported leagues.
  h.identities = [
    identity('NFL', { sleeperId: NUMBER, rollingInsightsId: '900' }),
    ...['NBA', 'NHL', 'NCAAB', 'MLB'].map((s) => identity(s, { sleeperId: null, rollingInsightsId: NUMBER })),
  ]
  h.spots = [
    ...['NFL', 'NBA', 'NHL', 'NCAAB', 'MLB'].map((s) => spot(s, 'manual')),
    ...['NBA', 'NHL', 'NCAAB', 'MLB'].map((s) => spot(s, 'sleeper')),
  ]
})

describe('who is told', () => {
  it.each(['NBA', 'NHL', 'NCAAB', 'MLB'])('🛑 a hosted %s manager is told, and nobody in another sport or in an imported league with the same number', async (sport) => {
    expect(await told(sport)).toEqual([`manual-${sport}`])
  })
  it.each(['NBA', 'NHL', 'NCAAB', 'MLB'])('a dropped %s player and a finished season tell nobody', async (sport) => {
    h.spots = [spot(sport, 'manual', { droppedAt: new Date() }), spot(sport, 'manual', { status: 'complete', ownerId: 'last-year' })]
    expect(await told(sport)).toEqual([])
  })
  it('NFL matches the Sleeper id only, in leagues hosted here', async () => {
    // A hosted NFL roster holding this man's Rolling Insights number holds somebody else.
    h.spots.push(spot('NFL', 'manual', { playerId: '900', ownerId: 'stranger' }))
    expect(await told('NFL')).toEqual(['manual-NFL'])
    expect(h.spotQueries).toEqual([{
      playerId: { in: [NUMBER] }, droppedAt: null, sport: { equals: 'NFL', mode: 'insensitive' },
      roster: { season: { status: { notIn: ['complete', 'completed', 'archived'] }, league: { platform: { in: [...NATIVE_PLATFORMS], mode: 'insensitive' } } } },
    }])
  })
  it('🛑 the hosted manager of a football star is found behind any number of imported teams', async () => {
    h.spots = [...Array.from({ length: 600 }, (_, i) => spot('NFL', 'sleeper', { ownerId: `platform-${i}` })), spot('NFL', 'manual')]
    expect(await told('NFL')).toEqual(['manual-NFL'])
  })
  it('🛑 the platform id on our copy of an imported team is never taken for an account', async () => {
    h.spots = [spot('NFL', 'sleeper', { ownerId: '864321' }), spot('NFL', 'espn', { ownerId: '7' })]
    expect(await told('NFL')).toEqual([])
    injured('NFL')
    await notifySyncedInjuries('NFL')
    expect(h.lineupChecks).toEqual([])
  })
  it('the hosted match exists for these four sports only, and never without a number', () => {
    for (const sport of ['NBA', 'nhl', 'NCAAB', 'mlb']) expect(hostedRosterSpotWhere({ sport, rollingInsightsId: NUMBER }), sport).not.toBeNull()
    for (const sport of ['NFL', 'NCAAF', 'SOCCER', '']) expect(hostedRosterSpotWhere({ sport, rollingInsightsId: NUMBER }), sport).toBeNull()
    expect(hostedRosterSpotWhere({ sport: 'NBA', rollingInsightsId: null })).toBeNull()
    expect(hostedRosterSpotWhere({ sport: 'NBA', rollingInsightsId: ' ' })).toBeNull()
  })
})

describe('what a hosted manager gets', () => {
  it.each(['NBA', 'NHL', 'NCAAB', 'MLB'])('%s: a starter ruled out is a lineup alert, a bench player is the bell only', async (sport) => {
    h.spots.push(spot(sport, 'manual', { ownerId: 'bench', slotType: 'bench' }))
    injured(sport)
    await notifySyncedInjuries(sport)
    expect(sentTo(`manual-${sport}`)).toMatchObject([{ category: 'lineup_alerts', title: `🚨 ${NAME} is OUT — your lineup options`, skipChannels: { sms: true } }])
    expect(sentTo('bench')).toMatchObject([{ category: 'injury_alerts', skipChannels: { sms: true, email: true, push: true } }])
    expect(sent()).toHaveLength(2)
  })
})

describe('the instant path and the 15-minute check never tell one manager the same thing twice', () => {
  const instant = (sport: string) => notifySyncedInjuries(sport)
  const check = () => dispatchPendingPlayerNewsNotifications()

  it.each(['NBA', 'NHL', 'NCAAB', 'MLB', 'NFL'])('%s: whichever runs first, one alert', async (sport) => {
    for (const order of [[() => instant(sport), check], [check, () => instant(sport)]]) {
      h.dispatch.mockClear(); h.cache.clear()
      injured(sport); story(sport, `${NAME} ruled out Wednesday`)
      for (const run of order) await run()
      expect(sentTo(`manual-${sport}`)).toHaveLength(1)
    }
  })
  it('🛑 the instant path sends while the check is between deciding and sending', async () => {
    injured('NBA'); story('NBA', `${NAME} ruled out Wednesday`)
    h.duringLineupCheck = async () => { await instant('NBA') }
    const out = await check()
    expect(sentTo('manual-NBA')).toHaveLength(1)
    expect(sentTo('manual-NBA')[0]!.category).toBe('lineup_alerts')
    expect(out.repeatsSuppressed).toBeGreaterThan(0)
  })
  it('🛑 a headline with no clear status adds nothing after the instant alert, but a clear status after it is news', async () => {
    injured('NBA'); story('NBA', `${NAME} to miss Wednesday's game`)
    await instant('NBA'); await check()
    expect(sentTo('manual-NBA')).toHaveLength(1)

    h.dispatch.mockClear(); h.cache.clear()
    injured('NBA'); story('NBA', `${NAME} dealing with a sore ankle`)
    await check(); await instant('NBA')
    expect(sentTo('manual-NBA')).toHaveLength(2)
  })
  it('a real change of status is still a second alert', async () => {
    injured('NBA', 'Questionable'); await instant('NBA')
    story('NBA', `${NAME} ruled out Wednesday`); await check()
    expect(sentTo('manual-NBA')).toHaveLength(2)
  })
  it('a failed send is given back, and the next run tells them once', async () => {
    injured('NBA')
    h.dispatch.mockResolvedValueOnce({ requested: 1, delivered: 0, suppressed: 0, failed: 1 })
    await instant('NBA'); await instant('NBA'); await instant('NBA')
    expect(sentTo('manual-NBA')).toHaveLength(2) // the failure, then the one that arrived

    h.dispatch.mockClear(); h.cache.clear(); h.injuries = []
    story('NBA', `${NAME} ruled out Wednesday`)
    h.dispatch.mockRejectedValueOnce(new Error('push service down'))
    await check(); await check(); await check()
    expect(sentTo('manual-NBA')).toHaveLength(2)
  })
  it('an alert that arrived is not given back when its receipt cannot be saved', async () => {
    injured('NBA')
    const { prisma } = await import('@/lib/prisma')
    const upsert = vi.spyOn(prisma.sportsDataCache, 'upsert').mockRejectedValueOnce(new Error('database busy'))
    await instant('NBA'); await instant('NBA')
    upsert.mockRestore()
    expect(sentTo('manual-NBA')).toHaveLength(1)
  })
  it('🛑 football too: a headline with no clear status adds nothing after the instant alert', async () => {
    injured('NFL'); story('NFL', `${NAME} to miss Sunday's game`)
    await instant('NFL'); await check()
    expect(sentTo('manual-NFL')).toHaveLength(1)
  })
})

describe('taking an alert', () => {
  const out = { playerKey: 'person-NBA', bucket: 'out' as const }
  const late = new Date('2026-12-31T04:50:00Z') // 11:50 PM Eastern
  const early = new Date('2026-12-31T05:10:00Z') // 12:10 AM Eastern, the next day

  it('two senders at the same moment: exactly one wins', async () => {
    const won = await Promise.all([claimPlayerNews('u', out, 'injury_sync'), claimPlayerNews('u', out, 'news_check')])
    expect(won.filter(Boolean)).toHaveLength(1)
  })
  it('a status told just before midnight is not told again by the other sender just after', async () => {
    expect(await claimPlayerNews('u', out, 'injury_sync', late)).toBe(true)
    expect(await claimPlayerNews('u', out, 'news_check', early)).toBe(false)
    // Another person, another player and another status are untouched.
    expect(await claimPlayerNews('v', out, 'news_check', early)).toBe(true)
    expect(await claimPlayerNews('u', { ...out, playerKey: 'person-NHL' }, 'news_check', early)).toBe(true)
    expect(await claimPlayerNews('u', { ...out, bucket: 'questionable' }, 'news_check', early)).toBe(true)
  })
  it('by the next afternoon it is a new day', async () => {
    await claimPlayerNews('u', out, 'injury_sync', late)
    expect(await claimPlayerNews('u', out, 'news_check', new Date('2026-12-31T20:00:00Z'))).toBe(true)
  })
  it('given back, it can be taken again', async () => {
    await claimPlayerNews('u', out, 'news_check')
    await releasePlayerNews('u', out)
    expect(await claimPlayerNews('u', out, 'injury_sync')).toBe(true)
  })
  it('an unreadable record reads as not told, so nobody misses an injury', async () => {
    const { prisma } = await import('@/lib/prisma')
    const read = vi.spyOn(prisma.sportsDataCache, 'findMany').mockRejectedValueOnce(new Error('database busy'))
    expect(await claimPlayerNews('u', out, 'news_check')).toBe(true)
    read.mockRestore()
  })
})

describe('NBA leagues imported from Sleeper', () => {
  /*
   * One number, four people: a football player, the basketball player our hosted leagues mean by it, the one
   * Sleeper means by it, and the one ESPN means by it. (2133 really is Davante Adams and Anthony Edwards.)
   */
  const STAR = 'Sleeper Star'
  const HIS_NUMBER_HERE = '777'
  const imported = (platform: string, sport: string, owner: string, over: Row & { starters?: string[] } = {}) => {
    const { starters = [NUMBER], ...rest } = over
    return { leagueId: `league-${owner}`, platformUserId: `platform-${owner}`, managerUserId: null, redraftRoster: null,
      playerData: { players: [NUMBER, '55'], starters }, league: { platform, sport, teams: [] }, ...rest }
  }
  const toldAbout = (name: string, sport: string) => told(sport, name)
  const starOut = () => { h.injuries = [{ sport: 'NBA', playerName: STAR, team: 'MIN', status: 'Out', source: 'espn', externalId: '1', date: new Date() }] }

  beforeEach(() => {
    h.identities.push({ id: 'person-star', sport: 'NBA', canonicalName: STAR, normalizedName: 'sleeper star', currentTeam: 'MIN',
      sleeperId: null, sleeperNbaId: NUMBER, rollingInsightsId: HIS_NUMBER_HERE })
    h.spots = ['NFL', 'NBA'].map((s) => spot(s, 'manual'))
    h.rosters = [
      imported('sleeper', 'NBA', 'hoops'),
      imported('sleeper', 'NFL', 'football'),
      imported('sleeper', 'MLB', 'baseball'),
      imported('espn', 'NBA', 'espn-hoops'),
    ]
    h.profiles = ['hoops', 'football', 'baseball', 'espn-hoops'].map((u) => ({ userId: u, sleeperUserId: `platform-${u}` }))
  })

  it('🛑 his Sleeper manager is told, and nobody holding the same number in another sport, on another platform or in a league hosted here', async () => {
    expect(await toldAbout(STAR, 'NBA')).toEqual(['hoops'])
    // The same number the other way round: each of the other people reaches only his own managers.
    expect(await toldAbout(NAME, 'NBA')).toEqual(['manual-NBA'])
    expect(await toldAbout(NAME, 'NFL')).toEqual(['football', 'manual-NFL'])
  })
  it('a basketball player with no Sleeper NBA id reaches no Sleeper league, whatever sits in the football column', async () => {
    Object.assign(h.identities.find((p) => p.id === 'person-star')!, { sleeperNbaId: null, sleeperId: NUMBER })
    h.spots = []
    expect(await toldAbout(STAR, 'NBA')).toEqual([])
    expect(h.rosterQueries.map(([platform]) => platform)).not.toContain('sleeper')
  })
  it('a football player is asked for by his football id', async () => {
    Object.assign(h.identities.find((p) => p.sport === 'NFL')!, { sleeperNbaId: '4' })
    await toldAbout(NAME, 'NFL')
    expect(h.rosterQueries).toEqual([
      ['sleeper', 'NFL', JSON.stringify([NUMBER]), null, NUMBER, NUMBER, []],
      ['yahoo', 'NFL', JSON.stringify([`sleeper:${NUMBER}`]), null, `sleeper:${NUMBER}`, null, []],
    ])
  })
  it('🛑 a starter ruled out is a lineup alert, a bench player is the bell only', async () => {
    h.rosters.push(imported('sleeper', 'NBA', 'benched', { starters: ['55'] }))
    h.profiles.push({ userId: 'benched', sleeperUserId: 'platform-benched' })
    starOut()
    await notifySyncedInjuries('NBA')
    expect(sentTo('hoops')).toMatchObject([{ category: 'lineup_alerts', title: `🚨 ${STAR} is OUT — your lineup options`, skipChannels: { sms: true } }])
    expect(sentTo('benched')).toMatchObject([{ category: 'injury_alerts', skipChannels: { sms: true, email: true, push: true } }])
    expect(sent()).toHaveLength(2)
  })
  it('the lineup check is given his id in his own sport', async () => {
    starOut()
    await notifySyncedInjuries('NBA')
    expect(h.lineupChecks).toMatchObject([{ sport: 'NBA', sleeperId: NUMBER }])
    h.lineupChecks.length = 0
    injured('NFL')
    await notifySyncedInjuries('NFL')
    expect(h.lineupChecks.length).toBeGreaterThan(0)
    for (const check of h.lineupChecks) expect(check).toMatchObject({ sport: 'NFL', sleeperId: NUMBER })
  })
  it('🛑 one manager with him in a Sleeper league and in a league hosted here gets one alert', async () => {
    h.spots.push(spot('NBA', 'manual', { playerId: HIS_NUMBER_HERE, playerName: STAR,
      roster: { ownerId: 'hoops', leagueId: 'league-second', season: { status: 'active', league: { platform: 'manual' } } } }))
    starOut()
    await notifySyncedInjuries('NBA')
    expect(sentTo('hoops')).toHaveLength(1)
    expect([...(h.lineupChecks[0]!.startingLeagueIds as string[])].sort()).toEqual(['league-hoops', 'league-second'])
  })
  it('🛑 the instant path and the 15-minute check tell him once, whichever runs first', async () => {
    // The news check finds him by name in our copy of his Sleeper league.
    h.spots.push(spot('NBA', 'sleeper', { ownerId: 'platform-hoops', playerName: STAR }))
    h.claimed = [claimedBy('platform-hoops', 'hoops')]
    const instant = () => notifySyncedInjuries('NBA')
    const check = () => dispatchPendingPlayerNewsNotifications()
    for (const order of [[instant, check], [check, instant]]) {
      h.dispatch.mockClear(); h.cache.clear()
      starOut()
      h.news = [{ id: 'news-star', sport: 'NBA', playerName: STAR, team: 'MIN', headline: `${STAR} ruled out Wednesday`, body: null, impact: 'medium', publishedAt: new Date() }]
      await order[0]!()
      expect(sentTo('hoops')).toHaveLength(1)
      await order[1]!()
      expect(sentTo('hoops')).toHaveLength(1)
    }
  })
})

describe('football leagues imported from Sleeper', () => {
  /** One manager, reached by the instant path through his Sleeper id and by the news check through his claim. */
  beforeEach(() => {
    h.spots = [spot('NFL', 'sleeper', { ownerId: 'platform-football' }), spot('NFL', 'manual')]
    h.claimed = [claimedBy('platform-football', 'football')]
    h.rosters = [{ leagueId: 'league-football', platformUserId: 'platform-football', managerUserId: null, redraftRoster: null,
      playerData: { players: [NUMBER], starters: [NUMBER] }, league: { platform: 'sleeper', sport: 'NFL', teams: [] } }]
    h.profiles = [{ userId: 'football', sleeperUserId: 'platform-football' }]
    injured('NFL'); story('NFL', `${NAME} ruled out Sunday`)
  })
  const instant = () => notifySyncedInjuries('NFL')
  const check = () => dispatchPendingPlayerNewsNotifications()
  const untold = () => { h.cache.clear(); h.news.forEach((n) => { n.sent = false }) }

  it('🛑 whichever sender runs first, one alert', async () => {
    for (const order of [[instant, check], [check, instant]]) {
      h.dispatch.mockClear(); untold()
      for (const run of order) await run()
      expect(sentTo('football')).toHaveLength(1)
    }
  })
  it('🛑 the instant path sends while the check is between deciding and sending: still one', async () => {
    h.duringLineupCheck = async () => { await instant() }
    await check()
    expect(sentTo('football')).toHaveLength(1)
  })
  it('🛑 the check sends while the instant path is between deciding and sending: still one', async () => {
    h.duringLineupCheck = async () => { await check() }
    await instant()
    expect(sentTo('football')).toHaveLength(1)
  })
  it.each([['check', check], ['instant path', instant]])('a send that fails in the %s is given back, and the next run tells him once', async (_name, run) => {
    h.dispatch.mockResolvedValue({ requested: 1, delivered: 0, suppressed: 0, failed: 1 })
    await run()
    h.dispatch.mockClear().mockResolvedValue({ requested: 1, delivered: 1, suppressed: 0, failed: 0 })
    await run(); await run()
    expect(sentTo('football')).toHaveLength(1)
  })
  it.each([['the instant path', check, instant], ['the check', instant, check]])('🛑 the manager with only a hosted football league gets one too, when %s sends while the other is deciding', async (_name, outer, inner) => {
    h.duringLineupCheck = async () => { await inner() }
    await outer()
    expect(sentTo('manual-NFL')).toHaveLength(1)
    const by = [...h.cache].filter(([k]) => k.startsWith('pn-told:') && k.includes(':manual-NFL:')).map(([, row]) => (row.data as { by?: string }).by)
    expect(by).toEqual([inner === instant ? 'injury_sync' : 'news_check'])
  })
  it('🛑 his manager is found behind any number of teams nobody here has', async () => {
    const his = h.rosters[0]!
    h.rosters = [...Array.from({ length: 600 }, (_, i) => ({ ...his, leagueId: `league-${i}`, platformUserId: `platform-${i}` })), his]
    expect(await told('NFL')).toEqual(['football', 'manual-NFL'])
  })
})

describe('a team somebody claimed, on any platform', () => {
  /*
   * On ESPN, Yahoo and Fantrax a roster is filed under the team's number, which names nobody. The only link to a
   * person is who claimed the team, and the instant path never looked at it.
   */
  const IDS: Record<string, string> = { sleeper: NUMBER, espn: 'espn-9', fantrax: 'fantrax-9', yahoo: `sleeper:${NUMBER}` }
  const PLATFORMS = Object.keys(IDS)
  const team = (platform: string, over: Row = {}) => ({ leagueId: 'league-7', platformUserId: '7', managerUserId: null, redraftRosterId: 'roster-7', redraftRoster: { ownerId: '7' },
    playerData: { players: [IDS[platform]], starters: [IDS[platform]] }, league: { platform, sport: 'NFL', teams: [] }, ...over })

  beforeEach(() => {
    Object.assign(h.identities.find((p) => p.sport === 'NFL')!, { espnId: IDS.espn, fantraxId: IDS.fantrax })
    h.spots = [spot('NFL', 'manual')]
    // Somebody whose linked Sleeper number is the same as the team's number here.
    h.profiles = [{ userId: 'stranger', sleeperUserId: '7' }]
    injured('NFL')
  })

  it.each(PLATFORMS.filter((p) => p !== 'sleeper'))('🛑 %s: the account that claimed it is told, as a starter', async (platform) => {
    h.rosters = [team(platform)]
    h.claimed = [claimedBy('7', 'ann')]
    expect(await told('NFL')).toEqual(['ann', 'manual-NFL'])
    await notifySyncedInjuries('NFL')
    expect(sentTo('ann')).toMatchObject([{ category: 'lineup_alerts', title: `🚨 ${NAME} is OUT — your lineup options` }])
  })
  it('on Sleeper too, when the team is filed under a manager who is not him', async () => {
    h.rosters = [team('sleeper', { platformUserId: 'last-manager' })]
    h.claimed = [claimedBy('7', 'ann')]
    expect(await told('NFL')).toEqual(['ann', 'manual-NFL'])
  })
  it.each(PLATFORMS)('%s: a team nobody claimed tells nobody', async (platform) => {
    h.profiles = []
    h.rosters = [team(platform)]
    expect(await told('NFL')).toEqual(['manual-NFL'])
  })
  it('🛑 the same person is still found by his own id when nobody claimed the team', async () => {
    h.profiles.push({ userId: 'bob', sleeperUserId: null })
    h.rosters = [team('espn', { platformUserId: 'bob' })]
    expect(await told('NFL')).toEqual(['bob', 'manual-NFL'])
  })
  it('who claimed what is read once a run, however many players are hurt', async () => {
    h.identities.push({ ...h.identities.find((p) => p.sport === 'NFL')!, id: 'person-two', canonicalName: 'Second Player', normalizedName: 'second player' })
    h.injuries.push({ ...h.injuries[0]!, playerName: 'Second Player' })
    h.rosters = [team('espn')]
    h.claimed = [claimedBy('7', 'ann')]
    await notifySyncedInjuries('NFL')
    expect(sentTo('ann')).toHaveLength(2)
    expect(h.claimReads).toBe(1)
  })
  it('🛑 when that cannot be read, everyone else is told now and he is told by the next run, once each', async () => {
    h.rosters = [team('espn')]
    h.claimed = [claimedBy('7', 'ann')]
    h.claimReadsFail = 1
    const first = await notifySyncedInjuries('NFL')
    expect(first.errors).toBeGreaterThan(0)
    expect([sentTo('manual-NFL').length, sentTo('ann').length]).toEqual([1, 0])
    await notifySyncedInjuries('NFL')
    await notifySyncedInjuries('NFL')
    expect([sentTo('manual-NFL').length, sentTo('ann').length]).toEqual([1, 1])
  })
})

describe('hosted baseball', () => {
  it('🛑 the alert is taken before it is sent, so the 15-minute check cannot send it too', async () => {
    expect(isHostedAlertSport('MLB')).toBe(true)
    injured('MLB', '10-day IL'); story('MLB', `${NAME} placed on 10-day injured list`)
    h.duringLineupCheck = async () => { await notifySyncedInjuries('MLB') }
    await dispatchPendingPlayerNewsNotifications()
    expect(sentTo('manual-MLB')).toHaveLength(1)
    const his = [...h.cache].filter(([k]) => k.startsWith('pn-told:') && k.includes(':manual-MLB:'))
    expect(his.map(([, row]) => (row.data as { by?: string }).by)).toEqual(['injury_sync'])
  })
  it('a starter put on the injured list is a lineup alert', async () => {
    injured('MLB', '15-day IL')
    await notifySyncedInjuries('MLB')
    expect(sentTo('manual-MLB')).toMatchObject([{ category: 'lineup_alerts' }])
  })
})
