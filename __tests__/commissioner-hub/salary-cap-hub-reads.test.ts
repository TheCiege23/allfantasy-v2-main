/**
 * The Commissioner Hub's Salary Cap read (lib/commissioner-hub/salaryCapHubReads.ts): real cap maths
 * on the in-memory Prisma. Its numbers must agree with the over-the-cap alerts and with what the
 * renewal actually carries — a hub that projects one rollover while the renewal applies another is
 * the confident wrong answer this exists to avoid.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', async () => {
  const { inMemoryPrisma } = await import('../helpers/inMemoryPrisma')
  return { prisma: inMemoryPrisma.client, default: inMemoryPrisma.client }
})
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: vi.fn(async () => ({})) }))

import { inMemoryPrisma } from '../helpers/inMemoryPrisma'
import { loadSalaryCapHubHealth } from '@/lib/commissioner-hub/salaryCapHubReads'
import { overCapTeams } from '@/lib/commissioner-hub/salaryCapHubHealth'
import { syncOverCapAlerts } from '@/lib/salary-cap/capNotifications'
import { applySalaryCapRenewal } from '@/lib/salary-cap/SalaryCapOffseasonCalendar'

const p = inMemoryPrisma.client
const LEAGUE = 'cap-hub'
const YEAR = 2026

async function seed(opts: { lifecycleState?: string; franchiseTagEnabled?: boolean; rolloverEnabled?: boolean; offseasonPhaseEndsAt?: Date | null; withConfig?: boolean } = {}) {
  inMemoryPrisma.reset()
  await p.league.create({ data: {
    id: LEAGUE, name: 'Cap Hub', userId: 'u-commish', sport: 'NFL', season: YEAR, leagueType: 'salary_cap',
    platform: 'allfantasy', status: 'active', lifecycleState: opts.lifecycleState ?? 'in_season', leagueSize: 3,
    settings: { capStartYear: YEAR },
  } })
  if (opts.withConfig !== false) {
    await p.salaryCapLeagueConfig.create({ data: {
      id: 'cfg-h', leagueId: LEAGUE, mode: 'dynasty', startupCap: 100, capGrowthPercent: 0, contractMinYears: 1, contractMaxYears: 4,
      rookieContractYears: 3, minimumSalary: 1, deadMoneyEnabled: true, deadMoneyPercentPerYear: 25,
      rolloverEnabled: opts.rolloverEnabled ?? true, rolloverMax: 25, capFloorEnabled: false, capFloorAmount: null,
      extensionsEnabled: true, franchiseTagEnabled: opts.franchiseTagEnabled ?? true, rookieOptionEnabled: false,
      startupDraftType: 'auction', futureDraftType: 'snake', auctionHoldback: 0, weightedLotteryEnabled: false, compPickEnabled: false,
      offseasonPhase: null, offseasonPhaseEndsAt: opts.offseasonPhaseEndsAt ?? null,
    } })
  }
  const teams = [
    { id: 'r-a', owner: 'u-a', name: 'Aces' },
    { id: 'r-b', owner: 'u-b', name: 'Bandits' },
    { id: 'r-c', owner: 'u-c', name: null as string | null },
  ]
  for (const t of teams) {
    await p.redraftRoster.create({ data: { id: `rr-${t.id}`, seasonId: 's-1', leagueId: LEAGUE, ownerId: t.owner, ownerName: t.owner, teamName: t.name } })
    await p.roster.create({ data: { id: t.id, leagueId: LEAGUE, platformUserId: t.owner, managerUserId: null, redraftRosterId: `rr-${t.id}`, playerData: { players: [] } } })
  }
  // The third team has no redraft name; the hub falls back to its league team row.
  await p.leagueTeam.create({ data: { id: 'lt-c', leagueId: LEAGUE, externalId: 'c', platformUserId: 'u-c', teamName: 'Comets', ownerName: 'Cam' } })
  for (const userId of ['u-a', 'u-b', 'u-c']) await p.userProfile.create({ data: { userId } })
}

async function contract(id: string, rosterId: string, salary: number, yearSigned: number, yearsTotal: number) {
  await p.playerContract.create({ data: {
    id, leagueId: LEAGUE, configId: 'cfg-h', rosterId, playerId: `pid-${id}`, playerName: id,
    salary, yearsTotal, yearSigned, contractYear: 1, status: 'active', deadMoneyRemaining: null,
  } })
}

describe('loadSalaryCapHubHealth', () => {
  beforeEach(async () => {
    await seed()
    await contract('a1', 'r-a', 70, YEAR, 2)
    await contract('a2', 'r-a', 40, YEAR - 1, 2)          // ends 2026: Aces are at 110 of 100
    await contract('b1', 'r-b', 60, YEAR, 1)              // ends 2026
    await p.playerContract.create({ data: { id: 'b-cut', leagueId: LEAGUE, configId: 'cfg-h', rosterId: 'r-b', playerId: 'pid-cut',
      playerName: 'Cut', salary: 20, yearsTotal: 2, yearSigned: YEAR - 1, contractYear: 2, status: 'cut', deadMoneyRemaining: { [String(YEAR)]: 5 } } })
    await p.salaryCapTeamLedger.create({ data: { leagueId: LEAGUE, configId: 'cfg-h', rosterId: 'r-c', capYear: YEAR,
      totalCapHit: 0, deadMoneyHit: 0, rolloverUsed: 10, capSpace: 110 } })
  })

  it('gives each team its cap, commitments, dead money, space and expiring contracts, most over first', async () => {
    const cap = await loadSalaryCapHubHealth(LEAGUE)
    expect(cap).not.toBeNull()
    expect(cap!.capYear).toBe(YEAR)
    expect(cap!.baseCap).toBe(100)
    expect(cap!.teams.map((t) => [t.teamName, t.cap, t.committed, t.deadMoney, t.space, t.expiring, t.expiringSalary])).toEqual([
      ['Aces', 100, 110, 0, -10, 1, 40],
      ['Bandits', 100, 60, 5, 35, 1, 60],
      ['Comets', 110, 0, 0, 110, 0, 0],      // rollover already in its cap
    ])
    expect(cap!.capHref).toBe(`/league/${LEAGUE}?tab=cap_dashboard`)
    expect(cap!.contractsHref).toBe(`/league/${LEAGUE}?tab=cap_contracts`)
  })

  it('names the same over-the-cap teams the alerts do', async () => {
    const cap = await loadSalaryCapHubHealth(LEAGUE)
    const alerts = await syncOverCapAlerts(LEAGUE)
    expect(overCapTeams(cap!).map((t) => t.rosterId)).toEqual(['r-a'])
    expect(alerts.alerted).toBe(1)
    const logged = inMemoryPrisma.table('salaryCapEventLog').map((e) => (e.metadata as { rosterId: string }).rosterId)
    expect(logged).toEqual(['r-a'])
  })

  it('projects exactly the rollover the renewal then applies', async () => {
    const cap = await loadSalaryCapHubHealth(LEAGUE)
    const projected = Object.fromEntries(cap!.teams.map((t) => [t.rosterId, t.projectedRollover]))
    expect(projected).toEqual({ 'r-a': 0, 'r-b': 25, 'r-c': 25 })
    const summary = await p.$transaction((tx: unknown) => applySalaryCapRenewal(tx as never, LEAGUE, YEAR, YEAR + 1))
    const applied = Object.fromEntries(cap!.teams.map((t) => [t.rosterId, summary!.rollover.find((r: { rosterId: string }) => r.rosterId === t.rosterId)?.amount ?? 0]))
    expect(applied).toEqual(projected)
  })

  it('reports no rollover projection when rollover is off', async () => {
    await p.salaryCapLeagueConfig.update({ where: { leagueId: LEAGUE }, data: { rolloverEnabled: false } })
    const cap = await loadSalaryCapHubHealth(LEAGUE)
    expect(cap!.rollover.enabled).toBe(false)
    expect(cap!.teams.every((t) => t.projectedRollover === null)).toBe(true)
  })
})

describe('the tag window', () => {
  it('is closed mid-season and the season is not over', async () => {
    await seed({ lifecycleState: 'in_season' })
    const cap = await loadSalaryCapHubHealth(LEAGUE)
    expect(cap!.window).toEqual({ tagOpen: false, tagEnabled: true, extensionsEnabled: true, seasonOver: false, endsAt: null })
  })

  it('opens once the season is over, with the end date the commissioner set', async () => {
    const endsAt = new Date(Date.now() + 3 * 86_400_000)
    await seed({ lifecycleState: 'offseason', offseasonPhaseEndsAt: endsAt })
    const cap = await loadSalaryCapHubHealth(LEAGUE)
    expect(cap!.window).toMatchObject({ tagOpen: true, seasonOver: true, endsAt: endsAt.toISOString() })
  })

  it('stays closed with the tag switched off, while still knowing the season is over', async () => {
    await seed({ lifecycleState: 'offseason', franchiseTagEnabled: false })
    const cap = await loadSalaryCapHubHealth(LEAGUE)
    expect(cap!.window).toMatchObject({ tagOpen: false, tagEnabled: false, seasonOver: true })
  })

  it('stays closed after the end date has passed', async () => {
    await seed({ lifecycleState: 'offseason', offseasonPhaseEndsAt: new Date(Date.now() - 60_000) })
    const cap = await loadSalaryCapHubHealth(LEAGUE)
    expect(cap!.window).toMatchObject({ tagOpen: false, seasonOver: true })
  })
})

it('returns nothing for a league with no stored cap', async () => {
  await seed({ withConfig: false })
  expect(await loadSalaryCapHubHealth(LEAGUE)).toBeNull()
  expect(await loadSalaryCapHubHealth('no-such-league')).toBeNull()
})
