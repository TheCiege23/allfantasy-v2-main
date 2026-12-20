/** Dollar ledger. Growth is stored in tenths of one percent. Never compound rounded years. */
export function annualCap(base: number, percent: number, elapsed: number): number {
  if (!Number.isSafeInteger(base) || base < 0 || !Number.isFinite(percent) || percent < 0 ||
      !Number.isInteger(elapsed) || elapsed < 0 || elapsed > 150) throw new Error('Invalid salary cap policy')
  const factor = BigInt(1000 + Math.round(percent * 10))
  let numerator = BigInt(base), denominator = BigInt(1)
  for (let i = 0; i < elapsed; i++) {
    numerator *= factor
    denominator *= BigInt(1000)
  }
  const result = Number(numerator / denominator)
  if (!Number.isSafeInteger(result) || result > 2147483647) throw new Error('Cap is outside the supported range')
  return result
}

export interface SlotRules {
  minimumSalary: number
  contractMinYears: number
  contractMaxYears: number
  rookieContractYears: number
}

/** Rookie picks use the original slot even when traded. Int ledgers require ties on adjacent picks. */
export function rookiePrice(rules: SlotRules, base: number, overall: number, teams: number, rounds: number) {
  if (![overall, teams, rounds].every(n => Number.isSafeInteger(n) && n > 0) || overall > teams * rounds)
    throw new Error('Invalid rookie draft slot')
  const minimum = rules.minimumSalary
  const top = Math.max(minimum, base * 0.06)
  const weight = 1 - (overall - 1) / Math.max(1, teams * rounds - 1)
  const salary = Math.round(minimum + (top - minimum) * weight * weight)
  const years = Math.max(rules.contractMinYears, Math.min(rules.contractMaxYears, rules.rookieContractYears + 1 - Math.floor((overall - 1) / teams)))
  return { salary, years }
}

export function rosterFundingProblem(cap: number, holdback: number, slots: number, minimum: number) {
  return cap - holdback < slots * minimum ? 'The available budget must cover every remaining roster slot at minimum salary.' : null
}

export function retentionLimit(cap: number, allowance: number, offseason: boolean, deadline: Date | null, now = new Date()) {
  return cap + (offseason && deadline && deadline > now ? allowance : 0)
}
