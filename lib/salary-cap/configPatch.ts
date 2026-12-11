/**
 * Commissioner edits to a Salary Cap league's rules after creation. Pure: validates a PATCH body against the
 * league's current rules and returns only the fields that change. The route saves through `upsertSalaryCapConfig`.
 */

export type SalaryCapRules = {
  startupCap: number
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
}

export type SalaryCapRulesPatch = Partial<SalaryCapRules>

const INTEGERS: Record<string, [label: string, min: number, max: number]> = {
  startupCap: ['Salary cap', 10, 100_000],
  contractMinYears: ['Shortest contract', 1, 10],
  contractMaxYears: ['Longest contract', 1, 10],
  rookieContractYears: ['Rookie contract length', 1, 10],
  minimumSalary: ['Minimum salary', 0, 10_000],
  rolloverMax: ['Most cap space carried over', 0, 100_000],
  auctionHoldback: ['Auction holdback', 0, 100_000],
}
const PERCENTS: Record<string, [label: string, max: number]> = {
  capGrowthPercent: ['Yearly cap growth', 25],
  deadMoneyPercentPerYear: ['Dead money per later year', 100],
}
const BOOLEANS = ['deadMoneyEnabled', 'rolloverEnabled', 'capFloorEnabled', 'extensionsEnabled', 'franchiseTagEnabled', 'weightedLotteryEnabled'] as const
export const FUTURE_DRAFT_TYPES = ['snake', 'auction', 'weighted_lottery'] as const

export function parseSalaryCapRulesPatch(
  body: unknown,
  current: SalaryCapRules,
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
  if ('futureDraftType' in input) {
    if (!FUTURE_DRAFT_TYPES.includes(input.futureDraftType as (typeof FUTURE_DRAFT_TYPES)[number])) return { ok: false, error: 'Future draft must be snake, auction or weighted lottery.' }
    patch.futureDraftType = input.futureDraftType
  }

  const next = { ...current, ...patch } as SalaryCapRules
  if (next.contractMinYears > next.contractMaxYears) return { ok: false, error: 'The shortest contract cannot be longer than the longest contract.' }
  if (next.rookieContractYears > next.contractMaxYears) return { ok: false, error: 'Rookie contracts cannot be longer than the longest contract.' }
  if (next.minimumSalary >= next.startupCap) return { ok: false, error: 'The minimum salary must be less than the salary cap.' }
  if (next.auctionHoldback >= next.startupCap) return { ok: false, error: 'The auction holdback must be less than the salary cap.' }
  if (next.rolloverMax > next.startupCap) return { ok: false, error: 'Carried-over cap space cannot be more than the salary cap.' }
  if (next.capFloorEnabled) {
    if (next.capFloorAmount == null) return { ok: false, error: 'Set a cap floor amount, or turn the cap floor off.' }
    if (next.capFloorAmount > next.startupCap) return { ok: false, error: 'The cap floor cannot be above the salary cap.' }
  }

  const changed = Object.fromEntries(Object.entries(patch).filter(([key, value]) => current[key as keyof SalaryCapRules] !== value))
  return { ok: true, patch: changed as SalaryCapRulesPatch }
}
