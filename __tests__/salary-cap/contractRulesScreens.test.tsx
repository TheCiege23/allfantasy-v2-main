/** @vitest-environment jsdom */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { summary } from '@/app/e2e/salary-cap-league/fixtures'
import { ContractsPage } from '@/components/salary-cap/ContractsPage'
import { CapAdjustments } from '@/components/salary-cap/CapAdjustments'
import { SalaryCapRulesView } from '@/components/salary-cap/SalaryCapRulesView'
import { SalaryCapSettingsEditor } from '@/components/salary-cap/SalaryCapSettingsEditor'
import { SalaryCapBidCheck } from '@/components/league/specialty/salary/SalaryCapBidCheck'
import WaiverClaimDrawer from '@/components/waiver-wire/WaiverClaimDrawer'
vi.mock('@/components/core-app/player-card/PlayerName', () => ({ default: ({ name }: { name: string }) => <span>{name}</span> }))

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const answer = (body: unknown) => {
  const send = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, status: 200, json: async () => body }))
  vi.stubGlobal('fetch', send)
  return send
}
const sent = (send: ReturnType<typeof answer>) => JSON.parse(String(send.mock.calls[0][1]?.body))

describe('rookie option', () => {
  it('picks up the option for the rookie shown', async () => {
    const send = answer({ ok: true })
    const updated = vi.fn()
    render(<ContractsPage summary={summary('full_rules')} leagueId="L" onUpdated={updated} />)
    const form = within(screen.getByRole('region', { name: 'Pick up a rookie option' }))
    expect(form.getByText(/\$8 for one more season/)).toBeTruthy()
    fireEvent.click(form.getByRole('button', { name: 'Keep for 2027' }))
    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    expect(send.mock.calls[0][0]).toBe('/api/leagues/L/salary-cap/rookie-option')
    expect(sent(send)).toEqual({ contractId: 'pc-bowers' })
  })

  it('is absent when no rookie qualifies', () => {
    render(<ContractsPage summary={summary('in_season')} leagueId="L" />)
    expect(screen.queryByText('Pick up a rookie option')).toBeNull()
  })
})

