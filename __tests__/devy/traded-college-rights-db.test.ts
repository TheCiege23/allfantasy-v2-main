// @vitest-environment node
/**
 * The right to promote a college player follows him in a trade, and comes back when the trade is reversed.
 *
 * Ann offers Bob a prospect who is ready to be promoted and Bob accepts, through the trade engine's own entry points;
 * each then uses the promotion route their team page uses. Until 2026-12-26 the player changed teams and the right did
 * not: Ann could still promote him and Bob could not.
 *
 * Runs only against the disposable local `createleague` database (.github/workflows/create-league-db.yml).
 */
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const enabled = process.env.RUN_TRADED_COLLEGE_RIGHTS_DB === '1'
if (enabled) {
  for (const name of ['DATABASE_URL', 'DIRECT_URL'] as const) {
    const target = new URL(process.env[name] ?? 'http://invalid')
    if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/createleague') {
      throw new Error(`${name} must point to the disposable local createleague database`)
    }
  }
}

const h = vi.hoisted(() => ({ user: '', told: [] as string[] }))
vi.mock('server-only', () => ({}))
vi.mock('next-auth', async (load) => ({
  ...(await load<Record<string, unknown>>()),
  getServerSession: async () => ({ user: { id: h.user } }),
}))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({
  dispatchNotification: vi.fn(async (p: { userIds: string[]; type?: string; title?: string }) => {
    if (p.type?.startsWith('devy_promotion_')) h.told.push(...p.userIds.map((id) => `${id.split('-')[0]}: ${p.title}`))
    return { requested: p.userIds.length, suppressed: 0, delivered: p.userIds.length, failed: 0 }
  }),
}))

