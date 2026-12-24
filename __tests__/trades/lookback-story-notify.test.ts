import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * The sender picks who hears a look-back story and makes sure nobody hears one twice. Everything it touches is
 * replaced here: the database (a small in-memory copy of the rows it reads and writes), the ledger rebuild, and
 * the dispatcher. What is pinned is who gets a story, when, and what is written down first.
 */

vi.mock('server-only', () => ({}))

type Row = { cacheKey: string; data: unknown; expiresAt: Date }
const h = vi.hoisted(() => ({
  rows: new Map<string, { cacheKey: string; data: unknown; expiresAt: Date }>(),
  teams: [] as Array<{ leagueId: string; claimedByUserId: string | null; platformUserId: string | null }>,
  profiles: [] as Array<{ userId: string; preferredLanguage: string | null; timezone?: string | null }>,
  due: [] as Array<{ leagueId: string; platformLeagueId: string }>,
  fail: { findMany: false, stateRead: false, create: false },
  queryRaw: vi.fn(),
  dispatch: vi.fn(),
  getTradeGrades: vi.fn(),
  log: [] as string[],
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    $queryRaw: (...args: unknown[]) => {
      h.queryRaw(...args)
      return Promise.resolve(h.due)
    },
    sportsDataCache: {
      findUnique: async ({ where }: { where: { cacheKey: string } }) => {
        if (h.fail.stateRead && where.cacheKey === 'trade-lookback:queue') throw new Error('db down')
        return h.rows.get(where.cacheKey) ?? null
      },
      findMany: async ({ where }: { where: { cacheKey: { in: string[] }; expiresAt: { gt: Date } } }) => {
        if (h.fail.findMany) throw new Error('db down')
        return where.cacheKey.in.flatMap((k) => {
          const row = h.rows.get(k)
          return row && row.expiresAt > where.expiresAt.gt ? [{ cacheKey: k }] : []
        })
      },
      upsert: async ({ where, create, update }: { where: { cacheKey: string }; create: Row; update: Partial<Row> }) => {
        h.log.push(`save:${(create.data as { leagues: unknown[] }).leagues.length}`)
        h.rows.set(where.cacheKey, { ...(h.rows.get(where.cacheKey) ?? create), ...update, cacheKey: where.cacheKey })
        return h.rows.get(where.cacheKey)
      },
      updateMany: async ({ where, data }: { where: { cacheKey: string; expiresAt: { lte: Date } }; data: Partial<Row> }) => {
        const row = h.rows.get(where.cacheKey)
        if (!row || row.expiresAt > where.expiresAt.lte) return { count: 0 }
        h.rows.set(where.cacheKey, { ...row, ...data })
        return { count: 1 }
      },
      create: async ({ data }: { data: Row }) => {
        if (h.fail.create) throw new Error('db down')
        if (h.rows.has(data.cacheKey)) throw Object.assign(new Error('unique'), { code: 'P2002' })
        h.log.push(`claim:${data.cacheKey}`)
        h.rows.set(data.cacheKey, data)
        return data
      },
    },
    leagueTeam: {
      findMany: async ({ where }: { where: { leagueId: string } }) => h.teams.filter((t) => t.leagueId === where.leagueId && t.claimedByUserId && t.platformUserId),
    },
    userProfile: { findMany: async () => h.profiles },
  },
}))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({
  dispatchNotification: (params: { userIds: string[] }) => {
    h.log.push(`send:${params.userIds.join(',')}`)
    return h.dispatch(params)
  },
}))
vi.mock('@/lib/trade-intel/sleeperTradeGradeService', () => ({
  TRADE_GRADES_CACHE_PREFIX: 'trade-grades:v2:',
  getTradeGrades: (...args: unknown[]) => h.getTradeGrades(...args),
}))

import { LEDGER_FRESH_MS, MAX_TRIES, SWEEP_EVERY_MS, runTradeLookbackTick } from '@/lib/trades/lookbackStoryNotify'

const NOW = new Date('2026-12-23T18:00:00.000Z')
const FAR = new Date('2030-01-01T00:00:00.000Z')
const LEAGUE = { leagueId: 'af-1', platformLeagueId: 'S1' }

