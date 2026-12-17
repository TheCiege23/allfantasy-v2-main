// @vitest-environment node
/** Restricted free agency on PostgreSQL: money, players and picks move together, once, or not at all. */
import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/prisma'
import { applyCut } from '@/lib/salary-cap/DeadMoneyService'
import { applyExtension } from '@/lib/salary-cap/ExtensionService'
import { applyFranchiseTag } from '@/lib/salary-cap/FranchiseTagService'
import { applySalaryCapRenewal } from '@/lib/salary-cap/SalaryCapOffseasonCalendar'
import { settleTradeContracts } from '@/lib/salary-cap/TradeContractSettlement'
import { answerTenderOffer, cancelTenderOffer, countOpenTenderOffers, matchDeadline, offerOnTender, placeTender, settleDueTenderOffers,
  withdrawTender } from '@/lib/salary-cap/TenderService'

const state = vi.hoisted(() => ({ enabled: process.env.RUN_SALARY_CAP_RECOVERY_DB === '1', failAfterEvent: false }))
vi.mock('@/lib/prisma', async () => {
  if (!state.enabled) return { prisma: {} }
  const target = new URL(process.env.DATABASE_URL ?? 'http://invalid')
  if (target.protocol !== 'postgresql:' || target.hostname !== '127.0.0.1'
    || target.pathname !== '/salary_cap_qa' || target.search || target.hash) {
    throw new Error('Use a disposable loopback PostgreSQL database named salary_cap_qa')
  }
  const { PrismaClient } = await import('@prisma/client')
  const db = new PrismaClient({ datasourceUrl: target.href })
  return { prisma: db.$extends({ query: { salaryCapEventLog: {
    async create({ args, query }) {
      const event = await query(args)
      if (state.failAfterEvent) throw new Error('Injected failure after event insert')
      return event
    },
  } } }) }
})

