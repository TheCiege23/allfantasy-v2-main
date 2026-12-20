/**
 * Commissioner edits to a Salary Cap league's rules after creation. Pure: validates a PATCH body against the
 * league's current rules and returns only the fields that change. The route saves through `upsertSalaryCapConfig`.
 */
import { TAG_WINDOW_MAX_AHEAD_MS, tagWindowEndForDay } from './tagWindow'

export type SalaryCapRules = {
  startupCap: number
  retentionAllowance?: number
  retentionDeadline?: Date | null
  capGrowthPercent: number
  contractMinYears: number
  contractMaxYears: number
  rookieContractYears: number
  minimumSalary: number
  deadMoneyEnabled: boolean
  deadMoneyPercentPerYear: number
  rolloverEnabled: boolean
  rolloverMax: number
  capFloorEnabled: boolean
  capFloorAmount: number | null
  extensionsEnabled: boolean
  franchiseTagEnabled: boolean
  auctionHoldback: number
  weightedLotteryEnabled: boolean
  futureDraftType: string
  /** When the franchise tag window closes. Sent as `tagWindowEndsOn` (a day); see ./tagWindow.ts. */
  offseasonPhaseEndsAt: Date | null
  rookieOptionEnabled: boolean
  bidDiscountPercentPerYear?: number
  practiceSquadCapPercent?: number
  deadMoneyCurrentPercent?: number
  practiceSquadDeadPercent?: number
  holdbackUntilDraftsFinish?: boolean
  /** When extensions close. Sent as `extensionDeadlineOn` (a day), like the tag window. */
  extensionWindowEndsAt?: Date | null
  restrictedFreeAgencyEnabled?: boolean
  tenderRaisePercent?: number
  tenderCompensationRound?: number
  tenderMatchDays?: number
}

export type SalaryCapRulesPatch = Partial<SalaryCapRules>

const INTEGERS: Record<string, [label: string, min: number, max: number]> = {
  retentionAllowance: ['Offseason retention allowance', 0, 100_000],
  startupCap: ['Salary cap', 10, 100_000],
  contractMinYears: ['Shortest contract', 1, 10],
  contractMaxYears: ['Longest contract', 1, 10],
  rookieContractYears: ['Rookie contract length', 1, 10],
  minimumSalary: ['Minimum salary', 0, 10_000],
  rolloverMax: ['Most cap space carried over', 0, 100_000],
  auctionHoldback: ['Auction holdback', 0, 100_000],
  practiceSquadCapPercent: ['Practice squad cap charge', 0, 100],
  deadMoneyCurrentPercent: ['Dead money this season', 0, 100],
  practiceSquadDeadPercent: ['Practice squad dead money', 0, 100],
  tenderCompensationRound: ['Pick round for an unmatched offer', 0, 10],
  tenderMatchDays: ['Days to match an offer', 1, 14],
}
const PERCENTS: Record<string, [label: string, max: number]> = {
  capGrowthPercent: ['Yearly cap growth', 25],
  deadMoneyPercentPerYear: ['Dead money per later year', 100],
  bidDiscountPercentPerYear: ['Multi-year discount', 10],
  tenderRaisePercent: ['Tender raise', 100],
}
const BOOLEANS = ['deadMoneyEnabled', 'rolloverEnabled', 'capFloorEnabled', 'extensionsEnabled', 'franchiseTagEnabled', 'weightedLotteryEnabled',
  'rookieOptionEnabled', 'holdbackUntilDraftsFinish', 'restrictedFreeAgencyEnabled'] as const
/** Days a commissioner picks: the field in the request, the stored instant, and what closes. */
const DEADLINES = [
  ['retentionEndsOn', 'retentionDeadline', 'retention window'],
  ['tagWindowEndsOn', 'offseasonPhaseEndsAt', 'franchise tag window'],
  ['extensionDeadlineOn', 'extensionWindowEndsAt', 'extension window'],
] as const
export const FUTURE_DRAFT_TYPES = ['snake', 'linear', 'auction', 'weighted_lottery'] as const

