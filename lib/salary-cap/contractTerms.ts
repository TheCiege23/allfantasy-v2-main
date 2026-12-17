/**
 * The optional contract rules a commissioner can turn on (Salary Cap S3). Pure and client-safe: the bid screens
 * show the number the settlement writes, because both come from here.
 *
 * Every rule's default is what the league did before it existed, so a league that never opens the editor is unchanged.
 */
import type { SalaryCapConfig } from './types'

export const DEFAULT_PRACTICE_SQUAD_CAP_PERCENT = 100
export const DEFAULT_DEAD_MONEY_CURRENT_PERCENT = 100
export const DEFAULT_PRACTICE_SQUAD_DEAD_PERCENT = 25
const MAX_DISCOUNT = 90

type BidRules = Pick<SalaryCapConfig, 'minimumSalary' | 'bidDiscountPercentPerYear'>
type TermRules = Pick<SalaryCapConfig, 'contractMinYears' | 'contractMaxYears'>

/** Percent off the winning bid for a contract this long. At 8% a year: 8, 16, 24, 32. A one-year deal never gets one. */
export function bidDiscountPercent(rules: Pick<BidRules, 'bidDiscountPercentPerYear'>, years: number): number {
  return Math.min(MAX_DISCOUNT, Math.max(0, (rules.bidDiscountPercentPerYear ?? 0) * (years - 1)))
}

/** The salary a winning bid signs for. Bids compete on the full bid; length only lowers the salary. */
export function salaryForBid(rules: BidRules, bid: number, years: number): number {
  const discounted = Math.ceil((bid * (100 - bidDiscountPercent(rules, years))) / 100 - 1e-9)
  return Math.max(rules.minimumSalary, discounted)
}

/** Contract lengths a manager may offer, shortest first. */
export function contractYearChoices(rules: TermRules): number[] {
  return Array.from({ length: Math.max(0, rules.contractMaxYears - rules.contractMinYears + 1) }, (_, i) => rules.contractMinYears + i)
}

/** The term a startup auction sale signs for when the bidder did not choose one. */
export function defaultAuctionYears(rules: TermRules & Pick<SalaryCapConfig, 'rookieContractYears'>): number {
  return Math.max(rules.contractMinYears, Math.min(rules.rookieContractYears, rules.contractMaxYears))
}

/** The years a manager asked for, or the league's fallback when they did not choose. Null when out of range. */
export function resolveContractYears(rules: TermRules, requested: number | null | undefined, fallback: number): number | null {
  if (requested == null) return fallback
  return contractYearChoices(rules).includes(requested) ? requested : null
}

/** Reads the years out of a request body or a claim's metadata. `undefined` = not chosen; `NaN` = not a whole number,
 * which `resolveContractYears` refuses rather than quietly replacing with the default. */
export function readContractYears(source: unknown): number | undefined {
  const value = source && typeof source === 'object' ? (source as Record<string, unknown>).contractYears : undefined
  if (value == null || value === '') return undefined
  return Number.isSafeInteger(Number(value)) ? Number(value) : NaN
}

/** What an auction sale took from the winner's budget: the signed salary in a Salary Cap startup, else the bid. */
export function auctionPickCost(pick: { amount?: number | null; pickMetadata?: unknown }): number {
  const receipt = (pick.pickMetadata as { salaryCap?: { salary?: unknown } } | null | undefined)?.salaryCap
  const cost = typeof receipt?.salary === 'number' ? receipt.salary : pick.amount
  return typeof cost === 'number' && cost > 0 ? cost : 0
}

/** Commissioner charges and credits live in the contract book as salary-free released rows, so every cap total already
 * includes them. This prefix is what separates one from a player. */