const asset = (name: string, credited: Record<string, number>) => ({ playerId: name, name, position: 'WR', pointsBySeason: credited, creditedBySeason: credited, departed: null, gamesMissedBySeason: {} })
const side = (ownerId: string, teamName: string, playersIn: unknown[], playersOut: unknown[]) => ({
  rosterId: 1, ownerId, managerName: ownerId, teamName, avatar: null, playersIn, playersOut, picksIn: [], picksOut: [], madePlayoffs: null,
  seasonNets: [{ season: '2025', net: 0, partial: false }], cumulativeNet: 0, initialGrade: 'C', currentGrade: 'C', trend: 'steady',
})
/** A two-team trade between owner `me` and owner `them`, made on `createdIso`. */
function trade(id: string, createdIso: string, mineScored = 300, theirsScored = 100) {
  const got = [asset(`Got ${id}`, { '2025': mineScored })]
  const gave = [asset(`Gave ${id}`, { '2025': theirsScored })]
  return { id, season: '2025', week: 15, createdIso, multiTeam: false, tie: false, hasPendingPicks: false, sides: [side('me', 'My Team', got, gave), side('them', 'Their Team', gave, got)] }
}
function ledger(trades: unknown[], fetchedAt: Date = new Date(NOW.getTime() - 60_000), platformLeagueId = 'S1') {
  h.rows.set(`trade-grades:v2:${platformLeagueId}`, { cacheKey: `trade-grades:v2:${platformLeagueId}`, expiresAt: FAR, data: { version: 2, fetchedAt: fetchedAt.toISOString(), sleeperLeagueId: platformLeagueId, trades } })
}
function queue(leagues: Array<{ leagueId: string; platformLeagueId: string; tries: number }>, builtAt: Date = new Date(NOW.getTime() - 60_000)) {
  h.rows.set('trade-lookback:queue', { cacheKey: 'trade-lookback:queue', expiresAt: FAR, data: { builtAt: builtAt.toISOString(), leagues } })
}
const queued = () => (h.rows.get('trade-lookback:queue')?.data as { leagues: Array<{ leagueId: string; tries: number }> }).leagues
const DUE_1Y = '2025-12-20T12:00:00.000Z'

beforeEach(() => {
  h.rows.clear()
  h.teams = [
    { leagueId: 'af-1', claimedByUserId: 'u-me', platformUserId: 'me' },
    { leagueId: 'af-1', claimedByUserId: null, platformUserId: 'them' },
  ]
  h.profiles = []
  h.due = []
  h.fail = { findMany: false, stateRead: false, create: false }
  h.log = []
  h.queryRaw.mockReset()
  h.dispatch.mockReset().mockResolvedValue({ requested: 1, suppressed: 0, delivered: 1, failed: 0 })
  h.getTradeGrades.mockReset().mockResolvedValue(null)
  delete process.env.TRADE_LOOKBACK_STORIES
})

describe('the sweep', () => {
  it('reads every ledger for due leagues when there is no line yet, and writes the line down', async () => {
    h.due = [LEAGUE]
    ledger([trade('S1:1', DUE_1Y)])
    const result = await runTradeLookbackTick(NOW)
    expect(h.queryRaw).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ status: 'sent', swept: true, sent: 1, queued: 0 })
  })

  it('does not sweep again until six hours have passed, and then does', async () => {
    queue([], new Date(NOW.getTime() - SWEEP_EVERY_MS + 1))
    expect(await runTradeLookbackTick(NOW)).toMatchObject({ status: 'idle', swept: false })
    expect(h.queryRaw).not.toHaveBeenCalled()

    queue([], new Date(NOW.getTime() - SWEEP_EVERY_MS))
    expect(await runTradeLookbackTick(NOW)).toMatchObject({ status: 'idle', swept: true })
    expect(h.queryRaw).toHaveBeenCalledTimes(1)
  })

  it('keeps a league’s rebuild count across a sweep', async () => {
    queue([{ ...LEAGUE, tries: 2 }], new Date(NOW.getTime() - SWEEP_EVERY_MS))
    h.due = [LEAGUE]
    ledger([trade('S1:1', DUE_1Y)], new Date(NOW.getTime() - LEDGER_FRESH_MS))
    expect(await runTradeLookbackTick(NOW)).toMatchObject({ status: 'refreshing', swept: true })
    expect(queued()).toEqual([{ ...LEAGUE, tries: 3 }])
  })

  it('does nothing at all when the line cannot be read', async () => {
    h.fail.stateRead = true
    expect(await runTradeLookbackTick(NOW)).toMatchObject({ status: 'error', sent: 0 })
    expect(h.queryRaw).not.toHaveBeenCalled()
    expect(h.dispatch).not.toHaveBeenCalled()
  })

  it('is off when switched off', async () => {
    process.env.TRADE_LOOKBACK_STORIES = 'off'
    queue([{ ...LEAGUE, tries: 0 }])
    ledger([trade('S1:1', DUE_1Y)])
    expect(await runTradeLookbackTick(NOW)).toMatchObject({ status: 'off' })
    expect(h.dispatch).not.toHaveBeenCalled()
  })
})