export function parseSalaryCapRulesPatch(
  body: unknown,
  current: SalaryCapRules,
  now: Date = new Date(),
): { ok: true; patch: SalaryCapRulesPatch } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Send the rules to change.' }
  const input = body as Record<string, unknown>
  const patch: Record<string, unknown> = {}

  for (const [key, [label, min, max]] of Object.entries(INTEGERS)) {
    if (!(key in input)) continue
    const n = input[key]
    if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) return { ok: false, error: `${label} must be a whole number from ${min} to ${max}.` }
    patch[key] = n
  }
  for (const [key, [label, max]] of Object.entries(PERCENTS)) {
    if (!(key in input)) continue
    const n = input[key]
    if (typeof n !== 'number' || !Number.isFinite(n) || n < 0 || n > max) return { ok: false, error: `${label} must be from 0% to ${max}%.` }
    patch[key] = Math.round(n * 10) / 10
  }
  for (const key of BOOLEANS) {
    if (!(key in input)) continue
    if (typeof input[key] !== 'boolean') return { ok: false, error: `${key} must be on or off.` }
    patch[key] = input[key]
  }
  if ('capFloorAmount' in input) {
    const n = input.capFloorAmount
    if (n !== null && (typeof n !== 'number' || !Number.isInteger(n) || n < 0)) return { ok: false, error: 'Cap floor must be a whole number of dollars, or empty.' }
    patch.capFloorAmount = n
  }
  for (const [field, column, label] of DEADLINES) {
    if (!(field in input)) continue
    // A day, closing at 11:59 PM Eastern; null removes the end date.
    const day = input[field]
    if (day === null) patch[column] = null
    else {
      const endsAt = typeof day === 'string' ? tagWindowEndForDay(day) : null
      if (!endsAt) return { ok: false, error: `Pick the day the ${label} closes.` }
      if (endsAt.getTime() <= now.getTime()) return { ok: false, error: `The ${label} must close on a day that has not passed.` }
      if (endsAt.getTime() - now.getTime() > TAG_WINDOW_MAX_AHEAD_MS) return { ok: false, error: `The ${label} can close at most a year from now.` }
      patch[column] = endsAt
    }
  }
  if ('futureDraftType' in input) {
    if (!FUTURE_DRAFT_TYPES.includes(input.futureDraftType as (typeof FUTURE_DRAFT_TYPES)[number])) return { ok: false, error: 'Future draft must be snake, linear, auction or weighted lottery.' }
    patch.futureDraftType = input.futureDraftType
  }

  const next = { ...current, ...patch } as SalaryCapRules
  if ((next.retentionAllowance ?? 0) > 0 && (!next.retentionDeadline || (('retentionAllowance' in patch || 'retentionDeadline' in patch) && next.retentionDeadline <= now)))
    return { ok: false, error: 'Set a future deadline for the offseason retention allowance.' }
  if (next.contractMinYears > next.contractMaxYears) return { ok: false, error: 'The shortest contract cannot be longer than the longest contract.' }
  if (next.rookieContractYears < next.contractMinYears) return { ok: false, error: 'Rookie contracts cannot be shorter than the minimum.' }
  if (next.rookieContractYears > next.contractMaxYears) return { ok: false, error: 'Rookie contracts cannot be longer than the longest contract.' }
  if (next.minimumSalary >= next.startupCap) return { ok: false, error: 'The minimum salary must be less than the salary cap.' }
  if (next.auctionHoldback >= next.startupCap) return { ok: false, error: 'The auction holdback must be less than the salary cap.' }
  if (next.rolloverMax > next.startupCap) return { ok: false, error: 'Carried-over cap space cannot be more than the salary cap.' }
  if (next.capFloorEnabled) {
    if (next.capFloorAmount == null) return { ok: false, error: 'Set a cap floor amount, or turn the cap floor off.' }
    if (next.capFloorAmount > next.startupCap) return { ok: false, error: 'The cap floor cannot be above the salary cap.' }
  }

  const same = (a: unknown, b: unknown) => (a instanceof Date || b instanceof Date ? (a as Date | null)?.getTime?.() === (b as Date | null)?.getTime?.() : a === b)
  const changed = Object.fromEntries(Object.entries(patch).filter(([key, value]) => !same(current[key as keyof SalaryCapRules], value)))
  return { ok: true, patch: changed as SalaryCapRulesPatch }
}
