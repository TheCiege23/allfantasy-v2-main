/**
 * Commissioner charges and credits against one team's cap. Each is a salary-free released row in the contract book, so
 * every cap total, trade check and projection already counts it. Nothing is edited or deleted: undoing one expires the
 * row and writes a second event. Callers must check commissioner access first; the actor is recorded, not judged, here.
 */
import { prisma } from '@/lib/prisma'
import { getOrCreateLedger } from './CapCalculationService'
import { ContractMutationRefused, contractMutationFailure, type ContractMutationResult } from './ContractMutationGuard'
import { CAP_ADJUSTMENT_SOURCE, capAdjustmentPlayerId, isCapAdjustment } from './contractTerms'
import { getSalaryCapConfig } from './SalaryCapLeagueConfig'

export const CAP_ADJUSTMENT_EVENT = 'cap_adjustment'
export const CAP_ADJUSTMENT_REVERSED_EVENT = 'cap_adjustment_reversed'
/** How far ahead a charge can be booked: the five seasons managers see. */
const MAX_YEARS_AHEAD = 4
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type CapAdjustmentInput = {
  /** Chosen by the caller once per form, so a retried or double-tapped save books one charge. */
  requestId: unknown
  rosterId: unknown
  /** Whole dollars. Positive uses cap space; negative gives it back. */
  amount: unknown
  capYear: unknown
  reason: unknown
}

async function capRules(tx: Parameters<typeof getSalaryCapConfig>[1], leagueId: string) {
  const config = await getSalaryCapConfig(leagueId, tx)
  if (!config?.configId) throw new ContractMutationRefused('Salary cap rules are not available', 404)
  return { config, season: config.season ?? new Date().getFullYear() }
}

export async function addCapAdjustment(leagueId: string, input: CapAdjustmentInput, actorUserId: string): Promise<ContractMutationResult> {
  const { requestId, rosterId, amount, capYear } = input
  const reason = typeof input.reason === 'string' ? input.reason.trim() : ''
  try {
    if (typeof requestId !== 'string' || !UUID.test(requestId)) throw new ContractMutationRefused('Reload the page and try again')
    if (typeof rosterId !== 'string' || !rosterId) throw new ContractMutationRefused('Choose a team')
    if (reason.length < 3 || reason.length > 200) throw new ContractMutationRefused('Give a reason of 3 to 200 characters')
    return await prisma.$transaction(async tx => {
      const { config, season } = await capRules(tx, leagueId)
      if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount === 0 || Math.abs(amount) > config.startupCap) {
        throw new ContractMutationRefused(`Enter a whole-dollar amount up to $${config.startupCap}`)
      }
      if (typeof capYear !== 'number' || !Number.isInteger(capYear) || capYear < season || capYear > season + MAX_YEARS_AHEAD) {
        throw new ContractMutationRefused(`Choose a season from ${season} to ${season + MAX_YEARS_AHEAD}`)
      }
      const metadata = { reason, by: actorUserId, amount, capYear }
      const existing = await tx.playerContract.findUnique({ where: { id: requestId } })
      if (existing) {
        const saved = existing.metadata as Partial<typeof metadata> | null
        if (existing.leagueId === leagueId && existing.source === CAP_ADJUSTMENT_SOURCE && existing.rosterId === rosterId
          && saved?.amount === amount && saved.capYear === capYear) return { ok: true }
        throw new ContractMutationRefused('That change was already saved. Reload the page.', 409)
      }
      if (!await tx.roster.findFirst({ where: { id: rosterId, leagueId }, select: { id: true } })) {
        throw new ContractMutationRefused('That team is not in this league', 404)
      }
      await tx.playerContract.create({ data: {
        id: requestId, leagueId, configId: config.configId, rosterId, playerId: capAdjustmentPlayerId(requestId),
        playerName: amount > 0 ? 'Commissioner charge' : 'Commissioner credit', salary: 0, yearsTotal: 1, yearSigned: capYear,
        status: 'cut', source: CAP_ADJUSTMENT_SOURCE, cutAt: new Date(), deadMoneyRemaining: { [capYear]: amount }, metadata,
      } })
      const ledger = await getOrCreateLedger(config, rosterId, capYear, tx)
      if (amount > 0 && ledger.capSpace < 0) throw new ContractMutationRefused('This charge exceeds the team cap.')
      await tx.salaryCapEventLog.create({ data: { leagueId, configId: config.configId, eventType: CAP_ADJUSTMENT_EVENT,
        metadata: { ...metadata, adjustmentId: requestId, rosterId } } })
      return { ok: true }
    }, { isolationLevel: 'Serializable', timeout: 20_000 })
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'P2002') {
      return { ok: false, status: 409, error: 'That change was already saved. Reload the page.' }
    }
    return contractMutationFailure(error)
  }
}

export async function reverseCapAdjustment(leagueId: string, adjustmentId: unknown, actorUserId: string): Promise<ContractMutationResult> {
  try {
    if (typeof adjustmentId !== 'string' || !UUID.test(adjustmentId)) throw new ContractMutationRefused('Choose a change to undo')
    return await prisma.$transaction(async tx => {
      const { config, season } = await capRules(tx, leagueId)
      const row = await tx.playerContract.findFirst({ where: { id: adjustmentId, leagueId, configId: config.configId, source: CAP_ADJUSTMENT_SOURCE } })
      if (!row || !isCapAdjustment(row.playerId)) throw new ContractMutationRefused('That change was not found', 404)
      if (row.status === 'expired') return { ok: true }
      // A closed season already decided what rolled over, so its books stay as they were.
      if (row.yearSigned < season) throw new ContractMutationRefused(`The ${row.yearSigned} season is closed`, 409)
      const changed = await tx.playerContract.updateMany({ where: { id: row.id, status: 'cut', updatedAt: row.updatedAt }, data: { status: 'expired' } })
      if (changed.count !== 1) throw new ContractMutationRefused('That change was updated. Refresh and try again.', 409)
      const ledger = await getOrCreateLedger(config, row.rosterId, row.yearSigned, tx)
      const charge = (row.deadMoneyRemaining as Record<string,number> | null)?.[row.yearSigned] ?? 0
      if (charge < 0 && ledger.capSpace < 0) throw new ContractMutationRefused('Removing this credit would exceed the team cap.')
      await tx.salaryCapEventLog.create({ data: { leagueId, configId: config.configId, eventType: CAP_ADJUSTMENT_REVERSED_EVENT,
        metadata: { adjustmentId: row.id, rosterId: row.rosterId, capYear: row.yearSigned, by: actorUserId } } })
      return { ok: true }
    }, { isolationLevel: 'Serializable', timeout: 20_000 })
  } catch (error) {
    return contractMutationFailure(error)
  }
}