describe('commissioner adjustments', () => {
  it('shows every manager the charge and its reason, with no way to change it', () => {
    render(<CapAdjustments summary={{ ...summary('full_rules'), canEditRules: false }} leagueId="L" />)
    expect(screen.getByText(/\$12 charge/)).toBeTruthy()
    expect(screen.getByText(/\$5 credit/)).toBeTruthy()
    expect(screen.getByText('Missed the Week 4 lineup deadline')).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('reuses the request id after a lost reply and takes a new one when the form changes', async () => {
    const send = vi.fn(async (_url: string, _init?: RequestInit) => { throw new Error('offline') })
    vi.stubGlobal('fetch', send)
    render(<CapAdjustments summary={summary('full_rules')} leagueId="L" />)
    fireEvent.change(screen.getByLabelText('Team'), { target: { value: 'r-cap-2' } })
    fireEvent.change(screen.getByLabelText('Type'), { target: { value: 'credit' } })
    fireEvent.change(screen.getByLabelText('Amount ($)'), { target: { value: '5' } })
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Import correction' } })
    for (let i = 1; i <= 2; i++) {
      fireEvent.click(await screen.findByRole('button', { name: 'Save adjustment' }))
      await waitFor(() => expect(send).toHaveBeenCalledTimes(i))
      await screen.findByRole('alert')
    }
    fireEvent.change(screen.getByLabelText('Amount ($)'), { target: { value: '6' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save adjustment' }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3))
    const [first, retry, changed] = send.mock.calls.map(c => JSON.parse(String(c[1]?.body)))
    expect(first).toMatchObject({ rosterId: 'r-cap-2', amount: -5, capYear: 2026, reason: 'Import correction' })
    expect(retry.requestId).toBe(first.requestId)
    expect(changed.requestId).not.toBe(first.requestId)
  })

  it('undoes one', async () => {
    const send = answer({ ok: true })
    render(<CapAdjustments summary={summary('full_rules')} leagueId="L" />)
    fireEvent.click(screen.getAllByRole('button', { name: /^Undo / })[0])
    await waitFor(() => expect(send).toHaveBeenCalledOnce())
    expect(send.mock.calls[0][1]?.method).toBe('DELETE')
    expect(sent(send)).toEqual({ adjustmentId: 'adj-1' })
  })
})

describe('the rules on screen', () => {
  it('describes the league’s own rules and no longer calls the option unavailable', () => {
    const { container } = render(<SalaryCapRulesView summary={{ ...summary('full_rules'), canEditRules: false }} leagueId="L" />)
    const text = container.textContent ?? ''
    expect(text).toContain('5% off the salary per extra season')
    expect(text).toContain('Counts 25% of salary')
    expect(text).toContain('50% this season, then 50% of each later year')
    expect(text).toContain('locked until drafts finish')
    expect(text).not.toMatch(/currently unavailable|no separate extension date/)
  })

  it('saves only the rule that changed, and the deadline as a day', async () => {
    const send = answer({ ok: true })
    render(<SalaryCapSettingsEditor leagueId="L" config={summary('commissioner').config} onSaved={() => {}} />)
    fireEvent.change(screen.getByLabelText(/Salary discount per extra season bid/), { target: { value: '8' } })
    const day = screen.getByLabelText('Last day to extend (optional)') as HTMLInputElement
    fireEvent.change(day, { target: { value: day.min } })
    fireEvent.click(screen.getByRole('button', { name: /save/i }))
    await waitFor(() => expect(send).toHaveBeenCalledOnce())
    expect(sent(send)).toEqual({ bidDiscountPercentPerYear: 8, extensionDeadlineOn: day.min })
  })
})

describe('contract length on a bid', () => {
  const terms = { contractMinYears: 1, contractMaxYears: 3, rookieContractYears: 3, minimumSalary: 1, bidDiscountPercentPerYear: 10 }
  const drawer = (over: Partial<React.ComponentProps<typeof WaiverClaimDrawer>> = {}) => {
    const onSubmit = vi.fn()
    render(<WaiverClaimDrawer open onClose={() => {}} player={{ id: 'p1', name: 'Sample Back', position: 'RB', team: 'DAL' }}
      faabMode faabRemaining={50} hasOpenRosterSpot rosterPlayerIds={[]} rosterPlayers={[]} onSubmit={onSubmit} {...over} />)
    return onSubmit
  }
  const submit = () => fireEvent.click(screen.getAllByRole('button').filter(b => /claim/i.test(b.textContent ?? '')).at(-1)!)

  it('sends the chosen length and shows the salary it signs', async () => {
    const onSubmit = drawer({ contractTerms: terms })
    fireEvent.change(screen.getByLabelText('FAAB bid input'), { target: { value: '20' } })
    fireEvent.click(screen.getByRole('button', { name: '3 yrs' }))
    expect(screen.getByText('Your bid signs at $16 a season for 3 seasons.')).toBeTruthy()
    submit()
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ faabBid: 20, contractYears: 3 })))
  })

  it('leaves every other league’s claim exactly as it was', async () => {
    const onSubmit = drawer()
    expect(screen.queryByTestId('contract-years-picker')).toBeNull()
    fireEvent.change(screen.getByLabelText('FAAB bid input'), { target: { value: '20' } })
    submit()
    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce())
    expect(onSubmit.mock.calls[0][0]).not.toHaveProperty('contractYears')
  })

  it('previews the discounted salary in the bid check', () => {
    render(<SalaryCapBidCheck summary={summary('full_rules')} onBack={() => {}} waiversHref="#" />)
    expect(screen.getByText('Your bid')).toBeTruthy()
    expect(screen.getByText(/^Signs at/)).toBeTruthy()
  })
})