describe('a stale ledger', () => {
  it('is rebuilt first: the league goes to the back of the line and nothing is sent', async () => {
    queue([{ ...LEAGUE, tries: 0 }, { leagueId: 'af-2', platformLeagueId: 'S2', tries: 0 }])
    ledger([trade('S1:1', DUE_1Y)], new Date(NOW.getTime() - LEDGER_FRESH_MS))
    const result = await runTradeLookbackTick(NOW)
    expect(result).toMatchObject({ status: 'refreshing', sent: 0, queued: 2 })
    expect(h.getTradeGrades).toHaveBeenCalledWith('S1', { force: true })
    expect(h.dispatch).not.toHaveBeenCalled()
    expect(queued().map((l) => [l.leagueId, l.tries])).toEqual([['af-2', 0], ['af-1', 1]])
  })

  it('treats a missing ledger, and one that belongs to another league, as stale', async () => {
    queue([{ ...LEAGUE, tries: 0 }])
    expect(await runTradeLookbackTick(NOW)).toMatchObject({ status: 'refreshing' })

    queue([{ ...LEAGUE, tries: 0 }])
    h.rows.set('trade-grades:v2:S1', { cacheKey: 'trade-grades:v2:S1', expiresAt: FAR, data: { version: 2, fetchedAt: NOW.toISOString(), sleeperLeagueId: 'OTHER', trades: [trade('S1:1', DUE_1Y)] } })
    expect(await runTradeLookbackTick(NOW)).toMatchObject({ status: 'refreshing' })
    expect(h.dispatch).not.toHaveBeenCalled()
  })

  it('tells the story from a ledger one millisecond inside a day old', async () => {
    queue([{ ...LEAGUE, tries: 0 }])
    ledger([trade('S1:1', DUE_1Y)], new Date(NOW.getTime() - LEDGER_FRESH_MS + 1))
    expect(await runTradeLookbackTick(NOW)).toMatchObject({ status: 'sent', sent: 1 })
    expect(h.getTradeGrades).not.toHaveBeenCalled()
  })

  it('gives up on a league after three rebuilds, until the next sweep', async () => {
    queue([{ ...LEAGUE, tries: MAX_TRIES }])
    ledger([trade('S1:1', DUE_1Y)], new Date(NOW.getTime() - LEDGER_FRESH_MS))
    expect(await runTradeLookbackTick(NOW)).toMatchObject({ status: 'dropped', queued: 0 })
    expect(h.getTradeGrades).not.toHaveBeenCalled()
    expect(queued()).toEqual([])
  })

  it('a rebuild that fails does not fail the run', async () => {
    queue([{ ...LEAGUE, tries: 0 }])
    h.getTradeGrades.mockRejectedValue(new Error('sleeper down'))
    await expect(runTradeLookbackTick(NOW)).resolves.toMatchObject({ status: 'refreshing' })
  })
})

