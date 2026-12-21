import { getSalaryCapConfig } from './SalaryCapLeagueConfig'
import { getRosterPlayerIds } from '@/lib/waiver-wire/roster-utils'
import type { Prisma } from '@prisma/client'
import type { SalaryCapConfig } from './types'
import { loadRookieContractTerms } from './RookieContractService'
import { slotForOverall, reversalRoundFrom } from '@/lib/draft-order/pickOrder'
import { getEffectiveCap, getTotalCapHitForRoster } from './CapCalculationService'

type Move = { from: string; to: string; year: number; round: number; originalRosterId?: string }
export async function pickReserves(db: Prisma.TransactionClient, config: SalaryCapConfig, ids: string[], moves: Move[] = []) {
  const { leagueId } = config
  const year = config.season ?? new Date().getFullYear()
  const [picks, dynasty, teams, room] = await Promise.all([
    db.futureDraftPick.findMany({ where: { leagueId, status: 'active', usedInDraftSessionId: null,
      currentOwnerId: { in: ids }, pickSeason: { gte: year } }, select: { id: true, round: true, pickSeason: true, originalRosterId: true, currentOwnerId: true } }),
    db.dynastyLeagueConfig.findUnique({ where: { leagueId }, select: { rookieDraftRounds: true } }),
    db.roster.count({ where: { leagueId } }),
    db.draftSession.findFirst({ where: { leagueId, draftModeLabel: 'rookie', status: { in: ['pre_draft','in_progress','paused'] } },
      select: { draftType: true, slotOrder: true, tradedPicks: true, rounds: true, teamCount: true, thirdRoundReversal: true,
        reversalRound: true, picks: { select: { overall: true, rosterId: true } } } }),
  ])
  const rounds = dynasty?.rookieDraftRounds ?? 4
  const inventory = room ? picks.filter(p => p.pickSeason !== year) : picks
  const prices = inventory.length && config.futureDraftType !== 'auction'
    ? await loadRookieContractTerms(leagueId, rounds, true, db) : null
  const used = new Set<string>()
  const transfers = new Map<string,string>()
  for (const move of moves) {
    const eligible = inventory.filter(p => !used.has(p.id) && p.currentOwnerId === move.from && p.pickSeason === move.year &&
      p.round === move.round && (!move.originalRosterId || p.originalRosterId === move.originalRosterId))
    if (eligible.length !== 1) throw new Error('Unknown, ambiguous or already spent draft pick.')
    used.add(eligible[0].id)
    transfers.set(eligible[0].id, move.to)
  }
  const costs = new Map<string, { year: number; rosterId: string; amount: number; before: number }>()
  function charge(pick: { pickSeason: number; currentOwnerId: string }, owner: string, terms: { salary: number; years: number }) {
    if (!Number.isSafeInteger(terms.salary) || terms.salary < config.minimumSalary || !Number.isSafeInteger(terms.years) ||
        terms.years < config.contractMinYears || terms.years > config.contractMaxYears) throw new Error('Invalid rookie price or term.')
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
  const minimumBid = { salary: Math.max(1, config.minimumSalary), years: config.contractMinYears }
  for (const pick of inventory) {
    if (!teams || pick.round < 1 || pick.round > rounds || pick.pickSeason > year + 50) throw new Error('Check the rookie pick calendar.')
    const terms = config.futureDraftType === 'auction' ? minimumBid
      : prices?.termsFor((pick.round - 1) * prices.teamCount + 1, pick.pickSeason)
    if (!terms) throw new Error('Missing rookie scale.')
    charge(pick, transfers.get(pick.id) ?? pick.currentOwnerId, terms)
  }
  if (room) {
    const seats = room.slotOrder as unknown as { slot: number; rosterId: string }[]
    const trades = (room.tradedPicks ?? []) as unknown as { round: number; originalRosterId: string; newRosterId: string }[]
    if (!Array.isArray(seats) || seats.length !== room.teamCount || !Array.isArray(trades))
      throw new Error('Check the rookie draft order.')
    const add = (id: string, terms: typeof minimumBid) => {
      if (ids.includes(id)) charge({ pickSeason: year, currentOwnerId: id }, id, terms)
    }
    if (room.draftType === 'auction') {
      for (const seat of seats) {
        const filled = room.picks.filter(p => p.rosterId === seat.rosterId).length
        for (let i = filled; i < room.rounds; i++) add(seat.rosterId, minimumBid)
      }
    } else {
      const scale = await loadRookieContractTerms(leagueId, room.rounds, true, db)
      if (!scale) throw new Error('Missing rookie scale.')
      const signed = new Set(room.picks.map(p => p.overall))
      const spec = { snake: room.draftType === 'snake', reversalRound: reversalRoundFrom(room) }
      for (let i = 1; i <= room.teamCount * room.rounds; i++) {
        if (signed.has(i)) continue
        const slot = slotForOverall(i, room.teamCount, spec)
        const id = seats.find(s => s.slot === slot)?.rosterId
        if (!id) throw new Error('Missing rookie slot owner.')
        const trade = trades.find(t => t.round === Math.ceil(i / room.teamCount) && t.originalRosterId === id)
        add(trade?.newRosterId ?? id, scale.termsFor(i, year))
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
