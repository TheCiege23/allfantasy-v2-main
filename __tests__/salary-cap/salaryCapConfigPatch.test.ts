import { describe, expect, it } from 'vitest'
import { parseSalaryCapRulesPatch, type SalaryCapRules } from '@/lib/salary-cap/configPatch'
import { SALARY_CAP_FAQ } from '@/lib/salary-cap/faq'

const current: SalaryCapRules = {
  rookieOptionEnabled: false, startupCap: 250, capGrowthPercent: 5, contractMinYears: 1, contractMaxYears: 4, rookieContractYears: 3,
  minimumSalary: 1, deadMoneyEnabled: true, deadMoneyPercentPerYear: 25, rolloverEnabled: true, rolloverMax: 25,
  capFloorEnabled: false, capFloorAmount: null, extensionsEnabled: true, franchiseTagEnabled: false,
  auctionHoldback: 0, weightedLotteryEnabled: false, futureDraftType: 'snake', offseasonPhaseEndsAt: null,
}

describe('commissioner salary cap rule edits (2026-12 audit)', () => {
  it('keeps only the fields that change', () => {
    expect(parseSalaryCapRulesPatch({ startupCap: 300, capGrowthPercent: 5, franchiseTagEnabled: true }, current))
      .toEqual({ ok: true, patch: { startupCap: 300, franchiseTagEnabled: true } })
  })

  it.each([
    [{ contractMinYears: 5 }, 'shortest contract'],
    [{ rookieContractYears: 5 }, 'Rookie contracts'],
    [{ minimumSalary: 250 }, 'minimum salary'],
    [{ auctionHoldback: 250 }, 'holdback'],
    [{ rolloverMax: 251 }, 'Carried-over'],
    [{ capFloorEnabled: true }, 'cap floor amount'],
    [{ capFloorEnabled: true, capFloorAmount: 260 }, 'cap floor cannot be above'],
    [{ startupCap: 1.5 }, 'Salary cap must be a whole number'],
    [{ capGrowthPercent: 40 }, 'Yearly cap growth'],
    [{ extensionsEnabled: 'yes' }, 'on or off'],
    [{ futureDraftType: 'unsupported' }, 'Future draft'],
  ])('refuses %j', (body, message) => {
    const result = parseSalaryCapRulesPatch(body, current)
    expect(result.ok).toBe(false)
    expect(result.ok ? '' : result.error.toLowerCase()).toContain(message.toLowerCase())
  })

  it('checks a combination against the saved rules, not just the fields sent', () => {
    // Lowering the cap below the saved minimum salary is a bad combination even though only the cap was sent.
    expect(parseSalaryCapRulesPatch({ startupCap: 30 }, { ...current, minimumSalary: 30 }).ok).toBe(false)
    expect(parseSalaryCapRulesPatch({ startupCap: 30 }, current).ok).toBe(true)
  })

  it('refuses a body that is not an object', () => {
    expect(parseSalaryCapRulesPatch(null, current).ok).toBe(false)
    expect(parseSalaryCapRulesPatch([1], current).ok).toBe(false)
  })

  it('answers the over-cap question in the FAQ', () => {
    const entry = SALARY_CAP_FAQ.find(f => /over the cap\?$/i.test(f.q) && /I’m/.test(f.q))
    expect(entry?.a).toMatch(/refused/)
    expect(entry?.a).not.toMatch(/\bAI\b/)
  })
})
