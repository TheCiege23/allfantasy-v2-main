import { describe, expect, it } from 'vitest'
import { auctionPickCost, bidDiscountPercent, contractYearChoices, defaultAuctionYears, isExtensionDeadlinePast,
  readContractYears, resolveContractYears, rookieOptionPrice, salaryForBid } from '@/lib/salary-cap/contractTerms'
import { parseSalaryCapRulesPatch, type SalaryCapRules } from '@/lib/salary-cap/configPatch'

const rules = { contractMinYears: 1, contractMaxYears: 4, rookieContractYears: 3, minimumSalary: 1, bidDiscountPercentPerYear: 8 }

describe('what a bid signs for', () => {
  it('takes the discount per extra season and rounds the salary up to a whole dollar', () => {
    expect([1, 2, 3, 4].map(y => bidDiscountPercent(rules, y))).toEqual([0, 8, 16, 24])
    expect([1, 2, 3, 4].map(y => salaryForBid(rules, 40, y))).toEqual([40, 37, 34, 31])
    // 25 at 4% off is exactly 24: floating point must not push it to 25.
    expect(salaryForBid({ ...rules, bidDiscountPercentPerYear: 4 }, 25, 2)).toBe(24)
  })

  it('signs the full bid in a league that never set a discount, and never goes below the minimum', () => {
    expect(salaryForBid({ minimumSalary: 1 }, 40, 4)).toBe(40)
    expect(salaryForBid({ ...rules, minimumSalary: 5 }, 5, 4)).toBe(5)
  })
})

describe('contract length', () => {
  it('offers the league range and keeps the default when none was chosen', () => {
    expect(contractYearChoices(rules)).toEqual([1, 2, 3, 4])
    expect(resolveContractYears(rules, undefined, 1)).toBe(1)
    expect(defaultAuctionYears({ ...rules, contractMaxYears: 2 })).toBe(1)
    expect(defaultAuctionYears({ ...rules, contractMinYears: 4 })).toBe(4)
  })

  it.each([0, 5, NaN, 2.5])('refuses %s instead of signing a length nobody asked for', years => {
    expect(resolveContractYears(rules, years, 1)).toBeNull()
  })

  it('tells an unchosen length from an unreadable one', () => {
    expect(readContractYears({})).toBeUndefined()
    expect(readContractYears(null)).toBeUndefined()
    expect(readContractYears({ contractYears: 3 })).toBe(3)
    expect(readContractYears({ contractYears: '2.5' })).toBeNaN()
    expect(readContractYears({ contractYears: 'three' })).toBeNaN()
  })
})

describe('what an auction sale cost the winner', () => {
  it('is the signed salary, or the bid for sales recorded before discounts', () => {
    expect(auctionPickCost({ amount: 40, pickMetadata: { salaryCap: { salary: 34 } } })).toBe(34)
    expect(auctionPickCost({ amount: 40, pickMetadata: { salaryCap: {} } })).toBe(40)
    expect(auctionPickCost({ amount: 40, pickMetadata: { salaryCap: { rookie: true, salary: 34 } } })).toBe(40)
    expect(auctionPickCost({ amount: null })).toBe(0)
  })
})

describe('rookie option', () => {
  const config = { rookieOptionEnabled: true, capGrowthPercent: 5, minimumSalary: 1 }
  const rookie = { source: 'rookie_draft', status: 'active', salary: 7, yearSigned: 2024, yearsTotal: 3, metadata: { rookieDraft: true } }

  it('prices the final rookie season plus growth, rounded up', () => {
    expect(rookieOptionPrice(config, rookie, 2026)).toBe(8)
    expect(rookieOptionPrice(config, { ...rookie, salary: 20 }, 2026)).toBe(21)
  })

  it.each([
    ['the rule is off', { ...config, rookieOptionEnabled: false }, rookie, 2026],
    ['a season remains', config, rookie, 2025],
    ['it was already used', config, { ...rookie, optionExercisedAt: new Date() }, 2026],
    ['the player was tagged', config, { ...rookie, franchiseTagAt: new Date() }, 2026],
    ['a veteran was taken in a snake startup', config, { ...rookie, metadata: { rookieDraft: false } }, 2026],
    ['the draft kind was never recorded', config, { ...rookie, metadata: null }, 2026],
    ['it is a waiver contract', config, { ...rookie, source: 'waiver_bid' }, 2026],
  ])('is unavailable when %s', (_why, cfg, contract, year) => {
    expect(rookieOptionPrice(cfg, contract, year)).toBeNull()
  })
})

describe('saving the new rules', () => {
  const now = new Date('2027-01-05T17:00:00.000Z')
  const deadline = new Date('2027-01-16T04:59:00.000Z')
  const saved: SalaryCapRules = {
    startupCap: 250, capGrowthPercent: 5, contractMinYears: 1, contractMaxYears: 4, rookieContractYears: 3, minimumSalary: 1,
    deadMoneyEnabled: true, deadMoneyPercentPerYear: 25, rolloverEnabled: true, rolloverMax: 25, capFloorEnabled: false, capFloorAmount: null,
    extensionsEnabled: true, franchiseTagEnabled: true, auctionHoldback: 0, weightedLotteryEnabled: false, futureDraftType: 'snake',
    offseasonPhaseEndsAt: null, rookieOptionEnabled: false, bidDiscountPercentPerYear: 0, practiceSquadCapPercent: 100,
    deadMoneyCurrentPercent: 100, practiceSquadDeadPercent: 25, holdbackUntilDraftsFinish: false, extensionWindowEndsAt: null,
  }

  it('keeps the extension deadline apart from the franchise tag window', () => {
    expect(parseSalaryCapRulesPatch({ extensionDeadlineOn: '2027-01-15' }, saved, now))
      .toEqual({ ok: true, patch: { extensionWindowEndsAt: deadline } })
    expect(isExtensionDeadlinePast({ extensionWindowEndsAt: deadline }, now)).toBe(false)
    expect(isExtensionDeadlinePast({ extensionWindowEndsAt: deadline }, deadline)).toBe(true)
    expect(isExtensionDeadlinePast({}, now)).toBe(false)
  })

  it('accepts each rule', () => {
    const body = { bidDiscountPercentPerYear: 8, practiceSquadCapPercent: 25, deadMoneyCurrentPercent: 50, rookieOptionEnabled: true, holdbackUntilDraftsFinish: true }
    expect(parseSalaryCapRulesPatch(body, saved, now)).toEqual({ ok: true, patch: body })
  })

  it.each([{ bidDiscountPercentPerYear: 11 }, { practiceSquadCapPercent: 101 }, { deadMoneyCurrentPercent: -1 },
    { practiceSquadDeadPercent: 2.5 }, { extensionDeadlineOn: '2026-12-01' }])('refuses %j', bad => {
    expect(parseSalaryCapRulesPatch(bad, saved, now).ok).toBe(false)
  })
})
