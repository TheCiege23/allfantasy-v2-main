/**
 * The parts of the Big Brother house that let somebody act: the commissioner's "now" page, the Veto decision and the
 * replacement nominee. Each one used to be missing, or offered things the game would refuse.
 */
import React from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

vi.mock('next/link', () => ({ default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a> }))
vi.mock('@/hooks/useUserTimezone', () => ({ useUserTimezone: () => ({ formatInTimezone: (d: string) => `fmt(${d})`, formatDateInTimezone: (d: string) => d }) }))
const lang = vi.hoisted(() => ({ language: 'en' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => lang, useLanguage: () => lang }))

import { summary } from '@/app/e2e/big-brother-league/fixtures'
import { BigBrotherCommissionerNow } from '@/components/big-brother/BigBrotherCommissionerNow'
import { BigBrotherReplacementPicker } from '@/components/big-brother/BigBrotherReplacementPicker'
import { VetoDecisionCard } from '@/app/big-brother/components/chimmy/VetoDecisionCard'

type Any = Record<string, any>
const house = (over: { cycle?: Any | null; home?: Any; config?: Any; [k: string]: unknown } = {}) => {
  const base = summary('commissioner') as Any
  const { cycle, home, config, ...rest } = over
  return {
    ...base, ...rest,
    cycle: cycle === null ? null : { ...base.cycle, ...cycle },
    home: { ...base.home, stage: 'playing', fantasyWeek: 5, lastEviction: null, ...home },
    config: { ...base.config, ...config },
  } as never
}

let fetchMock: ReturnType<typeof vi.fn>
beforeEach(() => {
  lang.language = 'en'
  fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ message: 'Done it.' }) }))
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })
const sent = () => fetchMock.mock.calls.map(([url, init]) => [String(url).split('/').pop(), JSON.parse((init as { body: string }).body)])

describe('the commissioner page', () => {
  it('while the games decide it, says there is nothing to do and offers no step to force', () => {
    render(<BigBrotherCommissionerNow leagueId="L" summary={house({ cycle: { phase: 'HOH_OPEN', hohRosterId: null } })} />)
    expect(screen.getByTestId('bb-commissioner-now').textContent).toContain('The Week 5 games decide the Head of Household')
    expect(screen.queryByTestId('bb-now-step')).toBeNull()
    expect(screen.queryByTestId('bb-now-undo')).toBeNull()
  })

  it('names the one step that moves the round, and asks before doing it', async () => {
    const onAction = vi.fn()
    render(<BigBrotherCommissionerNow leagueId="L" onAction={onAction} summary={house({ cycle: { phase: 'NOMINATION_OPEN', nominee1RosterId: null, nominee2RosterId: null } })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Nominate for the Head of Household' }))
    expect(fetchMock).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Yes: Nominate for the Head of Household' }))
    await screen.findByText('Done it.')
    expect(sent()).toEqual([['admin', { action: 'force_advance_week' }]])
    expect(onAction).toHaveBeenCalled()
  })

  const lastEviction = { week: 4, evictedRosterId: 'x1', nomineeRosterIds: ['x1'], votesByNominee: null, tied: false, nominatedByRosterId: 'x2', juryEnrolled: false, releasedPlayerCount: 9 }
  it('offers to undo the last eviction until the next Head of Household is decided, and not after', async () => {
    const names = { ...(summary('commissioner') as Any).rosterDisplayNames, x1: 'Casey' }
    const { rerender } = render(<BigBrotherCommissionerNow leagueId="L" summary={house({ rosterDisplayNames: names, cycle: { week: 5, phase: 'HOH_OPEN', hohRosterId: null }, home: { lastEviction } })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Undo the eviction of Casey' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes: Undo the eviction of Casey' }))
    await waitFor(() => expect(sent()).toEqual([['admin', { action: 'undo_eviction' }]]))
    rerender(<BigBrotherCommissionerNow leagueId="L" summary={house({ rosterDisplayNames: names, cycle: { week: 5, phase: 'NOMINATION_OPEN', hohRosterId: 'x2' }, home: { lastEviction } })} />)
    expect(screen.queryByTestId('bb-now-undo')).toBeNull()
    // At the finale the jury already has it.
    rerender(<BigBrotherCommissionerNow leagueId="L" summary={house({ rosterDisplayNames: names, cycle: { week: 4, closedAt: '2026-11-01T00:00:00Z', phase: 'JURY_UPDATE' }, home: { lastEviction, finaleClosesAt: '2026-12-01T00:00:00Z' } })} />)
    expect(screen.queryByTestId('bb-now-undo')).toBeNull()
  })

  it('during the vote: more time, the Veto again, and a tie only when the league leaves ties to the commissioner', () => {
    const vote = { phase: 'VOTING_OPEN' }
    const { rerender } = render(<BigBrotherCommissionerNow leagueId="L" summary={house({ cycle: vote })} />)
    expect(screen.getByTestId('bb-now-more-time')).toBeTruthy()
    expect(screen.getByTestId('bb-now-reopen-veto')).toBeTruthy()
    expect(screen.queryByTestId('bb-now-tie')).toBeNull()
    rerender(<BigBrotherCommissionerNow leagueId="L" summary={house({ cycle: vote, config: { evictionTieBreakMode: 'commissioner' } })} />)
    expect(within(screen.getByTestId('bb-now-tie')).getAllByRole('button')).toHaveLength(2)
  })

  it('a paused game offers to resume and hides the step', async () => {
    render(<BigBrotherCommissionerNow leagueId="L" summary={house({ paused: true, cycle: { phase: 'NOMINATION_OPEN' } })} />)
    expect(screen.queryByTestId('bb-now-step')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Resume the game' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes: Resume the game' }))
    await waitFor(() => expect(sent()).toEqual([['admin', { action: 'resume_week' }]]))
  })

  it('only a house run by hand is asked to start round 1', () => {
    const { rerender } = render(<BigBrotherCommissionerNow leagueId="L" summary={house({ cycle: null, home: { stage: 'waiting_for_draft' } })} />)
    expect(screen.queryByTestId('bb-now-start')).toBeNull()
    expect(document.body.textContent).toContain('Round 1 starts on its own once your league has drafted.')
    rerender(<BigBrotherCommissionerNow leagueId="L" summary={house({ cycle: null, home: { stage: 'by_hand' } })} />)
    expect(screen.getByTestId('bb-now-start')).toBeTruthy()
  })

  it('shows why the game refused, and reads in Spanish', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'The next Head of Household is already decided.' }) })
    render(<BigBrotherCommissionerNow leagueId="L" summary={house({ cycle: { phase: 'VETO_DRAW' } })} />)
    fireEvent.click(screen.getByRole('button', { name: 'Draw the Veto players' }))
    fireEvent.click(screen.getByRole('button', { name: 'Yes: Draw the Veto players' }))
    expect((await screen.findByRole('alert')).textContent).toBe('The next Head of Household is already decided.')
    cleanup()
    lang.language = 'es'
    render(<BigBrotherCommissionerNow leagueId="L" summary={house({ cycle: { phase: 'VETO_DRAW' } })} />)
    expect(document.body.textContent).toContain('Ronda 5 · Sorteo del Veto')
    expect(document.body.textContent).not.toMatch(/Round|Pause|Draw the/)
  })
})