describe.runIf(enabled)('promotion rights follow a traded college player', () => {
  let prisma: typeof import('@/lib/prisma').prisma
  let trades: typeof import('@/lib/league-trade-engine/tradeService')
  let processor: typeof import('@/lib/league-trade-engine/tradeProcessor')
  let reversal: typeof import('@/lib/league-trade-engine/tradeReversal')
  let notices: typeof import('@/lib/devy/lifecycle/promotionNotices')
  let routes: Record<'c2c' | 'devy', Pick<typeof import('@/app/api/leagues/[leagueId]/devy/promotion/route'), 'GET' | 'POST'>>
  beforeAll(async () => {
    ;({ prisma } = await import('@/lib/prisma'))
    trades = await import('@/lib/league-trade-engine/tradeService')
    processor = await import('@/lib/league-trade-engine/tradeProcessor')
    reversal = await import('@/lib/league-trade-engine/tradeReversal')
    notices = await import('@/lib/devy/lifecycle/promotionNotices')
    routes = {
      c2c: await import('@/app/api/leagues/[leagueId]/merged-devy-c2c/promotion/route'),
      devy: await import('@/app/api/leagues/[leagueId]/devy/promotion/route'),
    }
    await prisma.tenant.upsert({ where: { id: 'allfantasy' }, create: { id: 'allfantasy', slug: 'allfantasy', name: 'Traded rights' }, update: {} })
  })
  afterAll(async () => { await prisma?.$disconnect() })

  it.each([
    ['c2c', 'NFL'], ['devy', 'NFL'], ['c2c', 'NBA'],
  ] as const)('%s %s: traded, reversed, traded again and promoted by his new team', async (concept, sport) => {
    const route = routes[concept]
    const tag = randomUUID().slice(0, 8)
    const [commish, ann, bob] = ['commish', 'ann', 'bob'].map((n) => `${n}-${tag}`) as [string, string, string]
    for (const id of [commish, ann, bob]) await prisma.appUser.create({ data: { id, username: id, email: `${id}@example.test`, updatedAt: new Date() } })
    const { id: leagueId } = await prisma.league.create({ data: {
      userId: commish, platform: 'manual', platformLeagueId: `rights-${tag}`, name: 'Campus Crew', sport, season: 2026,
      leagueType: concept, leagueVariant: concept === 'c2c' ? 'merged_devy_c2c' : 'devy_dynasty', isDynasty: true, rosterSize: 12,
      settings: { commissionerSettings: { tradeReviewMode: 'none' } }, updatedAt: new Date(),
    } })
    if (concept === 'c2c') await prisma.c2CLeagueConfig.create({ data: { leagueId } })
    else await prisma.devyLeagueConfig.create({ data: { leagueId } })

    // Reggie is traded. Omar stays, so nothing but Reggie's right may move.
    const [reggie, omar] = ['Reggie Miles', 'Omar Vance'].map((name, i) => ({ name, id: `college-${tag}-${i}`, pro: `pro-self-${tag}-${i}` })) as [Prospect, Prospect]
    for (const p of [reggie, omar]) {
      await prisma.devyPlayer.create({ data: { id: p.id, name: p.name, normalizedName: `${p.name} ${tag}`.toLowerCase(), position: sport === 'NBA' ? 'G' : 'WR', school: `State ${tag}`, sport: sport === 'NBA' ? 'NCAAB' : 'NCAAF' } })
    }
    const season = await prisma.redraftSeason.create({ data: { leagueId, sport, season: 2026, status: 'active', totalWeeks: 17, playoffStartWeek: 15 } })
    const team = async (owner: string, pros: string[], college: Prospect[]) => {
      const redraft = await prisma.redraftRoster.create({ data: { seasonId: season.id, leagueId, ownerId: owner, ownerName: owner } })
      await prisma.redraftRosterPlayer.createMany({ data: pros.map((id) => ({ rosterId: redraft.id, playerId: id, playerName: id, position: 'BN', sport, slotType: 'bench' })) })
      const row = await prisma.roster.create({ data: {
        leagueId, platformUserId: owner, redraftRosterId: redraft.id, updatedAt: new Date(),
        playerData: {
          players: [...pros, ...college.map((p) => p.id)], starters: [], devy: college.map((p) => p.id),
          lineup_sections: { starters: [], bench: pros.map((id) => ({ id })), ir: [], taxi: [], devy: college.map((p) => ({ id: p.id, name: p.name })) },
        },
      } })
      await prisma.leagueTeam.create({ data: { leagueId, externalId: row.id, ownerName: owner, teamName: owner, claimedByUserId: owner } })
      return row.id
    }
    const annTeam = await team(ann, [`pro-a-${tag}`], [reggie, omar])
    const bobTeam = await team(bob, [`pro-b-${tag}`], [])
    const ready = (p: Prospect) => ({ leagueId, devyPlayerId: p.id, state: 'PROMOTION_ELIGIBLE', promotedProPlayerId: p.pro, seasonYear: 2026 })
    for (const p of [reggie, omar]) await prisma.devyRights.create({ data: { ...ready(p), rosterId: annTeam } })
    // Bob once held Reggie and dropped him, which leaves a right behind.
    await prisma.devyRights.create({ data: { leagueId, devyPlayerId: reggie.id, rosterId: bobTeam, state: 'NCAA_DEVY_ACTIVE', seasonYear: 2025 } })

    const holders = async (p: Prospect) => (await prisma.devyRights.findMany({ where: { leagueId, devyPlayerId: p.id } }))
      .map((r) => [r.rosterId === annTeam ? 'ann' : 'bob', r.state, r.promotedProPlayerId])
    const rosterIds = async (id: string) => ((await prisma.roster.findUniqueOrThrow({ where: { id } })).playerData as { players: string[] }).players
    const trade = async () => {
      const { id } = await trades.createAfLeagueTrade({
        leagueId, proposedByUserId: ann, proposerRosterId: annTeam, receiverRosterId: bobTeam,
        assets: [
          { itemType: 'player', itemReference: reggie.id, fromRosterId: annTeam, toRosterId: bobTeam },
          { itemType: 'player', itemReference: `pro-b-${tag}`, fromRosterId: bobTeam, toRosterId: annTeam },
        ],
      })
      expect(await trades.acceptAfLeagueTrade({ tradeId: id, leagueId, userId: bob })).toMatchObject({ status: 'processed' })
      return id
    }
    const ctx = { params: Promise.resolve({ leagueId }) }
    const url = `http://localhost/api/leagues/${leagueId}/promotion`
    const sees = async (user: string): Promise<string[]> => {
      h.user = user
      const { eligible } = await (await route.GET(new NextRequest(url), ctx)).json()
      return eligible.map((e: { college?: { name: string }; devyPlayer?: { name: string } }) => (e.college ?? e.devyPlayer)!.name).sort()
    }
    const promote = async (user: string, p: Prospect) => {
      h.user = user
      const { id: rightsId } = await prisma.devyRights.findFirstOrThrow({ where: { leagueId, devyPlayerId: p.id } })
      const res = await route.POST(new NextRequest(url, { method: 'POST', body: JSON.stringify({ rightsId, promotedProPlayerId: p.pro, addToRoster: true }) }), ctx)
      return { status: res.status, error: ((await res.json()) as { error?: string }).error }
    }

    const newlyTold = async () => {
      h.told = []
      expect((await notices.sendPromotionNotices({ leagueId, now: new Date() })).errors).toEqual([])
      return h.told.sort()
    }

    expect(await sees(ann)).toEqual(['Omar Vance', 'Reggie Miles'])
    expect(await newlyTold()).toEqual(['ann: Omar Vance is ready to promote', 'ann: Reggie Miles is ready to promote'])

    const first = await trade()
    expect(await holders(reggie), 'one right, his new team\'s, still matched to his pro self').toEqual([['bob', 'PROMOTION_ELIGIBLE', reggie.pro]])
    expect(await holders(omar)).toEqual([['ann', 'PROMOTION_ELIGIBLE', omar.pro]])
    expect(await sees(ann)).toEqual(['Omar Vance'])
    expect(await sees(bob)).toEqual(['Reggie Miles'])
    expect(await newlyTold(), 'his new manager, once').toEqual(['bob: Reggie Miles is ready to promote'])
    expect(await newlyTold()).toEqual([])
    expect((await promote(ann, reggie)).status, 'his old team').toBe(403)

    expect(await reversal.reverseGenericTrade({ tradeId: first, actorUserId: commish, actorRole: 'commissioner', reason: 'test' })).toMatchObject({ ok: true })
    expect(await rosterIds(annTeam)).toContain(reggie.id)
    expect(await holders(reggie), 'back with the player').toEqual([['ann', 'PROMOTION_ELIGIBLE', reggie.pro]])
    expect((await promote(bob, reggie)).status, 'the team that gave him back').toBe(403)

    const second = await trade()
    expect(await promote(bob, reggie)).toEqual({ status: 200, error: undefined })
    expect(await rosterIds(bobTeam)).toEqual([reggie.pro])
    expect(await rosterIds(annTeam)).not.toContain(reggie.pro)
    expect(await holders(reggie)).toEqual([['bob', 'PROMOTED_TO_PRO', reggie.pro]])
    const moves = await prisma.devyLifecycleEvent.findMany({ where: { leagueId, eventType: { in: ['trade', 'trade_reversed'] } }, orderBy: { createdAt: 'asc' } })
    expect(moves.map((e) => [e.eventType, e.rosterId === annTeam ? 'ann' : 'bob', (e.payload as { tradeId: string }).tradeId]))
      .toEqual([['trade', 'bob', first], ['trade_reversed', 'ann', first], ['trade', 'bob', second]])

    // A right a trade left behind before this rule: Omar is Bob's now, so Ann's old right cannot put him on her team.
    const bobRow = await prisma.roster.findUniqueOrThrow({ where: { id: bobTeam } })
    const data = bobRow.playerData as { players: string[] }
    await prisma.roster.update({ where: { id: bobTeam }, data: { playerData: { ...data, players: [...data.players, omar.id] } } })
    expect(await promote(ann, omar)).toEqual({ status: 400, error: 'He is on another team now, so this team cannot promote him.' })
    expect(await holders(omar)).toEqual([['ann', 'PROMOTION_ELIGIBLE', omar.pro]])
  })

  it('a college league that stores CollegeFootballData numbers', async () => {
    const tag = randomUUID().slice(0, 8)
    const number = String(Number(BigInt(`0x${tag}`)))
    const user = await prisma.appUser.create({ data: { id: `cfbd-${tag}`, username: `cfbd-${tag}`, email: `cfbd-${tag}@example.test`, updatedAt: new Date() } })
    const prospect = await prisma.devyPlayer.create({ data: { name: 'Dante Cole', normalizedName: `dante cole ${tag}`, position: 'RB', school: `State ${tag}`, sport: 'NCAAF', cfbdId: number } })

    // The same number is a college player in a college league, and a pro (his Sleeper id) in an NFL league.
    for (const [sport, holder] of [['NCAAF', 'b'], ['NFL', 'a']] as const) {
      const { id: leagueId } = await prisma.league.create({ data: { userId: user.id, platform: 'manual', platformLeagueId: `cfbd-${sport}-${tag}`, name: 'Saturday', sport, season: 2026, isDynasty: true, updatedAt: new Date() } })
      const [a, b] = await Promise.all(['a', 'b'].map((n) => prisma.roster.create({ data: { leagueId, platformUserId: `${n}-${tag}`, playerData: { players: n === 'a' ? [number] : [] }, updatedAt: new Date() } })))
      await prisma.devyRights.create({ data: { leagueId, rosterId: a!.id, devyPlayerId: prospect.id, state: 'NCAA_DEVY_ACTIVE' } })
      await prisma.$transaction((tx) => processor.applyTradeAssetsInTransaction(tx, {
        leagueId, proposerRosterId: a!.id, receiverRosterId: b!.id,
        assets: [{ itemType: 'player', itemReference: number, fromRosterId: a!.id, toRosterId: b!.id }],
      }), { timeout: 60_000 })
      const right = await prisma.devyRights.findFirstOrThrow({ where: { leagueId } })
      expect(right.rosterId === a!.id ? 'a' : 'b', sport).toBe(holder)
    }
  })
})

type Prospect = { name: string; id: string; pro: string }
