/** @vitest-environment jsdom */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { summary } from '@/app/e2e/salary-cap-league/fixtures'
import { RestrictedFreeAgents } from '@/components/salary-cap/RestrictedFreeAgents'
import { ContractsPage } from '@/components/salary-cap/ContractsPage'
import { SalaryCapRulesView } from '@/components/salary-cap/SalaryCapRulesView'
import { SalaryCapSettingsEditor } from '@/components/salary-cap/SalaryCapSettingsEditor'
import { canTenderContract, tenderConfigFields, tenderPrice } from '@/lib/salary-cap/contractTerms'
import { parseSalaryCapRulesPatch, type SalaryCapRules } from '@/lib/salary-cap/configPatch'

vi.mock('@/components/core-app/player-card/PlayerName', () => ({ default: ({ name }: { name: string }) => <span>{name}</span> }))

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const league = () => summary('free_agency')
const answer = (body: unknown, ok = true) => {
  const send = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok, status: ok ? 200 : 400, json: async () => body }))
  vi.stubGlobal('fetch', send)
  return send
}
const sent = (send: ReturnType<typeof answer>) => JSON.parse(String(send.mock.calls.at(-1)![1]?.body))
const card = (name: string) => within(screen.getByText(name, { selector: 'strong' }).closest('li')!)

