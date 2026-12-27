// @vitest-environment node
/**
 * Campus to Canton promotions in PostgreSQL, football and basketball: a held college player reaches the pros, the
 * scheduled run matches him to his pro player and tells his manager, and the manager promotes him from My Team.
 *
 * The real route, the real shared promotion and the real sweep. Only the signed-in user and the outbound notice are
 * stand-ins. Runs against the disposable local `createleague` database (.github/workflows/create-league-db.yml).
 */
import { randomUUID } from 'node:crypto'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const enabled = process.env.RUN_C2C_PROMOTION_DB === '1'
if (enabled) {
  for (const name of ['DATABASE_URL', 'DIRECT_URL'] as const) {
    const target = new URL(process.env[name] ?? 'http://invalid')
    if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/createleague') {
      throw new Error(`${name} must point to the disposable local createleague database`)
    }
  }
}

const h = vi.hoisted(() => ({ user: '', notices: [] as Array<Record<string, any>> }))
vi.mock('server-only', () => ({}))
vi.mock('next-auth', async (load) => ({
  ...(await load<Record<string, unknown>>()),
  getServerSession: async () => ({ user: { id: h.user } }),
}))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({
  dispatchNotification: vi.fn(async (p: Record<string, any>) => {
    h.notices.push(p)
    return { requested: 1, suppressed: 0, delivered: 1, failed: 0 }
  }),
}))

const SPORTS = {
  NFL: {
    college: { sport: 'NCAAF', graduatedToNFL: true },
    undrafted: { draftStatus: 'nfl_active' },
    // A football signing in February belongs to the season that starts that year, a basketball one to the season under way.
    signedInFebruary2027: 2027,
    prospectId: (n: string) => `cfb-${n}`,
    // Football's match is the Sleeper id the daily classification stored on the prospect.
    prospect: (pro: string) => ({ sleeperId: pro }),
    identity: (pro: string) => ({ sleeperId: pro }),
    noMatch: 'no_nfl_player',
  },
  NBA: {
    college: { sport: 'NCAAB', draftStatus: 'drafted', devyEligible: false, draftYear: 2026 },
    undrafted: { draftStatus: 'nba_active', draftYear: null },
    signedInFebruary2027: 2026,
    prospectId: (n: string) => `espn:ncaab:${n}`,
    prospect: () => ({}),
    identity: (pro: string, n: string) => ({ rollingInsightsId: pro, espnId: n }),
    noMatch: 'no_nba_player',
  },
} as const