describe.skipIf(!state.enabled)('restricted free agency on PostgreSQL', () => {
  const season = 2031
  const next = season + 1
  const tenantId = randomUUID()
  const [commissioner, owner, bidder, third] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
  let leagueId: string, configId: string, home: string, away: string, other: string, contractId: string
  const now = new Date('2032-02-01T17:00:00Z')
  const late = new Date('2032-02-10T17:00:00Z')

  const sign = (playerId: string, salary: number, yearsTotal: number, team: string) => prisma.playerContract.create({ data: {
    leagueId, configId, rosterId: team, playerId, playerName: playerId, salary, yearsTotal, yearSigned: season, position: 'WR', source: 'startup_auction' } })
  const tender = async () => {
    expect(await placeTender(leagueId, contractId, owner, now)).toEqual({ ok: true })
    return prisma.salaryCapTender.findFirstOrThrow({ where: { leagueId } })
  }
  const offer = (tenderId: string, extra: Record<string, unknown> = {}, by = bidder) =>
    offerOnTender(leagueId, { tenderId, rosterId: away, salary: 30, years: 3, ...extra }, by, now)
  const live = () => prisma.playerContract.findMany({ where: { leagueId, yearSigned: next }, orderBy: { id: 'asc' } })
  const players = async (id: string) => ((await prisma.roster.findUniqueOrThrow({ where: { id } })).playerData as { players: string[] }).players
  const space = async (rosterId: string, capYear: number) =>
    (await prisma.salaryCapTeamLedger.findFirst({ where: { configId, rosterId, capYear } }))?.capSpace
  const events = async () => (await prisma.salaryCapEventLog.findMany({ where: { leagueId }, orderBy: { createdAt: 'asc' } })).map(e => e.eventType)
  const snapshot = () => Promise.all([
    prisma.playerContract.findMany({ where: { leagueId }, orderBy: { id: 'asc' } }), prisma.salaryCapTender.findMany({ where: { leagueId } }),
    prisma.salaryCapTeamLedger.findMany({ where: { leagueId }, orderBy: [{ capYear: 'asc' }, { rosterId: 'asc' }] }),
    prisma.futureDraftPick.findMany({ where: { leagueId } }), prisma.roster.findMany({ where: { leagueId }, orderBy: { id: 'asc' } }), events(),
  ])
  const trade = (playerId: string, from: string, to: string) => prisma.$transaction(tx =>
    settleTradeContracts(tx, leagueId, [from, to], [{ playerId, fromRosterId: from, toRosterId: to }]), { isolationLevel: 'Serializable' })

  beforeAll(async () => {
    await prisma.tenant.create({ data: { id: tenantId, slug: tenantId, name: 'Tender QA' } })
    await prisma.appUser.createMany({ data: [commissioner, owner, bidder, third].map(id => ({ id, username: 'rf' + id.slice(0, 16) })) })
  })
  beforeEach(async () => {
    ;[leagueId, home, away, other] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
    await prisma.league.create({ data: { id: leagueId, tenantId, userId: commissioner, platform: 'manual', platformLeagueId: leagueId,
      leagueType: 'salary_cap', isDynasty: true, season, sport: 'NFL', settings: { capStartYear: season } } })
    await prisma.roster.createMany({ data: [
      { id: home, leagueId, platformUserId: owner, playerData: { players: ['star', 'mate'] } },
      { id: away, leagueId, platformUserId: bidder, playerData: { players: ['rival'] } },
      { id: other, leagueId, platformUserId: third, playerData: { players: [] } },
    ] })
    configId = (await prisma.salaryCapLeagueConfig.create({ data: { leagueId, startupCap: 100, minimumSalary: 1, capGrowthPercent: 0,
      offseasonPhase: 'tag', restrictedFreeAgencyEnabled: true, franchiseTagEnabled: true } })).id
    contractId = (await sign('star', 20, 1, home)).id
    await sign('mate', 60, 3, home)
    await sign('rival', 50, 2, away)
  })
  afterEach(async () => {
    state.failAfterEvent = false
    await prisma.futureDraftPick.deleteMany({ where: { leagueId } })
    await prisma.salaryCapLeagueConfig.deleteMany({ where: { leagueId } })
    await prisma.roster.deleteMany({ where: { leagueId } })
    await prisma.league.deleteMany({ where: { id: leagueId } })
  })
  afterAll(async () => {
    await prisma.appUser.deleteMany({ where: { id: { in: [commissioner, owner, bidder, third] } } })
    await prisma.tenant.deleteMany({ where: { id: tenantId } })
    await prisma.$disconnect()
  })

  it('tenders once at this season’s salary plus the raise, and holds that space next season', async () => {
    const results = await Promise.all([placeTender(leagueId, contractId, owner, now), placeTender(leagueId, contractId, owner, now)])
    expect(results.filter(r => r.ok)).toHaveLength(1)
    expect((await live()).map(c => [c.rosterId, c.salary, c.yearsTotal, c.status, c.source])).toEqual([[home, 22, 1, 'tagged', 'rfa_tender']])
    expect(await space(home, next)).toBe(100 - 60 - 22)
    expect(await prisma.salaryCapTender.count({ where: { leagueId } })).toBe(1)
    // The same player cannot also be tagged or extended.
    expect((await applyFranchiseTag(leagueId, contractId, owner)).ok).toBe(false)
    expect((await applyExtension(leagueId, contractId, 1, 24, owner)).ok).toBe(false)
  })

  it('refuses a stranger, a longer contract, a closed window, a switched-off league and a tender over next season’s cap', async () => {
    expect((await placeTender(leagueId, contractId, bidder, now)).status).toBe(403)
    const long = await prisma.playerContract.findFirstOrThrow({ where: { leagueId, playerId: 'mate' } })
    expect((await placeTender(leagueId, long.id, owner, now)).ok).toBe(false)
    const rules = (data: Record<string, unknown>) => prisma.salaryCapLeagueConfig.update({ where: { leagueId }, data })
    await rules({ offseasonPhaseEndsAt: new Date(now.getTime() - 1) })
    expect((await placeTender(leagueId, contractId, owner, now)).error).toMatch(/window is closed/)
    await rules({ offseasonPhaseEndsAt: null, restrictedFreeAgencyEnabled: false })
    expect((await placeTender(leagueId, contractId, owner, now)).error).toMatch(/does not use/)
    await rules({ restrictedFreeAgencyEnabled: true, tenderRaisePercent: 101 })
    expect((await placeTender(leagueId, contractId, owner, now)).error).toBe('That is $1 over the 2032 cap')
    expect(await events()).toEqual([])
  })

  it('withdraws before an offer, freeing the space, and the player can be tendered again', async () => {
    const { id } = await tender()
    expect((await withdrawTender(leagueId, id, bidder, now)).status).toBe(403)
    expect(await withdrawTender(leagueId, id, owner, now)).toEqual({ ok: true })
    expect((await live()).map(c => c.status)).toEqual(['expired'])
    expect(await space(home, next)).toBe(40)
    expect(await placeTender(leagueId, contractId, owner, now)).toEqual({ ok: true })
    expect(await space(home, next)).toBe(18)
  })

  it('refuses an offer that is too low, too long, from the owner, over the cap in any season, or without a pick', async () => {
    const { id } = await tender()
    expect((await offer(id, { salary: 22 })).error).toMatch(/above \$22/)
    expect((await offer(id, { salary: 30.5 })).ok).toBe(false)
    expect((await offer(id, { years: 9 })).error).toMatch(/Contract length/)
    expect((await offer(id, { rosterId: home }, owner)).error).toMatch(/already yours/)
    expect((await offer(id, { rosterId: home })).status).toBe(403)
    expect((await offer(id, { salary: 51 })).error).toBe('That is $1 over the 2032 cap')
    // The rival's other contract ends after 2032, so only a later commitment breaks the cap.
    await sign('anchor', 45, 4, away)
    await prisma.playerContract.updateMany({ where: { leagueId, playerId: 'rival' }, data: { salary: 5 } })
    await prisma.playerContract.create({ data: { leagueId, configId, rosterId: away, playerId: 'later', salary: 40, yearsTotal: 1, yearSigned: 2033, status: 'option_exercised', source: 'rookie_option' } })
    expect((await offer(id, { salary: 40, years: 1 })).ok).toBe(true)
    expect((await cancelTenderOffer(leagueId, id, commissioner, now)).ok).toBe(true)
    expect((await offer(id, { salary: 40, years: 2 })).error).toBe('That is $25 over the 2033 cap')
    await prisma.futureDraftPick.create({ data: { leagueId, pickSeason: next, round: 1, originalRosterId: away, currentOwnerId: other, traded: true } })
    expect((await offer(id, { years: 1 })).error).toMatch(/free 2032 round 1 pick/)
    expect((await prisma.salaryCapTender.findUniqueOrThrow({ where: { id } })).status).toBe('open')
  })

  it('takes one of two simultaneous offers, and a second team waits', async () => {
    const { id } = await tender()
    const results = await Promise.all([offer(id), offer(id, { rosterId: other, salary: 40 }, third)])
    expect(results.filter(r => r.ok)).toHaveLength(1)
    expect((await offer(id, { rosterId: other, salary: 60, years: 1 }, third)).status).toBe(409)
    expect((await withdrawTender(leagueId, id, owner, now)).ok).toBe(false)
    expect((await events()).filter(e => e === 'rfa_offer')).toHaveLength(1)
  })

  it('promises each pick and each dollar to one offer at a time', async () => {
    const first = await tender()
    const extra = await sign('second', 5, 1, home)
    await prisma.playerContract.updateMany({ where: { leagueId, playerId: 'mate' }, data: { salary: 20 } })
    expect((await placeTender(leagueId, extra.id, owner, now)).ok).toBe(true)
    const second = await prisma.salaryCapTender.findFirstOrThrow({ where: { leagueId, playerId: 'second' } })
    expect((await offer(first.id)).ok).toBe(true)
    expect((await offer(second.id, { salary: 10 })).error).toMatch(/free 2032 round 1 pick/)
    await prisma.salaryCapTender.update({ where: { id: second.id }, data: { compensationRound: 0 } })
    expect((await offer(second.id, { salary: 21 })).error).toBe('That is $1 over the 2032 cap')
    expect((await offer(second.id, { salary: 20, years: 1 })).ok).toBe(true)
  })

  it('lets only the owner match, keeps the player and the pick, and starts an ordinary contract at renewal', async () => {
    const { id } = await tender()
    const made = await offer(id)
    expect(made.notice).toMatchObject({ kind: 'offered', ownerRosterId: home, offerRosterId: away, salary: 30, years: 3, pickLabel: '2032 round 1 pick' })
    expect((await answerTenderOffer(leagueId, id, true, bidder, now)).status).toBe(403)
    const results = await Promise.all([answerTenderOffer(leagueId, id, true, owner, now), answerTenderOffer(leagueId, id, true, owner, now)])
    expect(results.filter(r => r.ok)).toHaveLength(1)
    expect((await live()).map(c => [c.rosterId, c.salary, c.yearsTotal])).toEqual([[home, 30, 3]])
    expect([await space(home, next), await space(home, 2034)]).toEqual([10, 70])
    expect(await prisma.futureDraftPick.count({ where: { leagueId } })).toBe(0)
    await prisma.$transaction(tx => applySalaryCapRenewal(tx, leagueId, season, next), { isolationLevel: 'Serializable' })
    expect((await live()).map(c => [c.status, c.franchiseTagAt, c.source])).toEqual([['active', null, 'rfa_offer']])
    expect(await players(home)).toEqual(['star', 'mate'])
  })

  it('refuses to match past the cap and leaves the offer standing', async () => {
    const { id } = await tender()
    await offer(id, { salary: 45, years: 1 })
    const before = await snapshot()
    expect((await answerTenderOffer(leagueId, id, true, owner, now)).error).toBe('That is $5 over the 2032 cap')
    expect(await snapshot()).toEqual(before)
  })

  it('moves the player, the new contract and the pick together when the owner declines', async () => {
    const { id } = await tender()
    await offer(id)
    const result = await answerTenderOffer(leagueId, id, false, owner, now)
    expect(result.notice?.kind).toBe('moved')
    expect([await players(home), await players(away)]).toEqual([['mate'], ['rival', 'star']])
    expect((await live()).map(c => [c.rosterId, c.salary, c.yearsTotal])).toEqual([[away, 30, 3]])
    expect([await space(home, next), await space(away, next), await space(away, 2034)]).toEqual([40, 20, 70])
    expect(await prisma.futureDraftPick.findMany({ where: { leagueId }, select: { pickSeason: true, round: true, originalRosterId: true, currentOwnerId: true } }))
      .toEqual([{ pickSeason: next, round: 1, originalRosterId: away, currentOwnerId: home }])
    expect((await answerTenderOffer(leagueId, id, false, owner, now)).ok).toBe(false)

    await prisma.$transaction(tx => applySalaryCapRenewal(tx, leagueId, season, next), { isolationLevel: 'Serializable' })
    expect([await players(home), await players(away)]).toEqual([['mate'], ['rival', 'star']])
    expect((await live()).map(c => [c.rosterId, c.status])).toEqual([[away, 'active']])
  })

  it('rolls every part back on a late failure, then settles exactly once', async () => {
    const { id } = await tender()
    await offer(id)
    const before = await snapshot()
    state.failAfterEvent = true
    await expect(answerTenderOffer(leagueId, id, false, owner, now)).rejects.toThrow('Injected failure')
    state.failAfterEvent = false
    expect(await snapshot()).toEqual(before)
    const runs = await Promise.all([settleDueTenderOffers(leagueId, late), settleDueTenderOffers(leagueId, late)])
    expect(runs.flatMap(r => r.notices)).toHaveLength(1)
    const after = await snapshot()
    expect(await settleDueTenderOffers(leagueId, late)).toEqual({ notices: [], failed: 0 })
    expect(await snapshot()).toEqual(after)
    expect((await events()).filter(e => e === 'rfa_moved')).toHaveLength(1)
  })

  it('closes matching at 11:59 PM Eastern on the last day, and waits until then', async () => {
    const deadline = matchDeadline(3, now)
    expect(deadline.toISOString()).toBe('2032-02-05T04:59:00.000Z')
    const { id } = await tender()
    await offer(id)
    expect(await settleDueTenderOffers(leagueId, new Date(deadline.getTime() - 1))).toEqual({ notices: [], failed: 0 })
    expect((await answerTenderOffer(leagueId, id, true, owner, deadline)).error).toMatch(/has passed/)
    expect((await settleDueTenderOffers(leagueId, deadline)).notices.map(n => n.kind)).toEqual(['moved'])
  })

  it('cancels the offer, not the tender, when the offering team can no longer pay or no longer holds the pick', async () => {
    const { id } = await tender()
    await offer(id)
    const extra = await sign('splurge', 30, 2, away)
    expect((await settleDueTenderOffers(leagueId, late)).notices.map(n => n.kind)).toEqual(['offer_void'])
    expect(await players(home)).toContain('star')
    await prisma.playerContract.delete({ where: { id: extra.id } })
    expect((await offer(id)).ok).toBe(true)
    await prisma.futureDraftPick.create({ data: { leagueId, pickSeason: next, round: 1, originalRosterId: away, currentOwnerId: other, traded: true } })
    expect((await answerTenderOffer(leagueId, id, false, owner, now)).notice?.kind).toBe('offer_void')
    expect((await live()).map(c => [c.rosterId, c.salary, c.yearsTotal])).toEqual([[home, 22, 1]])
    expect((await prisma.salaryCapTender.findUniqueOrThrow({ where: { id } })).offerPickRef).toBeNull()
  })

  it('gives the right to match to whoever trades for the player', async () => {
    const { id } = await tender()
    await offer(id)
    await trade('star', home, other)
    await prisma.roster.update({ where: { id: home }, data: { playerData: { players: ['mate'] } } })
    await prisma.roster.update({ where: { id: other }, data: { playerData: { players: ['star'] } } })
    expect((await answerTenderOffer(leagueId, id, true, owner, now)).status).toBe(403)
    expect((await answerTenderOffer(leagueId, id, true, third, now)).ok).toBe(true)
    expect((await live()).map(c => [c.rosterId, c.salary])).toEqual([[other, 30]])
  })

  it('ends with the player when they are cut, and never moves them afterwards', async () => {
    const { id } = await tender()
    await offer(id)
    expect((await applyCut(leagueId, contractId, season, owner)).ok).toBe(true)
    expect((await answerTenderOffer(leagueId, id, true, owner, now)).error).toMatch(/no longer tendered/)
    expect(await settleDueTenderOffers(leagueId, late)).toEqual({ notices: [], failed: 0 })
    expect((await prisma.salaryCapTender.findUniqueOrThrow({ where: { id } })).status).toBe('closed')
    expect(await players(away)).toEqual(['rival'])
  })

  it('blocks renewal while an offer can be matched, and settles a past-due one inside it', async () => {
    const { id } = await tender()
    await offer(id)
    const real = new Date()
    await prisma.salaryCapTender.update({ where: { id }, data: { matchDeadline: new Date(real.getTime() + 86_400_000) } })
    const renew = () => prisma.$transaction(tx => applySalaryCapRenewal(tx, leagueId, season, next), { isolationLevel: 'Serializable' })
    expect(await countOpenTenderOffers(leagueId)).toBe(1)
    const before = await snapshot()
    await expect(renew()).rejects.toThrow(/waiting for an answer/)
    expect(await snapshot()).toEqual(before)
    await prisma.salaryCapTender.update({ where: { id }, data: { matchDeadline: new Date(real.getTime() - 1000) } })
    await renew()
    expect(await players(away)).toEqual(['rival', 'star'])
    expect((await live()).map(c => [c.rosterId, c.status, c.salary])).toEqual([[away, 'active', 30]])
  })

  it('keeps an unclaimed player on the tender for one season', async () => {
    const { id } = await tender()
    await prisma.$transaction(tx => applySalaryCapRenewal(tx, leagueId, season, next), { isolationLevel: 'Serializable' })
    expect(await players(home)).toEqual(['star', 'mate'])
    expect((await live()).map(c => [c.status, c.salary, c.franchiseTagAt])).toEqual([['active', 22, null]])
    expect((await prisma.salaryCapTender.findUniqueOrThrow({ where: { id } })).status).toBe('signed')
  })

  it('needs no pick when the league turns compensation off', async () => {
    await prisma.salaryCapLeagueConfig.update({ where: { leagueId }, data: { tenderCompensationRound: 0 } })
    const { id } = await tender()
    expect((await offer(id)).notice?.pickLabel).toBeNull()
    await answerTenderOffer(leagueId, id, false, owner, now)
    expect(await prisma.futureDraftPick.count({ where: { leagueId } })).toBe(0)
    expect(await players(away)).toEqual(['rival', 'star'])
  })

  it('leaves cancelling to the commissioner', async () => {
    const { id } = await tender()
    await offer(id)
    expect((await cancelTenderOffer(leagueId, id, bidder, now)).status).toBe(403)
    expect((await cancelTenderOffer(leagueId, id, commissioner, now)).notice?.kind).toBe('offer_void')
    expect((await offer(id, { rosterId: other, salary: 40 }, third)).ok).toBe(true)
  })
})