describe('telling the story', () => {
  beforeEach(() => queue([{ ...LEAGUE, tries: 0 }]))

  it('sends the manager who claimed a team their story, with the trade and the league', async () => {
    ledger([trade('S1:1', DUE_1Y)])
    expect(await runTradeLookbackTick(NOW)).toMatchObject({ status: 'sent', sent: 1, skipped: 0 })
    expect(h.dispatch).toHaveBeenCalledTimes(1)
    expect(h.dispatch.mock.calls[0][0]).toMatchObject({
      userIds: ['u-me'],
      category: 'career_milestones',
      type: 'trade_lookback',
      title: 'One year later: your trade with Their Team',
      body: 'You are 200 points ahead. You got Got S1:1: 300 points for you since. You sent Gave S1:1: 100 points for Their Team.',
      actionHref: '/league/af-1?view=trades',
      actionLabel: 'See the trade',
      leagueId: 'af-1',
      dedupePrefix: 'trade-lookback:S1:1:1',
      meta: { tradeId: 'S1:1', years: 1, standing: 'ahead', net: 200, pushTag: 'trade-lookback:S1:1:1:u-me' },
    })
  })

  it('sends nobody a story about a team nobody claimed, or a trade that is not due', async () => {
    h.teams = [{ leagueId: 'af-1', claimedByUserId: null, platformUserId: 'me' }]
    ledger([trade('S1:1', DUE_1Y)])
    expect(await runTradeLookbackTick(NOW)).toMatchObject({ status: 'nothing', sent: 0 })

    queue([{ ...LEAGUE, tries: 0 }])
    h.teams = [{ leagueId: 'af-1', claimedByUserId: 'u-me', platformUserId: 'me' }]
    ledger([trade('S1:1', '2025-06-01T12:00:00.000Z')])
    expect(await runTradeLookbackTick(NOW)).toMatchObject({ status: 'nothing', sent: 0 })
    expect(h.dispatch).not.toHaveBeenCalled()
  })

  it('writes the story in Spanish for a manager who reads Spanish', async () => {
    h.profiles = [{ userId: 'u-me', preferredLanguage: 'es-MX' }]
    ledger([trade('S1:1', DUE_1Y)])
    await runTradeLookbackTick(NOW)
    expect(h.dispatch.mock.calls[0][0]).toMatchObject({
      title: 'Un año después: tu intercambio con Their Team',
      body: 'Vas 200 puntos arriba. Recibiste a Got S1:1: 300 puntos para ti desde entonces. Enviaste a Gave S1:1: 100 puntos para Their Team.',
      actionLabel: 'Ver el intercambio',
    })
  })

  it('tells both managers of one trade, each from their own side', async () => {
    h.teams = [
      { leagueId: 'af-1', claimedByUserId: 'u-me', platformUserId: 'me' },
      { leagueId: 'af-1', claimedByUserId: 'u-them', platformUserId: 'them' },
    ]
    ledger([trade('S1:1', DUE_1Y)])
    expect(await runTradeLookbackTick(NOW)).toMatchObject({ sent: 2 })
    const bodies = Object.fromEntries(h.dispatch.mock.calls.map(([p]) => [p.userIds[0], p.body.split('.')[0]]))
    expect(bodies).toEqual({ 'u-me': 'You are 200 points ahead', 'u-them': 'You are 200 points behind' })
  })

  it('adds the better-or-worse line only when two seasons have enough trades', async () => {
    const older = ['a', 'b', 'c'].map((k) => ({ ...trade(`S0:${k}`, '2024-03-01T12:00:00.000Z'), season: '2024', sides: [{ ...side('me', 'My Team', [], []), seasonNets: [{ season: '2024', net: -80, partial: false }] }, side('them', 'Their Team', [], [])] }))
    const newer = ['d', 'e'].map((k) => ({ ...trade(`S1:${k}`, '2025-03-01T12:00:00.000Z'), sides: [{ ...side('me', 'My Team', [], []), seasonNets: [{ season: '2025', net: 90, partial: false }] }, side('them', 'Their Team', [], [])] }))
    const due = { ...trade('S1:1', DUE_1Y), sides: [{ ...trade('S1:1', DUE_1Y).sides[0], seasonNets: [{ season: '2025', net: 200, partial: false }] }, trade('S1:1', DUE_1Y).sides[1]] }
    ledger([due, ...newer, ...older])
    await runTradeLookbackTick(NOW)
    expect(h.dispatch.mock.calls[0][0].body).toMatch(/In their first season, 3 of your 3 trades from 2025 came out ahead, against 0 of 3 from 2024\. You are trading better\.$/)

    h.rows.clear()
    h.dispatch.mockClear()
    queue([{ ...LEAGUE, tries: 0 }])
    ledger([due, ...older])
    await runTradeLookbackTick(NOW)
    expect(h.dispatch.mock.calls[0][0].body).not.toMatch(/first season/)
  })
})