describe.runIf(enabled)('Campus to Canton promotions', () => {
  afterAll(async () => { await (await import('@/lib/prisma')).prisma.$disconnect() })

  it.each(['NFL', 'NBA'] as const)('%s: matched by the scheduled run, promoted by his manager, reversible by the commissioner', async (sport) => {
    const { prisma } = await import('@/lib/prisma')
    const { graduateHeldRights } = await import('@/lib/devy/graduationSweep')
    const { c2CRevokePromotion } = await import('@/lib/merged-devy-c2c/promotion/C2CPromotionService')
    const route = await import('@/app/api/leagues/[leagueId]/merged-devy-c2c/promotion/route')
    const S = SPORTS[sport]
    // The run covers every league, and this database (checked above to be the disposable one) keeps earlier tests' leagues.
    await prisma.devyRights.deleteMany({})
    const tag = randomUUID().slice(0, 8)
    // Numeric, unique to this run: ESPN ids and Sleeper ids are bare numbers.
    const base = Date.now() % 100_000_000
    const num = (n: number) => `${base}${sport === 'NFL' ? 1 : 2}${n}`
    const commish = `commish-${tag}`, ann = `ann-${tag}`, bob = `bob-${tag}`
    for (const id of [commish, ann, bob]) await prisma.appUser.create({ data: { id, username: id, email: `${id}@example.test`, updatedAt: new Date() } })

    const league = await prisma.league.create({ data: {
      userId: commish, platform: 'manual', platformLeagueId: `c2c-${tag}`, name: 'Campus Crew', sport, season: 2026,
      leagueType: 'c2c', leagueVariant: 'merged_devy_c2c', isDynasty: true, rosterSize: 3, updatedAt: new Date(),
    } })
    const leagueId = league.id
    await prisma.c2CLeagueConfig.create({ data: { leagueId, maxPromotionsPerYear: 2 } })

    // Three prospects on Ann's team: one the run can match, one it cannot, and one nobody drafted, held back by the yearly limit.
    const names = ['Reggie Miles', 'Omar Vance', 'Dante Cole']
    const people = names.map((name, i) => ({ name, college: S.prospectId(num(i)), n: num(i), pro: `${num(i)}7` }))
    const [reggie, omar, dante] = people
    const rosterOf = async (owner: string, pros: string[], college: typeof people) => {
      const season = await prisma.redraftSeason.findFirst({ where: { leagueId } }) ??
        await prisma.redraftSeason.create({ data: { leagueId, sport, season: 2026, status: 'active', totalWeeks: 17, playoffStartWeek: 15 } })
      const redraft = await prisma.redraftRoster.create({ data: { seasonId: season.id, leagueId, ownerId: owner, ownerName: owner } })
      await prisma.redraftRosterPlayer.createMany({ data: [
        ...pros.map((id) => ({ rosterId: redraft.id, playerId: id, playerName: id, position: 'BN', sport, slotType: 'bench' })),
        ...college.map((p) => ({ rosterId: redraft.id, playerId: p.college, playerName: p.name, position: 'WR', team: 'State', sport, slotType: 'devy' })),
      ] })
      const roster = await prisma.roster.create({ data: {
        leagueId, platformUserId: owner, redraftRosterId: redraft.id, updatedAt: new Date(),
        playerData: {
          players: [...pros, ...college.map((p) => p.college)], starters: pros.slice(0, 1), devy: college.map((p) => p.college),
          lineup_sections: { starters: pros.slice(0, 1).map((id) => ({ id })), bench: pros.slice(1).map((id) => ({ id })), ir: [], taxi: [], devy: college.map((p) => ({ id: p.college, name: p.name })) },
        },
      } })
      return roster
    }
    const annRoster = await rosterOf(ann, [`pro-a-${tag}`], people)
    const bobRoster = await rosterOf(bob, [`pro-b-${tag}`], [])
    await prisma.leagueTeam.create({ data: { leagueId, externalId: annRoster.id, ownerName: 'Ann', teamName: 'Ann Arbor', claimedByUserId: ann } })
    await prisma.leagueTeam.create({ data: { leagueId, externalId: bobRoster.id, ownerName: 'Bob', teamName: 'Bobcats', claimedByUserId: bob } })

    for (const p of people) {
      await prisma.devyPlayer.create({ data: {
        id: p.college, name: p.name, normalizedName: `${p.name.toLowerCase()} ${tag}`, position: 'WR', school: `State ${tag}`,
        ...S.college, ...(p === omar ? { draftYear: 2025 } : S.prospect(p.pro)), ...(p === dante ? S.undrafted : {}),
      } })
      await prisma.devyRights.create({ data: { leagueId, rosterId: annRoster.id, devyPlayerId: p.college, state: 'COLLEGE_ACTIVE', seasonYear: 2025 } })
      await prisma.playerIdentityMap.create({ data: {
        canonicalName: p.name, normalizedName: p.name.toLowerCase(), position: 'WR', currentTeam: 'DAL', sport,
        // Omar's pro row exists, but nothing carries the id that would tie him to it.
        ...S.identity(p.pro, p === omar ? `${p.n}99` : p.n),
      } })
    }

    // Everything below goes through the app: who is signed in, and one request at a time.
    const ctx = { params: Promise.resolve({ leagueId }) }
    const url = `http://localhost/api/leagues/${leagueId}/merged-devy-c2c/promotion`
    const as = async (user: string, method: 'GET' | 'POST' | 'PATCH', body?: object, query = '') => {
      h.user = user
      const res = await route[method](new NextRequest(url + query, { method, ...(body ? { body: JSON.stringify(body) } : {}) }), ctx)
      return { status: res.status, body: (await res.json()) as any }
    }
    const rosterIds = async (id: string) => ((await prisma.roster.findUniqueOrThrow({ where: { id } })).playerData as any)
    const seasonIds = async () => (await prisma.redraftRosterPlayer.findMany({ where: { rosterId: annRoster.redraftRosterId!, droppedAt: null } })).map((r) => r.playerId).sort()
    const rightOf = async (p: (typeof people)[number]) => prisma.devyRights.findFirstOrThrow({ where: { leagueId, devyPlayerId: p.college } })

    // The scheduled run: all three turned pro, two are matched, and Ann hears about those two.
    const now = new Date()
    const sweep = () => graduateHeldRights(sport, { now: new Date('2027-02-10T12:00:00Z'), deadlineAt: Date.now() + 60_000 })
    h.notices.length = 0
    const first = await sweep()
    expect(first).toMatchObject({ drafted: 3, linked: 2, promoted: 0, errors: [], complete: true, waiting: { [S.noMatch]: 1 } })
    const mine = () => h.notices.filter((n) => n.leagueId === leagueId)
    expect(mine().map((n) => [n.userIds[0], n.type, n.actionHref])).toEqual([
      [ann, 'devy_promotion_ready', `/league/${leagueId}?view=team`],
      [ann, 'devy_promotion_ready', `/league/${leagueId}?view=team`],
    ])
    expect(await sweep()).toMatchObject({ drafted: 0, linked: 0, errors: [] })
    expect(mine()).toHaveLength(2)
    expect(await rightOf(reggie)).toMatchObject({ state: 'PROMOTION_ELIGIBLE', promotedProPlayerId: reggie.pro })
    // Omar was drafted the year before: Dante, whom nobody drafted, does not take Omar's year.
    expect(await rightOf(omar)).toMatchObject({ state: 'DRAFTED_RIGHTS_HELD', promotedProPlayerId: null, seasonYear: 2025 })
    expect(await rightOf(dante)).toMatchObject({ state: 'PROMOTION_ELIGIBLE', promotedProPlayerId: dante.pro, seasonYear: S.signedInFebruary2027 })

    // What each person sees.
    const annSees = await as(ann, 'GET')
    expect(annSees.body).toMatchObject({ sport, commissioner: false })
    expect(annSees.body.eligible.map((e: any) => [e.college.name, e.pro?.name ?? null, e.pro?.team ?? null, e.mine])).toEqual([
      ['Reggie Miles', 'Reggie Miles', 'DAL', true], ['Omar Vance', null, null, true], ['Dante Cole', 'Dante Cole', 'DAL', true],
    ])
    expect((await as(bob, 'GET')).body.eligible).toEqual([])
    expect((await as(commish, 'GET')).body.eligible.map((e: any) => [e.teamName, e.mine])).toEqual([['Ann Arbor', false], ['Ann Arbor', false], ['Ann Arbor', false]])

    // A manager confirms the match and nothing else; another manager may do neither.
    const reggieRights = (await rightOf(reggie)).id
    const before = await rosterIds(annRoster.id)
    expect(await as(ann, 'POST', { rightsId: reggieRights, promotedProPlayerId: dante.pro })).toMatchObject({ status: 403, body: { code: 'not_matched' } })
    expect((await as(bob, 'POST', { rightsId: reggieRights, promotedProPlayerId: reggie.pro })).status).toBe(403)
    expect((await as(ann, 'POST', { rightsId: (await rightOf(omar)).id, promotedProPlayerId: omar.pro })).status).toBe(403)
    expect(await rosterIds(annRoster.id)).toEqual(before)

    // Promoted: his pro self is on the roster and the season roster, and his college self is on neither.
    expect((await as(ann, 'POST', { rightsId: reggieRights, promotedProPlayerId: reggie.pro })).status).toBe(200)
    const after = await rosterIds(annRoster.id)
    expect(after.players).toEqual([`pro-a-${tag}`, omar.college, dante.college, reggie.pro])
    expect(after.devy).toEqual([omar.college, dante.college])
    expect(after.lineup_sections.devy.map((p: any) => p.id)).toEqual([omar.college, dante.college])
    expect(await seasonIds()).toEqual([`pro-a-${tag}`, omar.college, dante.college, reggie.pro].sort())
    expect(await rightOf(reggie)).toMatchObject({ state: 'PROMOTED_TO_PRO', promotedProPlayerId: reggie.pro })

    // Only the commissioner chooses a match: by name, a player we know, on nobody's team.
    const omarRights = (await rightOf(omar)).id
    expect((await as(ann, 'GET', undefined, '?search=vance')).status).toBe(403)
    expect((await as(ann, 'PATCH', { rightsId: omarRights, proPlayerId: omar.pro })).status).toBe(403)
    expect((await as(commish, 'GET', undefined, '?search=OMAR%20van')).body.players).toContainEqual({ id: omar.pro, name: 'Omar Vance', position: 'WR', team: 'DAL' })
    expect((await as(commish, 'PATCH', { rightsId: omarRights, proPlayerId: 'typed-by-hand' })).status).toBe(400)
    expect((await as(commish, 'PATCH', { rightsId: omarRights, proPlayerId: reggie.pro })).body.error).toMatch(/already/)
    expect(await rightOf(omar)).toMatchObject({ state: 'DRAFTED_RIGHTS_HELD', promotedProPlayerId: null })
    expect((await as(commish, 'PATCH', { rightsId: omarRights, proPlayerId: omar.pro })).status).toBe(200)
    // The daily match leaves the commissioner's choice alone, and Ann is told about him now.
    expect(await sweep()).toMatchObject({ linked: 0, errors: [] })
    expect(await rightOf(omar)).toMatchObject({ state: 'PROMOTION_ELIGIBLE', promotedProPlayerId: omar.pro })
    expect(mine()).toHaveLength(3)

    // The second fills the roster; a full roster and then the yearly limit are said before anyone presses Promote.
    expect((await as(ann, 'POST', { rightsId: omarRights, promotedProPlayerId: omar.pro })).status).toBe(200)
    const danteRow = async () => (await as(ann, 'GET')).body.eligible.map((e: any) => [e.college.name, e.blocked])
    expect(await danteRow()).toEqual([['Dante Cole', 'full']])
    await prisma.league.update({ where: { id: leagueId }, data: { rosterSize: 10 } })
    // The season the route counts promotions in: last year's until April.
    const year = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1
    await prisma.devyRights.updateMany({ where: { leagueId, state: 'PROMOTED_TO_PRO' }, data: { promotedAt: new Date(year, 6, 1) } })
    expect(await danteRow()).toEqual([['Dante Cole', 'limit']])
    const danteRights = (await rightOf(dante)).id
    expect(await as(ann, 'POST', { rightsId: danteRights, promotedProPlayerId: dante.pro })).toMatchObject({ status: 400, body: { code: 'limit' } })

    // Reversed: his pro self is gone from both rosters and the college player is back on both, under his own name.
    expect(await c2CRevokePromotion({ leagueId, rightsId: reggieRights })).toEqual({ ok: true })
    const restored = await rosterIds(annRoster.id)
    expect(restored.players).not.toContain(reggie.pro)
    expect(restored.devy).toContain(reggie.college)
    expect(await seasonIds()).toEqual([`pro-a-${tag}`, dante.college, omar.pro, reggie.college].sort())
    expect(await prisma.redraftRosterPlayer.findFirst({ where: { rosterId: annRoster.redraftRosterId!, playerId: reggie.college, droppedAt: null } }))
      .toMatchObject({ playerName: 'Reggie Miles', position: 'WR' })

    // Traded to Bob, Dante is Bob's to promote: Bob sees him ready, and Ann no longer sees him or can press the button.
    const { applyTradeAssetsInTransaction } = await import('@/lib/league-trade-engine/tradeProcessor')
    const send = (fromRosterId: string, toRosterId: string, playerId: string) => prisma.$transaction((tx) => applyTradeAssetsInTransaction(tx, {
      leagueId, proposerRosterId: fromRosterId, receiverRosterId: toRosterId,
      assets: [{ fromRosterId, toRosterId, itemType: 'player', itemReference: playerId }],
    }), { timeout: 30_000 })
    const readyFor = async (user: string) => (await as(user, 'GET')).body.eligible.map((e: any) => e.college.name)
    // Bob held him once before. That right ran out, and it does not block this trade.
    await prisma.devyRights.create({ data: { leagueId, rosterId: bobRoster.id, devyPlayerId: dante.college, state: 'RIGHTS_EXPIRED', seasonYear: 2024 } })
    await send(annRoster.id, bobRoster.id, dante.college)
    expect(await prisma.devyRights.findMany({ where: { leagueId, devyPlayerId: dante.college } }))
      .toMatchObject([{ id: danteRights, rosterId: bobRoster.id, state: 'PROMOTION_ELIGIBLE', promotedProPlayerId: dante.pro }])
    expect(await readyFor(bob)).toEqual(['Dante Cole'])
    expect(await readyFor(ann)).toEqual(['Reggie Miles'])
    expect((await as(ann, 'POST', { rightsId: danteRights, promotedProPlayerId: dante.pro })).status).toBe(403)
    expect((await as(bob, 'POST', { rightsId: danteRights, promotedProPlayerId: dante.pro })).status).toBe(200)
    expect((await rosterIds(bobRoster.id)).players).toEqual([`pro-b-${tag}`, dante.pro])
    // Promoted, he is a pro: trading him leaves the record of who promoted him where it is.
    await send(bobRoster.id, annRoster.id, dante.pro)
    expect(await rightOf(dante)).toMatchObject({ rosterId: bobRoster.id, state: 'PROMOTED_TO_PRO' })
  })
})