const CAP_ADJUSTMENT_PREFIX = 'cap-adjustment:'
export const CAP_ADJUSTMENT_SOURCE = 'commissioner_adjustment'
export function capAdjustmentPlayerId(id: string): string {
  return CAP_ADJUSTMENT_PREFIX + id
}
export function isCapAdjustment(playerId: string): boolean {
  return playerId.startsWith(CAP_ADJUSTMENT_PREFIX)
}

/** True once the commissioner's extension deadline has passed. No deadline = open until the league renews. */
export function isExtensionDeadlinePast(config: Pick<SalaryCapConfig, 'extensionWindowEndsAt'>, now = new Date()): boolean {
  return !!config.extensionWindowEndsAt && config.extensionWindowEndsAt.getTime() <= now.getTime()
}

/** Contract sources a tender writes: the tender itself, then an offer that was matched or that moved the player. */
export const TENDER_SOURCE = 'rfa_tender'
export const TENDER_OFFER_SOURCE = 'rfa_offer'

type TenderConfig = Pick<SalaryCapConfig, 'restrictedFreeAgencyEnabled' | 'tenderRaisePercent' | 'tenderCompensationRound' | 'tenderMatchDays'>

/** Restricted free agency with every default filled in. Off unless the commissioner turns it on. */
export function tenderRules(config: TenderConfig) {
  return { enabled: config.restrictedFreeAgencyEnabled === true, raisePercent: config.tenderRaisePercent ?? 10,
    compensationRound: config.tenderCompensationRound ?? 1, matchDays: config.tenderMatchDays ?? 3 }
}

/** The same rules under their stored names, for the screens that show and edit them. */
export function tenderConfigFields(config: TenderConfig) {
  const rules = tenderRules(config)
  return { restrictedFreeAgencyEnabled: rules.enabled, tenderRaisePercent: rules.raisePercent,
    tenderCompensationRound: rules.compensationRound, tenderMatchDays: rules.matchDays }
}

/** Next season's salary for a tendered player: this season's plus the league's raise, rounded up. */
export function tenderPrice(config: TenderConfig & Pick<SalaryCapConfig, 'minimumSalary'>, salary: number): number {
  return Math.max(config.minimumSalary, Math.ceil(salary * (1 + tenderRules(config).raisePercent / 100) - 1e-9))
}

/** A contract ending this season whose next season is not already spoken for by a tag, an option or a tender. */
export function canTenderContract(contract: Pick<OptionContract, 'status' | 'yearSigned' | 'yearsTotal' | 'franchiseTagAt' | 'optionExercisedAt'>, capYear: number): boolean {
  return ['active', 'option_exercised'].includes(contract.status) && contract.yearSigned <= capYear
    && contract.yearSigned + contract.yearsTotal - 1 === capYear && !contract.franchiseTagAt
    && (!contract.optionExercisedAt || contract.status === 'option_exercised')
}

type OptionContract = {
  source: string
  status: string
  salary: number
  yearSigned: number
  yearsTotal: number
  franchiseTagAt?: Date | null
  optionExercisedAt?: Date | null
  metadata?: unknown
}

/** The rookie option: one extra season at this salary plus the league's yearly growth. Null when it does not apply.
 * It leaves the current season alone and does not use the team's one extension. */
export function rookieOptionPrice(
  config: Pick<SalaryCapConfig, 'rookieOptionEnabled' | 'capGrowthPercent' | 'minimumSalary'>,
  contract: OptionContract,
  capYear: number,
): number | null {
  if (!config.rookieOptionEnabled || contract.source !== 'rookie_draft' || contract.status !== 'active'
    || contract.franchiseTagAt || contract.optionExercisedAt
    || contract.yearSigned + contract.yearsTotal - 1 !== capYear) return null
  // A snake startup signs veterans under the same source; the draft records which picks were rookies.
  if ((contract.metadata as { rookieDraft?: unknown } | null | undefined)?.rookieDraft !== true) return null
  return Math.max(config.minimumSalary, Math.ceil(contract.salary * (1 + config.capGrowthPercent / 100) - 1e-9))
}