describe('stories wait for daytime where the manager lives', () => {
  const at = (iso: string) => new Date(`2026-12-23T${iso}:00.000Z`)
  const waiting = () => [...h.rows.keys()].filter((k) => k.startsWith('trade-lookback:sent:') || k.startsWith('trade-lookback:week:'))
  beforeEach(() => {
    queue([{ ...LEAGUE, tries: 1 }, { leagueId: 'af-2', platformLeagueId: 'S2', tries: 0 }])
    ledger([trade('S1:1', DUE_1Y)], at('06:00'))
  })

  it('sends nothing at 2 AM, writes nothing down, and keeps the league in line for the morning', async () => {
    expect(await runTradeLookbackTick(at('07:00'))).toMatchObject({ status: 'waiting', sent: 0, skipped: 0, queued: 2 })
    expect(h.dispatch).not.toHaveBeenCalled()
    expect(waiting()).toEqual([])
    expect(queued().map((l) => [l.leagueId, l.tries])).toEqual([['af-2', 0], ['af-1', 1]])

    queue([{ ...LEAGUE, tries: 1 }])
    expect(await runTradeLookbackTick(at('15:00'))).toMatchObject({ status: 'sent', sent: 1, queued: 0 })
  })

  // Eastern is five hours behind UTC in December, Pacific eight.
  it.each([
    ['9:59 AM Eastern', null, '14:59', 0],
    ['10:00 AM Eastern', null, '15:00', 1],
    ['9:59 AM Pacific', 'America/Los_Angeles', '17:59', 0],
    ['10:00 AM Pacific', 'America/Los_Angeles', '18:00', 1],
    ['7:59 PM in Madrid', 'Europe/Madrid', '18:59', 1],
    ['8:00 PM in Madrid', 'Europe/Madrid', '19:00', 0],
  ])('at %s', async (_, timezone, utc, sent) => {
    h.profiles = [{ userId: 'u-me', preferredLanguage: 'en', timezone }]
    expect(await runTradeLookbackTick(at(utc))).toMatchObject({ sent })
    expect(h.dispatch).toHaveBeenCalledTimes(sent)
  })

  it('tells the manager who is awake now and the other one later, each once', async () => {
    h.teams = [
      { leagueId: 'af-1', claimedByUserId: 'u-me', platformUserId: 'me' },
      { leagueId: 'af-1', claimedByUserId: 'u-them', platformUserId: 'them' },
    ]
    h.profiles = [
      { userId: 'u-me', preferredLanguage: 'en', timezone: 'America/New_York' },
      { userId: 'u-them', preferredLanguage: 'en', timezone: 'America/Los_Angeles' },
    ]
    queue([{ ...LEAGUE, tries: 0 }])
    expect(await runTradeLookbackTick(at('15:30'))).toMatchObject({ status: 'sent', sent: 1, queued: 1 })
    expect(await runTradeLookbackTick(at('18:30'))).toMatchObject({ status: 'sent', sent: 1, queued: 0 })
    expect(h.dispatch.mock.calls.map(([p]) => p.userIds[0])).toEqual(['u-me', 'u-them'])
  })

  it('does not keep a league in line for a manager who already had this week’s story', async () => {
    h.rows.set('trade-lookback:week:u-me', { cacheKey: 'trade-lookback:week:u-me', data: {}, expiresAt: FAR })
    expect(await runTradeLookbackTick(at('07:00'))).toMatchObject({ status: 'nothing', sent: 0, queued: 1 })
    expect(queued().map((l) => l.leagueId)).toEqual(['af-2'])
  })
})

