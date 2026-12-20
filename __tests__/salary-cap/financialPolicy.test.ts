import { describe, expect, it } from 'vitest'
import { annualCap, retentionLimit, rookiePrice, rosterFundingProblem } from '@/lib/salary-cap/financialPolicy'
import { isDynastyFamilyLeague } from '@/lib/redraft/offseason/dynastyFamily'
import { nativeFormatPatch } from '@/lib/league/nativeFormatPatch'
import { parseSalaryCapRulesPatch, type SalaryCapRules } from '@/lib/salary-cap/configPatch'

describe('Salary cap dynasty invariants', () => {
  const rules = { contractMinYears: 1, contractMaxYears: 4, rookieContractYears: 3, minimumSalary: 1 }
  it('floors once after exact growth', () => {
    expect(annualCap(100,15,1)).toBe(115)
    expect(annualCap(250,5,2)).toBe(275)
    expect(annualCap(200,0,10)).toBe(200)
  })
  it('keeps the dynasty flag after reclassification', () => {
    expect(nativeFormatPatch('salary_cap',{}).isDynasty).toBe(true)
    expect(isDynastyFamilyLeague({ leagueType: 'salary_cap', isDynasty: false })).toBe(true)
  })
  it('reserves required slots and expires extra room', () => {
    expect(rosterFundingProblem(100,81,20,1)).toBeTruthy()
    expect(rosterFundingProblem(100,80,20,1)).toBeNull()
    expect(retentionLimit(100,15,true,new Date(2),new Date(1))).toBe(115)
    expect(retentionLimit(100,15,true,new Date(2),new Date(2))).toBe(100)
    expect(retentionLimit(100,15,false,new Date(2),new Date(1))).toBe(100)
  })
  it('does not override rookie terms with a single fixed length', () => {
    expect([1,13,25,37].map(i=>rookiePrice(rules,250,i,12,4))).toEqual([
      {salary:15,years:4},{salary:9,years:3},{salary:4,years:2},{salary:2,years:1}])
    const current = { ...rules, startupCap:250, rolloverMax:10, auctionHoldback:0 } as SalaryCapRules
    expect(parseSalaryCapRulesPatch({futureDraftType:'linear'}, current).ok).toBe(true)
    expect(parseSalaryCapRulesPatch({contractMinYears:4}, current).ok).toBe(false)
    expect(parseSalaryCapRulesPatch({retentionAllowance:5}, current).ok).toBe(false)
  })
})
