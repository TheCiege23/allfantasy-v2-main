import type { SalaryCapConfig } from './types'

export const capNumbers = {
  startupCap: ['Startup cap', 1, 1000000],
  capGrowthPercent: ['Annual growth (%)', 0, 100],
  minimumSalary: ['Minimum salary', 1, 1000000],
  contractMinYears: ['Minimum years', 1, 10],
  contractMaxYears: ['Maximum years', 1, 10],
  rookieContractYears: ['Rookie years', 1, 10],
  auctionHoldback: ['Auction reserve', 0, 1000000],
  rolloverMax: ['Maximum rollover', 0, 1000000],
  capFloorAmount: ['Salary floor', 0, 1000000],
  deadMoneyPercentPerYear: ['Dead money per remaining year (%)', 0, 100],
} as const
export const capFlags = {
  deadMoneyEnabled: 'Charge dead money', rolloverEnabled: 'Allow rollover', capFloorEnabled: 'Enforce salary floor',
  extensionsEnabled: 'Allow extensions', franchiseTagEnabled: 'Allow franchise tags', weightedLotteryEnabled: 'Weighted lottery',
} as const
export const futureDrafts = ['snake', 'auction', 'weighted_lottery'] as const
export type RulePatch = Partial<Pick<SalaryCapConfig, keyof typeof capNumbers | keyof typeof capFlags | 'futureDraftType'>>

export function validateCapPatch(current: SalaryCapConfig, body: unknown): RulePatch {
  if (!body || typeof body !== 'object' || Array.isArray(body) || !Object.keys(body).length) throw Error('Choose at least one rule to change.')
  for (const [key, value] of Object.entries(body)) {
    if (Object.hasOwn(capNumbers, key)) {
      const [label, min, max] = capNumbers[key as keyof typeof capNumbers]
      if (key === 'capFloorAmount' && value === null) continue
      if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max ||
          (!key.includes('Percent') && !Number.isInteger(value))) throw Error(label + ' must be between ' + min + ' and ' + max + '.')
    } else if (Object.hasOwn(capFlags, key)) {
      if (typeof value !== 'boolean') throw Error('Invalid toggle for ' + key)
    } else if (key !== 'futureDraftType' || !futureDrafts.some(type => type === value)) throw Error('Unknown or invalid rule: ' + key)
  }
  const patch = body as RulePatch
  const c = { ...current, lotteryOddsConfig: undefined, compPickFormula: undefined, ...patch }
  if (c.contractMinYears > c.contractMaxYears || c.rookieContractYears > c.contractMaxYears) throw Error('Minimum and rookie terms cannot exceed the maximum term.')
  if (c.auctionHoldback + c.minimumSalary > c.startupCap) throw Error('The auction reserve must leave at least one minimum salary.')
  if ((c.capFloorAmount ?? 0) > c.startupCap || (c.capFloorEnabled && !c.capFloorAmount)) throw Error('Set a positive salary floor within the cap.')
  return patch
}