describe('restricted free agents on screen', () => {
  it('shows nothing in a league that never turned it on', () => {
    const { container } = render(<RestrictedFreeAgents summary={summary('in_season')} leagueId="L" />)
    expect(container.innerHTML).toBe('')
  })

  it('tells each story in a sentence and gives each viewer only their own buttons', () => {
    render(<RestrictedFreeAgents summary={{ ...league(), canEditRules: false }} leagueId="L" />)
    expect(card('Travis Kelce').getByText(/offered \$24 a season for 2 seasons\. Cap Space Cowboys can match until/)).toBeTruthy()
    expect(card('Travis Kelce').getAllByRole('button').map(b => b.textContent)).toEqual(['Match $24', 'Let player go'])
    expect(card('A.J. Brown').getAllByRole('button').map(b => b.textContent)).toEqual(['Withdraw tender'])
    expect(card('Jaylen Waddle').getAllByRole('button').map(b => b.textContent)).toEqual(['Make an offer'])
    expect(card('Tony Pollard').queryByRole('button')).toBeNull()
    expect(card('Evan Engram').getByText(/Signed with Dead Money Dynasty: \$9 a season for 3 seasons\..*gets the 2027 round 1 pick\./)).toBeTruthy()
  })

  it('matches in one tap, and asks again before letting a player go', async () => {
    const send = answer({ ok: true, outcome: 'matched' })
    render(<RestrictedFreeAgents summary={league()} leagueId="L" />)
    fireEvent.click(card('Travis Kelce').getByRole('button', { name: 'Let player go' }))
    expect(send).not.toHaveBeenCalled()
    fireEvent.click(card('Travis Kelce').getByRole('button', { name: 'Keep deciding' }))
    fireEvent.click(card('Travis Kelce').getByRole('button', { name: 'Match $24' }))
    await waitFor(() => expect(sent(send)).toEqual({ action: 'match', tenderId: 'kelce' }))
    expect(send.mock.calls[0][0]).toBe('/api/leagues/L/salary-cap/tender')
  })

  it('says so when a declined offer could not be honored', async () => {
    const send = answer({ ok: true, outcome: 'offer_void' })
    render(<RestrictedFreeAgents summary={league()} leagueId="L" />)
    fireEvent.click(card('Travis Kelce').getByRole('button', { name: 'Let player go' }))
    fireEvent.click(card('Travis Kelce').getByRole('button', { name: 'Yes, let Travis Kelce go now' }))
    expect(await screen.findByText(/can no longer honor the offer/)).toBeTruthy()
    expect(sent(send)).toEqual({ action: 'decline', tenderId: 'kelce' })
  })

  it('sends an offer above the tender, names what it costs, and shows a refusal', async () => {
    const send = answer({ error: 'That is $4 over the 2028 cap' }, false)
    render(<RestrictedFreeAgents summary={league()} leagueId="L" />)
    fireEvent.click(card('Jaylen Waddle').getByRole('button', { name: 'Make an offer for Jaylen Waddle' }))
    expect(card('Jaylen Waddle').getByText(/you give up a 2027 round 1 pick\. You cannot take an offer back\./)).toBeTruthy()
    const salary = card('Jaylen Waddle').getByLabelText('Salary each season ($)')
    fireEvent.change(salary, { target: { value: '18' } })
    expect((card('Jaylen Waddle').getByRole('button', { name: 'Send offer' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(salary, { target: { value: '25' } })
    fireEvent.change(card('Jaylen Waddle').getByLabelText('Seasons'), { target: { value: '3' } })
    fireEvent.click(card('Jaylen Waddle').getByRole('button', { name: 'Send offer' }))
    expect((await screen.findByRole('alert')).textContent).toBe('That is $4 over the 2028 cap')
    expect(sent(send)).toEqual({ action: 'offer', tenderId: 'waddle', rosterId: league().myRosterId, salary: 25, years: 3 })
  })

  it('tenders the ending contract shown, at the price shown', async () => {
    const send = answer({ ok: true })
    const updated = vi.fn()
    render(<RestrictedFreeAgents summary={league()} leagueId="L" onUpdated={updated} />)
    fireEvent.change(screen.getByLabelText('Ending contract'), { target: { value: 'pc-bucs-k' } })
    fireEvent.click(screen.getByRole('button', { name: 'Tender at $3' }))
    await waitFor(() => expect(updated).toHaveBeenCalledOnce())
    expect(sent(send)).toEqual({ action: 'tender', contractId: 'pc-bucs-k' })
  })

  it('stops offering to match once the deadline has passed', () => {
    const late = league()
    late.tenders = late.tenders!.map(t => t.id === 'kelce' ? { ...t, matchDeadline: new Date(Date.now() - 1000).toISOString() } : t)
    render(<RestrictedFreeAgents summary={{ ...late, canEditRules: false }} leagueId="L" />)
    expect(card('Travis Kelce').queryByRole('button')).toBeNull()
    expect(card('Travis Kelce').getByText(/The time to match has passed/)).toBeTruthy()
  })
})

describe('where it sits on the contracts page', () => {
  const firstHeading = () => screen.getAllByRole('heading')[0].textContent
  it('comes first, and stays there, while this manager owes an answer', async () => {
    answer({ ok: true, outcome: 'matched' })
    const { rerender } = render(<ContractsPage summary={league()} leagueId="L" />)
    expect(firstHeading()).toBe('Restricted free agents')
    fireEvent.click(card('Travis Kelce').getByRole('button', { name: 'Match $24' }))
    expect(await screen.findByText('Travis Kelce stays with you.')).toBeTruthy()
    rerender(<ContractsPage summary={{ ...league(), tenders: league().tenders!.filter(t => t.id !== 'kelce') }} leagueId="L" />)
    expect(screen.getByText('Travis Kelce stays with you.')).toBeTruthy()
  })
  it('follows the contracts when nothing is waiting on them', () => {
    render(<ContractsPage summary={{ ...league(), tenders: league().tenders!.filter(t => t.id !== 'kelce') }} leagueId="L" />)
    expect(firstHeading()).toBe('Contracts')
  })
})

describe('restricted free agency rules', () => {
  const base = summary('in_season').config as unknown as SalaryCapRules
  it('is off with sensible numbers until a commissioner turns it on', () => {
    expect(tenderConfigFields({})).toEqual({ restrictedFreeAgencyEnabled: false, tenderRaisePercent: 10, tenderCompensationRound: 1, tenderMatchDays: 3 })
    const { container } = render(<SalaryCapRulesView summary={summary('in_season')} leagueId="L" />)
    expect(container.textContent).toContain('Restricted free agencyOff')
  })

  it('prices a tender up and never below the minimum', () => {
    expect(tenderPrice({ minimumSalary: 1 }, 21)).toBe(24)
    expect(tenderPrice({ minimumSalary: 1, tenderRaisePercent: 0 }, 20)).toBe(20)
    expect(tenderPrice({ minimumSalary: 5 }, 1)).toBe(5)
  })

  it('tenders only a contract ending now with nothing already planned for next season', () => {
    const contract = { status: 'active', yearSigned: 2030, yearsTotal: 2 }
    expect(canTenderContract(contract, 2031)).toBe(true)
    expect(canTenderContract(contract, 2030)).toBe(false)
    expect(canTenderContract({ ...contract, franchiseTagAt: new Date() }, 2031)).toBe(false)
    expect(canTenderContract({ ...contract, optionExercisedAt: new Date() }, 2031)).toBe(false)
    expect(canTenderContract({ ...contract, status: 'tagged' }, 2031)).toBe(false)
  })

  it('checks the numbers a commissioner sends', () => {
    const parse = (body: unknown) => parseSalaryCapRulesPatch(body, base)
    expect(parse({ restrictedFreeAgencyEnabled: true, tenderMatchDays: 5, tenderCompensationRound: 0 }))
      .toEqual({ ok: true, patch: { restrictedFreeAgencyEnabled: true, tenderMatchDays: 5, tenderCompensationRound: 0 } })
    expect(parse({ tenderMatchDays: 0 }).ok).toBe(false)
    expect(parse({ tenderCompensationRound: 11 }).ok).toBe(false)
    expect(parse({ tenderRaisePercent: 101 }).ok).toBe(false)
  })

  it('keeps its settings out of sight until the switch is on', () => {
    render(<SalaryCapSettingsEditor leagueId="L" config={summary('in_season').config} onSaved={() => {}} onCancel={() => {}} />)
    expect(screen.queryByLabelText(/Time to match/)).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: /Restricted free agency/ }))
    expect(screen.getByLabelText(/Time to match/)).toBeTruthy()
    expect(screen.getByLabelText(/Tag and tender window closes/)).toBeTruthy()
  })
})
