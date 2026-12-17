import { isRosterManagedBy } from '@/lib/league/rosterManager'
import type { Prisma } from '@prisma/client'
import { isCommissioner } from '@/lib/commissioner/permissions'
import { getSalaryCapConfig } from './SalaryCapLeagueConfig'

export class ContractMutationRefused extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409 = 400) {
    super(message); this.name = 'ContractMutationRefused'
  }
}
export type ContractMutationResult = { ok: boolean; error?: string; status?: number }

/** PostgreSQL may abort either writer in a serializable race. Never report the loser as a success. */
export function contractMutationFailure(error: unknown): ContractMutationResult {
  if (error instanceof ContractMutationRefused) return { ok: false, error: error.message, status: error.status }
  if (error && typeof error === 'object' && 'code' in error && error.code === 'P2034') {
    return { ok: false, status: 409, error: 'Contract changed. Refresh and try again.' }
  }
  throw error
}

/** Membership permits viewing a league. Modifying a contract requires its owner or head commissioner. */
export async function requireOwnedSalaryContract(
  tx: Prisma.TransactionClient, leagueId: string, contractId: string, actorUserId: string,
) {
  if (!actorUserId) throw new ContractMutationRefused('Forbidden', 403)
  const config = await getSalaryCapConfig(leagueId, tx)
  if (!config?.configId) throw new ContractMutationRefused('Salary cap rules are not available', 404)
  const contract = await tx.playerContract.findFirst({ where: { id: contractId, leagueId, configId: config.configId } })
  if (!contract) throw new ContractMutationRefused('Contract not found', 404)
  if (!await canManageSalaryRoster(tx, leagueId, contract.rosterId, actorUserId)) {
    throw new ContractMutationRefused('Only the contract owner or commissioner may change this contract', 403)
  }
  return { config, contract }
}

export async function canManageSalaryRoster(
  tx: Prisma.TransactionClient, leagueId: string, rosterId: string, actorUserId: string,
) {
  if (!actorUserId) return false
  if (await isCommissioner(leagueId, actorUserId, tx)) return true
  const [roster, claimedTeams] = await Promise.all([
    tx.roster.findFirst({ where: { id: rosterId, leagueId },
      select: { id: true, leagueId: true, platformUserId: true, managerUserId: true, playerData: true } }),
    tx.leagueTeam.findMany({ where: { leagueId, claimedByUserId: actorUserId, role: { not: 'viewer' } },
      select: { id: true, leagueId: true, externalId: true, platformUserId: true, claimedByUserId: true, role: true } }),
  ])
  const currentRoster = roster?.id === rosterId && roster.leagueId === leagueId ? roster : null
  const sourceManagerId = currentRoster?.playerData && typeof currentRoster.playerData === 'object'
    && !Array.isArray(currentRoster.playerData)
    ? (currentRoster.playerData as Record<string, unknown>).source_manager_id : undefined
  return isRosterManagedBy(currentRoster, actorUserId) || claimedTeams.some(team =>
    team.leagueId === leagueId && team.claimedByUserId === actorUserId && team.role !== 'viewer'
    && (team.id === rosterId || team.externalId === rosterId
      || (typeof sourceManagerId === 'string' && sourceManagerId === team.platformUserId)))
}

/** Next season's row written by a franchise tag or a rookie option. It follows the player until the season starts. */
export const SCHEDULED_STATUSES = ['tagged', 'option_exercised']
export function hasScheduledSeason(
  contract: { yearSigned: number; yearsTotal: number; status: string; franchiseTagAt?: Date | null; optionExercisedAt?: Date | null }, capYear: number,
) {
  return contract.yearSigned + contract.yearsTotal - 1 === capYear && !SCHEDULED_STATUSES.includes(contract.status)
    && !!(contract.franchiseTagAt || contract.optionExercisedAt)
}

/** Guard the write itself so a contract moved or changed since authorization cannot be overwritten. */
export function ownedContractVersion(contract: Prisma.PlayerContractGetPayload<{}>) {
  return { id: contract.id, leagueId: contract.leagueId, configId: contract.configId,
    rosterId: contract.rosterId, updatedAt: contract.updatedAt, status: contract.status }
}
