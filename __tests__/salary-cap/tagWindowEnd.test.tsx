/** @vitest-environment jsdom */
/**
 * The franchise tag window's end date, set by the commissioner in Cap rules (2026-12).
 * A day closes at 11:59 PM Eastern — through daylight saving — and the server, the editor and the rules view agree.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { easternDayOf, formatTagWindowEnd, tagWindowEndForDay } from '@/lib/salary-cap/tagWindow'
import { parseSalaryCapRulesPatch, type SalaryCapRules } from '@/lib/salary-cap/configPatch'
import { SalaryCapSettingsEditor } from '@/components/salary-cap/SalaryCapSettingsEditor'
import { SalaryCapRulesView } from '@/components/salary-cap/SalaryCapRulesView'
import type { SalaryCapSummary } from '@/components/salary-cap/types'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('tagWindowEndForDay: 11:59 PM Eastern', () => {
  it.each([
    ['2027-02-11', '2027-02-12T04:59:00.000Z'], // EST
    ['2027-07-15', '2027-07-16T03:59:00.000Z'], // EDT
    ['2027-03-14', '2027-03-15T03:59:00.000Z'], // the day clocks spring forward
    ['2027-11-07', '2027-11-08T04:59:00.000Z'], // the day clocks fall back
    ['2028-02-29', '2028-03-01T04:59:00.000Z'], // a leap day
  ])('%s closes at %s', (day, iso) => {
    expect(tagWindowEndForDay(day)?.toISOString()).toBe(iso)
    expect(easternDayOf(iso)).toBe(day)
  })

  it.each(['2027-02-30', '2027-13-01', '2027-2-1', '', 'tomorrow', '2027-02-11T00:00'])('refuses %j', (day) => {
    expect(tagWindowEndForDay(day)).toBeNull()
  })

  it('formats the end in Eastern whatever the reader’s zone', () => {
    expect(formatTagWindowEnd('2027-02-12T04:59:00.000Z')).toBe('Feb 11, 11:59 PM EST')
    expect(formatTagWindowEnd('2027-07-16T03:59:00.000Z')).toBe('Jul 15, 11:59 PM EDT')
  })
})

const NOW = new Date('2027-01-20T17:00:00.000Z')
const rules: SalaryCapRules = {
  startupCap: 250, capGrowthPercent: 5, contractMinYears: 1, contractMaxYears: 4, rookieContractYears: 3,
  minimumSalary: 1, deadMoneyEnabled: true, deadMoneyPercentPerYear: 25, rolloverEnabled: true, rolloverMax: 25,
  capFloorEnabled: false, capFloorAmount: null, extensionsEnabled: true, franchiseTagEnabled: true,
  auctionHoldback: 0, weightedLotteryEnabled: false, futureDraftType: 'snake', offseasonPhaseEndsAt: null,
}

describe('the rules patch takes the day the window closes', () => {
  it('saves the day as 11:59 PM Eastern', () => {
    const result = parseSalaryCapRulesPatch({ tagWindowEndsOn: '2027-02-11' }, rules, NOW)
    expect(result).toEqual({ ok: true, patch: { offseasonPhaseEndsAt: new Date('2027-02-12T04:59:00.000Z') } })
  })

  it('accepts today, removes with null, and skips an unchanged day', () => {
    expect(parseSalaryCapRulesPatch({ tagWindowEndsOn: '2027-01-20' }, rules, NOW).ok).toBe(true)
    const saved = { ...rules, offseasonPhaseEndsAt: new Date('2027-02-12T04:59:00.000Z') }
    expect(parseSalaryCapRulesPatch({ tagWindowEndsOn: null }, saved, NOW)).toEqual({ ok: true, patch: { offseasonPhaseEndsAt: null } })
    expect(parseSalaryCapRulesPatch({ tagWindowEndsOn: '2027-02-11' }, saved, NOW)).toEqual({ ok: true, patch: {} })
  })

  it.each([
    [{ tagWindowEndsOn: '2027-01-19' }, 'has not passed'],
    [{ tagWindowEndsOn: '2028-02-01' }, 'at most a year'],
    [{ tagWindowEndsOn: '2027-02-30' }, 'Pick the day'],
    [{ tagWindowEndsOn: 1_800_000_000_000 }, 'Pick the day'],
  ])('refuses %j', (body, message) => {
    const result = parseSalaryCapRulesPatch(body, rules, NOW)
    expect(result.ok ? '' : result.error).toContain(message)
  })
})

const config = {
  mode: 'dynasty', startupCap: 250, capGrowthPercent: 5, contractMinYears: 1, contractMaxYears: 4, rookieContractYears: 3,
  minimumSalary: 1, deadMoneyEnabled: true, deadMoneyPercentPerYear: 25, rolloverEnabled: true, rolloverMax: 25,
  capFloorEnabled: false, capFloorAmount: null, extensionsEnabled: true, franchiseTagEnabled: true,
  startupDraftType: 'auction', futureDraftType: 'snake', auctionHoldback: 0, weightedLotteryEnabled: false,
  offseasonPhase: null, offseasonPhaseEndsAt: null,
} as unknown as SalaryCapSummary['config']

function renderEditor(overrides: Partial<SalaryCapSummary['config']> = {}) {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ ok: true }) })
  vi.stubGlobal('fetch', fetchMock)
  const onSaved = vi.fn()
  render(<SalaryCapSettingsEditor leagueId="lg" config={{ ...config, ...overrides }} onSaved={onSaved} onCancel={() => {}} />)
  const sentBody = () => JSON.parse(fetchMock.mock.calls[0][1].body as string)
  return { fetchMock, onSaved, sentBody }
}

describe('Offseason retention in the commissioner editor', () => {
  it('sends the retention deadline independently of the franchise tag', async () => {
    const { sentBody, onSaved } = renderEditor({ retentionAllowance: 0, franchiseTagEnabled: false })
    expect(screen.queryByLabelText(/Offseason retention deadline/)).toBeNull()
    fireEvent.change(screen.getByLabelText(/Offseason retention only/), { target: { value: '12' } })
    fireEvent.change(screen.getByLabelText(/Offseason retention deadline/), { target: { value: '2099-03-02' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save 2 changes' }))
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(sentBody()).toEqual({ retentionAllowance: 12, retentionEndsOn: '2099-03-02' })
  })

  it('restores the Eastern day and clears the deadline when the allowance is removed', async () => {
    const { sentBody, onSaved } = renderEditor({ retentionAllowance: 12, retentionDeadline: '2099-02-12T04:59:00.000Z' })
    const day = screen.getByLabelText(/Offseason retention deadline/) as HTMLInputElement
    expect(day.value).toBe('2099-02-11')
    fireEvent.change(screen.getByLabelText(/Offseason retention only/), { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save 2 changes' }))
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(sentBody()).toEqual({ retentionAllowance: 0, retentionEndsOn: null })
  })
})

describe('Edit league rules: the tag window field', () => {
  it('sends the chosen day, and only that', async () => {
    const { sentBody, onSaved } = renderEditor()
    fireEvent.change(screen.getByLabelText('Franchise tag window closes'), { target: { value: '2099-02-11' } })
    expect(screen.getByText(/Closes at 11:59 PM Eastern that day/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 change' }))
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(sentBody()).toEqual({ tagWindowEndsOn: '2099-02-11' })
  })

  it('shows the saved day and sends null when it is removed', async () => {
    const { sentBody, onSaved } = renderEditor({ offseasonPhaseEndsAt: '2099-02-12T04:59:00.000Z' })
    const input = screen.getByLabelText('Franchise tag window closes') as HTMLInputElement
    expect(input.value).toBe('2099-02-11')
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(screen.getByText(/No end date/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Save 1 change' }))
    await vi.waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(sentBody()).toEqual({ tagWindowEndsOn: null })
  })

  it('says a saved day that has passed is keeping tagging closed', () => {
    renderEditor({ offseasonPhaseEndsAt: '2020-02-12T04:59:00.000Z' })
    expect(screen.getByText(/This day has passed, so the window is closed/)).toBeTruthy()
  })

  it('is hidden while the franchise tag is off, and limits the picker to days the server accepts', () => {
    renderEditor({ franchiseTagEnabled: false })
    expect(screen.queryByLabelText('Franchise tag window closes')).toBeNull()
    cleanup()
    renderEditor()
    const input = screen.getByLabelText('Franchise tag window closes') as HTMLInputElement
    expect(input.min).toBe(easternDayOf(new Date()))
    expect(input.max > input.min).toBe(true)
  })
})

describe('Cap rules shows when the window closes', () => {
  const summary = (endsAt: string | null) =>
    ({ config: { ...config, offseasonPhaseEndsAt: endsAt }, canEditRules: false }) as unknown as SalaryCapSummary

  it('names the closing time in Eastern', () => {
    render(<SalaryCapRulesView summary={summary('2099-02-12T04:59:00.000Z')} leagueId="lg" />)
    expect(screen.getByText('On · window closes Feb 11, 11:59 PM EST')).toBeTruthy()
  })

  it('says closed once it has passed, and plain On with no end date', () => {
    render(<SalaryCapRulesView summary={summary('2020-02-12T04:59:00.000Z')} leagueId="lg" />)
    expect(screen.getByText('On · window closed Feb 11, 11:59 PM EST')).toBeTruthy()
    cleanup()
    render(<SalaryCapRulesView summary={summary(null)} leagueId="lg" />)
    expect(screen.getAllByText('On').length).toBeGreaterThan(0)
  })
})