describe('the replacement nominee', () => {
  const props = { leagueId: 'L', candidates: ['a', 'b'], nameOf: (id: string) => ({ a: 'Avery', b: 'Blake' })[id] ?? '', deadlineText: 'Thu 9 PM' }
  it('lists only who can go up, and saves the pick', async () => {
    const onDone = vi.fn()
    render(<BigBrotherReplacementPicker {...props} onDone={onDone} />)
    expect(screen.getAllByRole('radio')).toHaveLength(2)
    expect(document.body.textContent).toContain('You have until Thu 9 PM.')
    expect((screen.getByTestId('bb-save-replacement') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByLabelText('Blake'))
    fireEvent.click(screen.getByRole('button', { name: 'Put Blake on the block' }))
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(sent()).toEqual([['replacement', { replacementRosterId: 'b' }]])
  })
  it('keeps the pick and says so when it could not be saved', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    render(<BigBrotherReplacementPicker {...props} />)
    fireEvent.click(screen.getByLabelText('Avery'))
    fireEvent.click(screen.getByTestId('bb-save-replacement'))
    expect((await screen.findByRole('alert')).textContent).toMatch(/Could not save/)
    expect((screen.getByLabelText('Avery') as HTMLInputElement).checked).toBe(true)
  })
})

describe('the Veto decision', () => {
  const holding = (over: Any = {}) => ({ ...(summary('veto') as Any), ...over }) as never
  it('offers to save each nominee by name, with the real deadline', () => {
    render(<VetoDecisionCard leagueId="L" summary={holding({ vetoCanBeUsed: true })} onDone={() => {}} deadlineText="Thu 9 PM" />)
    expect(screen.getAllByRole('button', { name: /^Save / })).toHaveLength(2)
    expect(document.body.textContent).toContain('You have until Thu 9 PM.')
  })
  it('🛑 with nobody left to go up instead, does not offer a save the game would refuse', () => {
    render(<VetoDecisionCard leagueId="L" summary={holding({ vetoCanBeUsed: false })} onDone={() => {}} />)
    expect(screen.queryAllByRole('button', { name: /^Save / })).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Go to the vote' })).toBeTruthy()
  })
})
