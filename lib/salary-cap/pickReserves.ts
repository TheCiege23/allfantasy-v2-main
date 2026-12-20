import { getSalaryCapConfig } from './SalaryCapLeagueConfig'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'
import type { Prisma } from '@prisma/client'
import type { SalaryCapConfig } from './types'
import { rookiePrice } from './financialPolicy'
import { getEffectiveCap, getTotalCapHitForRoster } from './CapCalculationService'

type Move = { from: string; to: string; year: number; round: number; originalRosterId?: string }
export async function pickReserves(db: Prisma.TransactionClient, config: SalaryCapConfig, ids: string[], moves: Move[] = []) {
  const { leagueId } = config
  const year = config.season ?? new Date().getFullYear()
  const [picks, dynasty, teams] = await Promise.all([
    db.futureDraftPick.findMany({ where: { leagueId, status: 'active', usedInDraftSessionId: null,
      currentOwnerId: { in: ids }, pickSeason: { gte: year } }, select: { id: true, round: true, pickSeason: true, originalRosterId: true, currentOwnerId: true } }),
    db.dynastyLeagueConfig.findUnique({ where: { leagueId }, select: { rookieDraftRounds: true } }),
    db.roster.count({ where: { leagueId } }),
  ])
  const rounds = dynasty?.rookieDraftRounds ?? 4
  const used = new Set<string>()
  const transfers = new Map<string,string>()
  for (const move of moves) {
    const eligible = picks.filter(p => !used.has(p.id) && p.currentOwnerId === move.from && p.pickSeason === move.year &&
      p.round === move.round && (!move.originalRosterId || p.originalRosterId === move.originalRosterId))
    if (!eligible.length) throw new Error('Unknown or already spent draft pick.')
    used.add(eligible[0].id)
    transfers.set(eligible[0].id, move.to)
  }
  const costs = new Map<string, { year: number; rosterId: string; amount: number; before: number }>()
  for (const pick of picks) {
    if (!teams || pick.round < 1 || pick.round > rounds || pick.pickSeason > year + 50) throw new Error('Check the rookie pick calendar.')
    const terms = config.futureDraftType === 'auction'
      ? { salary: Math.max(1,config.minimumSalary), years: config.contractMinYears }
      : rookiePrice(config, getEffectiveCap(config, pick.pickSeason, 0), (pick.round - 1) * teams + 1, teams, rounds)
    const owner = transfers.get(pick.id) ?? pick.currentOwnerId
    for (let y = pick.pickSeason; y < pick.pickSeason + terms.years; y++) {
      for (const rosterId of new Set([owner, pick.currentOwnerId])) {
        const key = rosterId + ':' + y
        const item = costs.get(key) ?? { rosterId, year: y, amount: 0, before: 0 }
        if (rosterId === owner) item.amount += terms.salary
        if (rosterId === pick.currentOwnerId) item.before += terms.salary
        costs.set(key, item)
      }
    }
  }
  return [...costs.values()]
}

export async function reserveQuote(db: Prisma.TransactionClient, config: SalaryCapConfig, rosterId: string) {
  const rows = await pickReserves(db, config, [rosterId])
  const first = rows.sort((a,b) => a.year - b.year)[0]
  if (!first) return null
  const { year, amount } = first
  const room = await committedRoom(db,config,rosterId,year)
  return { year, amount, available: room - amount, auction: config.futureDraftType === 'auction' }
}

export async function committedRoom(db: Prisma.TransactionClient, config: SalaryCapConfig, rosterId: string, capYear: number) {
  const hit = await getTotalCapHitForRoster(config,rosterId,capYear,db)
  const credit = await db.salaryCapTeamLedger.findUnique({
    where: { configId_rosterId_capYear: { configId: config.configId, rosterId, capYear } }, select: { rolloverUsed: true },
  })
  return getEffectiveCap(config, capYear, credit?.rolloverUsed ?? 0) - hit.totalCapHit - hit.deadMoneyHit
}

export async function checkReservedRoom(db: Prisma.TransactionClient, config: SalaryCapConfig, ids: string[]) {
  for (const row of await pickReserves(db, config, ids)) {
    if (await committedRoom(db,config,row.rosterId,row.year) < row.amount)
      throw new Error('Insufficient salary cap space after rookie reserves in ' + row.year)
  }
}

export async function assertCapReady(db: Prisma.TransactionClient, leagueId: string, year: number) {
  const config = await getSalaryCapConfig(leagueId, db)
  if (!config?.configId || config.season !== year) throw new Error('Renew the salary cap before activating this season.')
  const teams = await db.roster.findMany({ where: { leagueId }, select: { id: true, playerData: true,
    redraftRoster: { select: { players: { where: { droppedAt: null }, select: { playerId: true } } } } } })
  const contracts = await db.playerContract.findMany({ where: { leagueId, configId: config.configId,
    status: { in: ['active','tagged','option_exercised'] }, yearSigned: { lte: year } },
    select: { rosterId: true, playerId: true, yearSigned: true, yearsTotal: true } })
  const owned = new Map<string,string>()
  for (const contract of contracts) {
    if (contract.yearSigned + contract.yearsTotal <= year) continue
    if (owned.has(contract.playerId)) throw new Error('Duplicate salary contract. Resolve ownership before activation.')
    owned.set(contract.playerId, contract.rosterId)
  }
  for (const team of teams) {
    const retained = [...getRosterPlayerIds(team.playerData), ...(team.redraftRoster?.players.map(p => p.playerId) ?? [])]
    if (retained.some(id => owned.get(id) !== team.id))
      throw new Error('Every retained player must have a matching contract before activation.')
    const room = await committedRoom(db,config,team.id,year)
    const hit = config.capFloorEnabled ? await getTotalCapHitForRoster(config,team.id,year,db) : null
    if (room < 0 || (hit && hit.totalCapHit + hit.deadMoneyHit < (config.capFloorAmount ?? 0)))
      throw new Error('Resolve the salary cap or floor for team ' + team.id + ' before activation.')
  }
}