describe('nobody hears a story twice', () => {
  beforeEach(() => queue([{ ...LEAGUE, tries: 0 }]))

  it('takes the league off the line and writes both records down before it sends', async () => {
    ledger([trade('S1:1', DUE_1Y)])
    await runTradeLookbackTick(NOW)
    expect(h.log).toEqual(['save:0', 'claim:trade-lookback:sent:S1:1:1:u-me', 'claim:trade-lookback:week:u-me', 'send:u-me'])
  })

  it('does not send a story whose record already exists', async () => {
    ledger([trade('S1:1', DUE_1Y)])
    h.rows.set('trade-lookback:sent:S1:1:1:u-me', { cacheKey: 'trade-lookback:sent:S1:1:1:u-me', data: {}, expiresAt: FAR })
    expect(await runTradeLookbackTick(NOW)).toMatchObject({ status: 'nothing', sent: 0, skipped: 1 })
    expect(h.dispatch).not.toHaveBeenCalled()
  })

  it('holds a second story back from a manager who had one in the last seven days, and keeps its send for later', async () => {
    ledger([trade('S1:1', DUE_1Y)])
    h.rows.set('trade-lookback:week:u-me', { cacheKey: 'trade-lookback:week:u-me', data: {}, expiresAt: new Date(NOW.getTime() + 1) })
    expect(await runTradeLookbackTick(NOW)).toMatchObject({ sent: 0, skipped: 1 })
    expect(h.dispatch).not.toHaveBeenCalled()
    expect(h.rows.has('trade-lookback:sent:S1:1:1:u-me')).toBe(false)
  })

  it('sends again once that week has run out', async () => {
    ledger([trade('S1:1', DUE_1Y)])
    h.rows.set('trade-lookback:week:u-me', { cacheKey: 'trade-lookback:week:u-me', data: {}, expiresAt: NOW })
    expect(await runTradeLookbackTick(NOW)).toMatchObject({ sent: 1 })
    expect(h.rows.get('trade-lookback:week:u-me')!.expiresAt.getTime()).toBe(NOW.getTime() + 7 * 24 * 60 * 60 * 1000)
  })

  it('gives a manager with two due trades one story, the bigger one', async () => {
    ledger([trade('S1:small', DUE_1Y, 130, 100), trade('S1:big', '2024-12-21T12:00:00.000Z', 20, 400)])
    expect(await runTradeLookbackTick(NOW)).toMatchObject({ sent: 1 })
    expect(h.dispatch.mock.calls[0][0]).toMatchObject({ title: 'Two years later: your trade with Their Team', dedupePrefix: 'trade-lookback:S1:big:2' })
  })

  it('gives a manager who claimed two teams in one league a single story', async () => {
    h.teams = [
      { leagueId: 'af-1', claimedByUserId: 'u-me', platformUserId: 'me' },
      { leagueId: 'af-1', claimedByUserId: 'u-me', platformUserId: 'them' },
    ]
    ledger([trade('S1:1', DUE_1Y)])
    expect(await runTradeLookbackTick(NOW)).toMatchObject({ sent: 1, skipped: 1 })
    expect(h.dispatch).toHaveBeenCalledTimes(1)
  })

  it('sends nothing when the records cannot be read or written', async () => {
    ledger([trade('S1:1', DUE_1Y)])
    h.fail.findMany = true
    expect(await runTradeLookbackTick(NOW)).toMatchObject({ status: 'error', sent: 0 })

    h.fail.findMany = false
    h.fail.create = true
    queue([{ ...LEAGUE, tries: 0 }])
    expect(await runTradeLookbackTick(NOW)).toMatchObject({ sent: 0, skipped: 1 })
    expect(h.dispatch).not.toHaveBeenCalled()
  })

  it('never throws, even when the dispatcher does', async () => {
    ledger([trade('S1:1', DUE_1Y)])
    h.dispatch.mockRejectedValue(new Error('push down'))
    await expect(runTradeLookbackTick(NOW)).resolves.toMatchObject({ status: 'error' })
    // The league is already off the line and the story is on record: the next run does not send it again.
    expect(queued()).toEqual([])
    expect(h.rows.has('trade-lookback:sent:S1:1:1:u-me')).toBe(true)
  })
})
