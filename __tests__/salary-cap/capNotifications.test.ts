/**
 * Salary Cap notifications (lib/salary-cap/capNotifications.ts): over the cap / back under, contracts
 * ending once the season is over, the tag window closing, and the new cap year after renewal. Real
 * cap maths on the in-memory Prisma; only the dispatcher is a double, so nothing is sent.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', async () => {
  const { inMemoryPrisma } = await import('../helpers/inMemoryPrisma')
  return { prisma: inMemoryPrisma.client, default: inMemoryPrisma.client }
})
const dispatch = vi.hoisted(() => vi.fn(async () => ({ requested: 1, suppressed: 0, delivered: 1, failed: 0 })))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: dispatch }))

import { inMemoryPrisma } from '../helpers/inMemoryPrisma'
import {
  CAP_EVENT,
  notifySalaryCapRenewal,
  notifySeasonEndContracts,
  notifyTender,
  runSalaryCapNotificationSweep,
  syncOverCapAlerts,
} from '@/lib/salary-cap/capNotifications'
import { applySalaryCapRenewal } from '@/lib/salary-cap/SalaryCapOffseasonCalendar'

const p = inMemoryPrisma.client
const LEAGUE = 'cap-league'
const YEAR = 2026

type Call = { userIds: string[]; type: string; title: string; body: string; actionHref: string; severity: string; category: string; dedupePrefix: string }
const calls = () => (dispatch.mock.calls as unknown as Array<[Call]>).map(([c]) => c)
const ofType = (type: string) => calls().filter((c) => c.type === type)

async function seed(opts: { lifecycleState?: string; franchiseTagEnabled?: boolean; extensionsEnabled?: boolean; offseasonPhaseEndsAt?: Date | null; offseasonPhase?: string | null } = {}) {
  inMemoryPrisma.reset()
  await p.league.create({ data: {
    id: LEAGUE, name: 'Cap League', userId: 'u-commish', sport: 'NFL', season: YEAR, leagueType: 'salary_cap',
    platform: 'allfantasy', status: 'active', lifecycleState: opts.lifecycleState ?? 'in_season', leagueSize: 3,
    settings: { capStartYear: YEAR },
  } })
  await p.salaryCapLeagueConfig.create({ data: {
    id: 'cfg-1', leagueId: LEAGUE, mode: 'dynasty', startupCap: 100, capGrowthPercent: 0, contractMinYears: 1, contractMaxYears: 4,
    rookieContractYears: 3, minimumSalary: 1, deadMoneyEnabled: true, deadMoneyPercentPerYear: 25, rolloverEnabled: true,
    rolloverMax: 25, capFloorEnabled: false, capFloorAmount: null, extensionsEnabled: opts.extensionsEnabled ?? true,
    franchiseTagEnabled: opts.franchiseTagEnabled ?? true, rookieOptionEnabled: false, startupDraftType: 'auction',
    futureDraftType: 'snake', auctionHoldback: 0, weightedLotteryEnabled: false, compPickEnabled: false,
    offseasonPhase: opts.offseasonPhase ?? null, offseasonPhaseEndsAt: opts.offseasonPhaseEndsAt ?? null,
  } })
  // Three teams: two run by AllFantasy managers, one an unclaimed imported team (a provider id, no account).
  const teams = [
    { id: 'r-a', owner: 'u-a', name: 'Aces' },
    { id: 'r-b', owner: 'u-b', name: 'Bandits' },
    { id: 'r-x', owner: 'sleeper:99', name: 'Imported' },
  ]
  for (const t of teams) {
    await p.redraftRoster.create({ data: { id: `rr-${t.id}`, seasonId: 's-1', leagueId: LEAGUE, ownerId: t.owner, ownerName: t.name, teamName: t.name } })
    await p.roster.create({ data: { id: t.id, leagueId: LEAGUE, platformUserId: t.owner, managerUserId: null, redraftRosterId: `rr-${t.id}`, playerData: { players: [] } } })
  }
  for (const userId of ['u-a', 'u-b', 'u-commish']) await p.userProfile.create({ data: { userId } })
  dispatch.mockClear()
}

let contractSeq = 0
async function contract(rosterId: string, salary: number, yearSigned: number, yearsTotal: number, name = `P${++contractSeq}`) {
  return p.playerContract.create({ data: {
    id: `c-${name}`, leagueId: LEAGUE, configId: 'cfg-1', rosterId, playerId: `pid-${name}`, playerName: name,
    salary, yearsTotal, yearSigned, contractYear: 1, status: 'active', deadMoneyRemaining: null,
  } })
}

describe('over the cap / back under', () => {
  beforeEach(async () => { await seed() })

  it('tells a manager once when their team goes over, and once when it is back under', async () => {
    await contract('r-a', 70, YEAR, 2, 'Star')
    await contract('r-a', 40, YEAR, 2, 'Vet')        // 110 against a 100 cap
    await contract('r-b', 60, YEAR, 2)                // under

    expect(await syncOverCapAlerts(LEAGUE)).toEqual({ alerted: 1, cleared: 0 })
    const [over] = ofType('salary_cap_over_cap')
    expect(over.userIds).toEqual(['u-a'])
    expect(over.title).toBe(`Over the ${YEAR} salary cap`)
    expect(over.body).toMatch(/Aces is \$10 over the 2026 cap\. Moves that add salary are refused/)
    expect(over.severity).toBe('high')
    expect(over.category).toBe('league_announcements')
    expect(over.actionHref).toBe(`/league/${LEAGUE}?tab=cap_dashboard`)

    // The daily run and every later cap action call this again: no repeat while nothing changed.
    expect(await syncOverCapAlerts(LEAGUE)).toEqual({ alerted: 0, cleared: 0 })
    expect(ofType('salary_cap_over_cap')).toHaveLength(1)

    await p.playerContract.update({ where: { id: 'c-Vet' }, data: { status: 'cut', deadMoneyRemaining: { [String(YEAR)]: 10 } } })
    expect(await syncOverCapAlerts(LEAGUE)).toEqual({ alerted: 0, cleared: 1 })
    const [under] = ofType('salary_cap_back_under')
    expect(under.userIds).toEqual(['u-a'])
    expect(under.body).toMatch(/Aces is back under the 2026 cap/)

    // Over again later: a new alert, with its own dedupe key.
    await contract('r-a', 30, YEAR, 1, 'Signing')
    expect(await syncOverCapAlerts(LEAGUE)).toEqual({ alerted: 1, cleared: 0 })
    const overs = ofType('salary_cap_over_cap')
    expect(overs).toHaveLength(2)
    expect(overs[0]!.dedupePrefix).not.toBe(overs[1]!.dedupePrefix)
  })

  it('counts dead money and rollover the way the cap screens do', async () => {
    await contract('r-b', 95, YEAR, 1)
    await p.playerContract.create({ data: { id: 'c-dead', leagueId: LEAGUE, configId: 'cfg-1', rosterId: 'r-b', playerId: 'pid-dead',
      playerName: 'Gone', salary: 20, yearsTotal: 2, yearSigned: YEAR - 1, contractYear: 2, status: 'cut', deadMoneyRemaining: { [String(YEAR)]: 10 } } })
    await p.salaryCapTeamLedger.create({ data: { leagueId: LEAGUE, configId: 'cfg-1', rosterId: 'r-b', capYear: YEAR,
      totalCapHit: 0, deadMoneyHit: 0, rolloverUsed: 10, capSpace: 0 } })
    // 95 + 10 dead money = 105 against 100 + 10 rollover: under.
    expect(await syncOverCapAlerts(LEAGUE)).toEqual({ alerted: 0, cleared: 0 })
    await p.salaryCapTeamLedger.updateMany({ where: { rosterId: 'r-b' }, data: { rolloverUsed: 0 } })
    expect(await syncOverCapAlerts(LEAGUE)).toEqual({ alerted: 1, cleared: 0 })
    expect(ofType('salary_cap_over_cap')[0]!.body).toMatch(/\$5 over/)
  })

  it('skips a team with no AllFantasy account (an unclaimed imported team)', async () => {
    await contract('r-x', 150, YEAR, 1)
    expect(await syncOverCapAlerts(LEAGUE)).toEqual({ alerted: 0, cleared: 0 })
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('never fails the caller when sending fails', async () => {
    await contract('r-a', 150, YEAR, 1)
    dispatch.mockRejectedValueOnce(new Error('push down'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    await expect(syncOverCapAlerts(LEAGUE)).resolves.toEqual({ alerted: 1, cleared: 0 })
    warn.mockRestore()
  })
})

describe('contracts ending, once the season is over', () => {
  it('keeps the expiry reminder available for late imports even after tags close', async () => {
    await seed({ lifecycleState: 'offseason', offseasonPhaseEndsAt: new Date('2027-02-01T00:00:00Z') })
    const now = new Date('2027-02-02T00:00:00Z')
    expect(await notifySeasonEndContracts(LEAGUE, now)).toEqual({ expiring: 0, closing: 0 })
    expect(inMemoryPrisma.table('salaryCapEventLog')).toHaveLength(0)
    await p.salaryCapEventLog.create({ data: { leagueId: LEAGUE, configId: 'cfg-1', eventType: CAP_EVENT.expiring,
      metadata: { capYear: YEAR, contracts: 0 } } })
    await contract('r-a', 30, YEAR, 1, 'Ending')
    expect(await notifySeasonEndContracts(LEAGUE, now)).toEqual({ expiring: 1, closing: 0 })
    expect(ofType('salary_cap_contracts_expiring')[0]!.body).not.toContain('franchise-tag')
  })

  it('says nothing while the season is still being played', async () => {
    await seed({ lifecycleState: 'in_season' })
    await contract('r-a', 20, YEAR - 1, 2)
    expect(await notifySeasonEndContracts(LEAGUE)).toEqual({ expiring: 0, closing: 0 })
    expect(dispatch).not.toHaveBeenCalled()
  })

  it('tells each manager which contracts end, how to keep them, and only once a season', async () => {
    await seed({ lifecycleState: 'offseason' })
    await contract('r-a', 30, YEAR - 1, 2, 'Ending')     // final season is 2026
    await contract('r-a', 12, YEAR, 1, 'OneYear')        // also ends 2026
    await contract('r-a', 50, YEAR, 3, 'Keeper')         // runs to 2028
    await contract('r-b', 40, YEAR, 2)                   // runs to 2027: Bandits hear nothing
    expect(await notifySeasonEndContracts(LEAGUE)).toEqual({ expiring: 1, closing: 0 })
    const [note] = ofType('salary_cap_contracts_expiring')
    expect(note.userIds).toEqual(['u-a'])
    expect(note.title).toBe('2 contracts end this season')
    expect(note.body).toBe('Ending after 2026: Ending ($30), OneYear ($12). You can franchise-tag one or extend them before the league renews.')
    expect(note.actionHref).toBe(`/league/${LEAGUE}?tab=cap_contracts`)

    expect(await notifySeasonEndContracts(LEAGUE)).toEqual({ expiring: 0, closing: 0 })
    expect(ofType('salary_cap_contracts_expiring')).toHaveLength(1)
    expect(inMemoryPrisma.table('salaryCapEventLog').filter((e) => e.eventType === CAP_EVENT.expiring)).toHaveLength(1)
  })

  it('does not offer a tag or an extension the league has switched off', async () => {
    await seed({ lifecycleState: 'offseason', franchiseTagEnabled: false, extensionsEnabled: false })
    await contract('r-a', 30, YEAR - 1, 2, 'Ending')
    await notifySeasonEndContracts(LEAGUE)
    expect(ofType('salary_cap_contracts_expiring')[0]!.body).toBe('Ending after 2026: Ending ($30). They leave your roster when the league renews.')
  })

  it('reminds managers in the last two days of a tag window the commissioner gave an end date', async () => {
    const now = new Date('2027-02-10T15:00:00Z')
    await seed({ lifecycleState: 'offseason', offseasonPhase: 'tag', offseasonPhaseEndsAt: new Date('2027-02-11T23:00:00Z') })
    await contract('r-a', 30, YEAR - 1, 2, 'Ending')
    expect(await notifySeasonEndContracts(LEAGUE, now)).toEqual({ expiring: 1, closing: 1 })
    const [closing] = ofType('salary_cap_tag_window_closing')
    expect(closing.userIds).toEqual(['u-a'])
    expect(closing.body).toMatch(/^The tag window closes Thursday, Feb 11, 6:00 PM EST\. Still ending after 2026: Ending \(\$30\)\./)
    expect((await notifySeasonEndContracts(LEAGUE, now)).closing).toBe(0)
  })
})

describe('the new cap year', () => {
  it('renewal reports what expired and what rollover added; managers hear it together', async () => {
    await seed({ lifecycleState: 'offseason' })
    await contract('r-a', 30, YEAR - 1, 2, 'Ending')     // expires into 2027
    await contract('r-a', 40, YEAR, 3, 'Stays')          // 2026–2028; final season 2028
    await contract('r-b', 50, YEAR, 2, 'LastYear')       // 2026–2027; its final season is 2027
    await p.roster.update({ where: { id: 'r-a' }, data: { playerData: { players: ['pid-Ending', 'pid-Stays'] } } })

    const summary = await p.$transaction((tx: unknown) => applySalaryCapRenewal(tx as never, LEAGUE, YEAR, YEAR + 1))
    expect(summary).toMatchObject({ leagueId: LEAGUE, closingYear: YEAR, nextYear: YEAR + 1 })
    expect(summary!.expired).toEqual([{ rosterId: 'r-a', playerId: 'pid-Ending', playerName: 'Ending', salary: 30 }])
    // Aces used 70 of 100 in 2026 (30 unused, capped at 25); Bandits 50 (capped at 25); Imported 0 used.
    expect(summary!.rollover).toEqual(expect.arrayContaining([{ rosterId: 'r-a', amount: 25 }, { rosterId: 'r-b', amount: 25 }]))

    await p.league.update({ where: { id: LEAGUE }, data: { season: YEAR + 1 } })
    const sent = await notifySalaryCapRenewal(summary!)
    expect(sent.notified).toBe(2)
    const byUser = new Map(ofType('salary_cap_new_cap_year').map((c) => [c.userIds[0], c]))
    expect(byUser.get('u-a')!.title).toBe('The 2027 cap year has started')
    expect(byUser.get('u-a')!.body).toBe('Expired: Ending ($30). Rollover added $25 to your 2027 cap.')
    expect(byUser.get('u-b')!.body).toBe('Rollover added $25 to your 2027 cap. In their final season: LastYear ($50).')
    expect(byUser.has('sleeper:99')).toBe(false)
  })
})

describe('the daily sweep', () => {
  it('runs both checks for every cap league and counts what it sent', async () => {
    await seed({ lifecycleState: 'offseason' })
    await contract('r-a', 120, YEAR, 1, 'Big')
    const tally = await runSalaryCapNotificationSweep()
    expect(tally).toEqual({ leagues: 1, overCap: 1, cleared: 0, expiring: 1, closing: 0, tenders: 0, failed: 0 })
    expect(await runSalaryCapNotificationSweep()).toEqual({ leagues: 1, overCap: 0, cleared: 0, expiring: 0, closing: 0, tenders: 0, failed: 0 })
  })
})

describe('restricted free agent offers', () => {
  beforeEach(async () => { await seed({ lifecycleState: 'offseason' }) })
  const notice = { tenderId: 't-1', ownerRosterId: 'r-a', offerRosterId: 'r-b', playerName: 'Star', salary: 30, years: 2,
    matchDeadline: new Date('2027-02-05T04:59:00Z'), pickLabel: '2027 round 1 pick' }

  it('asks the owner to match, with the price, the deadline and what they get instead', async () => {
    await notifyTender(LEAGUE, { ...notice, kind: 'offered' })
    const [call] = calls()
    expect(call).toMatchObject({ userIds: ['u-a'], severity: 'high', title: 'Offer for Star' })
    expect(call.body).toMatch(/Bandits offered \$30 a season for 2 seasons\. Match by Feb 4, 11:59 PM EST to keep Star\. If you do not, you receive their 2027 round 1 pick\./)
    expect(call.actionHref).toContain('cap_contracts')
  })

  it('tells the team that lost out, or both teams when the player moves or the offer falls through', async () => {
    const told = async (kind: 'matched' | 'moved' | 'offer_void') => {
      dispatch.mockClear()
      await notifyTender(LEAGUE, { ...notice, kind })
      return calls().map(c => c.userIds[0])
    }
    expect(await told('matched')).toEqual(['u-b'])
    expect(await told('moved')).toEqual(['u-a', 'u-b'])
    expect(await told('offer_void')).toEqual(['u-b', 'u-a'])
  })

  it('never mentions a pick in a league that asks for none', async () => {
    await notifyTender(LEAGUE, { ...notice, kind: 'moved', pickLabel: null })
    for (const call of calls()) expect(call.body).not.toMatch(/pick/i)
  })
})
