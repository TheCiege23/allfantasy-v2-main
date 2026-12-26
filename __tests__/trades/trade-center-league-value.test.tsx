// @vitest-environment jsdom
/**
 * The Trade Center shows the LEAGUE value the grade is taken on, and says why it moved
 * (Guap, 2026-09-24). Before this, rows showed market value while the grade was computed from a
 * hidden composite, so a manager could never make the verdict add up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import React from 'react'

const rosterData = vi.hoisted(() => ({ current: null as unknown }))
vi.mock('@/components/core-app/screens/useLeagueRosters', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/components/core-app/screens/useLeagueRosters')>()
  return { ...actual, useLeagueRosters: () => ({ data: rosterData.current, state: 'idle' }) }
})

import { TradeCenter } from '@/components/core-app/screens/TradeCenter'
import { gradeTrade, withYourTeamLetter } from '@/lib/decision-os/trade/tradeGrade'
import { COMMS_OPEN_EVENT } from '@/components/core-app/comms/commsEvents'
import { routeRefreshClaimed } from '@/components/core-app/routeRefreshClaim'
import { decodeTradeDraft, tradeDeviceDraftKey } from '@/components/core-app/screens/tradeDeviceDraft'

const player = (id: string, name: string, position: string, value: number) => ({
  id, name, position, team: 'X', value, imageUrl: null, byeWeek: null, injuryStatus: null, stock: null, stockDelta: null,
})
const roster = (rosterId: string, ownerName: string, players: unknown[]) => ({
  rosterId, platformUserId: `u-${rosterId}`, players, picks: [], teamExternalId: `t-${rosterId}`,
  ownerName, avatarUrl: null, wins: 0, losses: 0, ties: 0, faabRemaining: null,
})

const fetchMock = vi.fn()

/* The engine's answer for Walker (RB 5,000) for McBride (TE 4,500) in a TE-premium league. */
const ANALYSIS = {
  percentDiff: 16,
  fairnessScore: 62,
  labels: { fairnessLabel: 'Slightly favors you', confidenceLabel: 'MEDIUM' },
  giveTotal: 5000,
  getTotal: 5928,
  valueBasis: {
    graded: 'league',
    label: 'Dynasty · 1QB · 12 teams · PPR · TE premium +0.5',
    scoringAdjusted: true,
    needAdjusted: true,
    needGap: null,
  },
  players: {
    give: [{ name: 'Kenneth Walker', position: 'RB', marketValue: 5000, leagueValue: 5000, valueAdjustments: [], pricedSource: 'fantasycalc' }],
    get: [
      {
        name: 'Trey McBride',
        position: 'TE',
        marketValue: 4500,
        leagueValue: 5928,
        pricedSource: 'fantasycalc',
        valueAdjustments: [
          { kind: 'scoring', factor: 1.145, reason: 'TE receptions are worth 1.5 here vs 1 on the chart' },
          { kind: 'need', factor: 1.15, reason: 'you cannot fill 1 TE slot and there is no TE available on waivers' },
        ],
      },
    ],
  },
}

beforeEach(() => {
  window.localStorage.clear()
  rosterData.current = {
    rosters: [
      roster('r1', 'You', [player('p1', 'Kenneth Walker', 'RB', 5000)]),
      roster('r2', 'Matt Jones', [player('p9', 'Trey McBride', 'TE', 4500)]),
    ],
    viewerRosterId: 'r1',
    viewerTeamRosterId: 'r1',
  }
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false }),
  })
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (url: string) =>
    String(url).includes('/api/trade-value/analyze')
      ? { ok: true, status: 200, json: async () => ANALYSIS }
      : { ok: false, status: 500, json: async () => ({}) },
  )
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => vi.unstubAllGlobals())

async function analyze(container: HTMLElement) {
  fireEvent.click(screen.getByLabelText('Add Kenneth Walker'))
  fireEvent.click([...document.querySelectorAll<HTMLButtonElement>('.af-tc-partner-chip')].find((b) => b.textContent === 'Matt Jones')!)
  fireEvent.click(screen.getByLabelText('Add Trey McBride'))
  await act(async () => {
    fireEvent.click(container.querySelector<HTMLButtonElement>('.af-tc-stepbar-primary')!)
  })
}

describe('🛑 the page shows the numbers the grade is taken on', () => {
  const mcBrideGrade = () => {
    const grade = gradeTrade({ giveValue: 5000, getValue: 5153, giveMarket: 5000, getMarket: 4500,
      unpriced: 0, giveCount: 1, getCount: 1, basis: ANALYSIS.valueBasis.label,
      scoringApplied: true, needApplied: false, needGap: null,
      lines: [{ side: 'give', name: 'Kenneth Walker', marketValue: 5000, leagueValue: 5000 },
        { side: 'get', name: 'Trey McBride', marketValue: 4500, leagueValue: 5153 }], moves: [] })
    if (!grade.graded) throw new Error('expected the complete trade to be graded')
    return { ...grade, rosterFit: { giveValue: 5000, getValue: 5928, percentDiff: 16,
      moves: [{ side: 'get' as const, name: 'Trey McBride', base: 4500, leagueValue: 5928,
        reasons: ['you cannot fill 1 TE slot and there is no TE available on waivers'] }] } }
  }
  const serve = (grade: unknown) => fetchMock.mockImplementation(async (url: string) => String(url).includes('/api/trade-value/analyze')
    ? { ok: true, status: 200, json: async () => ({ ...ANALYSIS,
        percentDiff: 3, getTotal: 5153, grade,
        valueBasis: { ...ANALYSIS.valueBasis, needAdjusted: false },
        players: { ...ANALYSIS.players, get: [{ ...ANALYSIS.players.get[0], leagueValue: 5153,
          valueAdjustments: [ANALYSIS.players.get[0].valueAdjustments[0]] }] },
      }) }
    : { ok: false, status: 500, json: async () => ({}) })

  it('grades your trade for your team and keeps the market letter and asset totals beside it (2026-10-10)', async () => {
    // An empty TE slot nobody on waivers can fill: +3 on league value (C), +16 for this roster (B).
    serve(withYourTeamLetter(mcBrideGrade()))
    const { container } = render(<TradeCenter league={{ id: 'grade-fit-your-team', name: 'L', format: 'Dynasty', teamCount: 12 }} />)
    await analyze(container)
    expect([...container.querySelectorAll('.af-tc-grade-letter')].map(el => el.textContent)).toEqual(['B', 'C', 'C'])
    expect(screen.getByTestId('trade-grade-market').textContent).toContain('C')
    // The totals stay the league values the lines add up to.
    expect(container.querySelector('.af-tc-stepbar-totals')!.textContent).toContain('Get 5,153')
    expect(screen.getByTestId('trade-roster-fit').textContent).toContain('used for your grade')
    expect(screen.getByTestId('trade-roster-fit').textContent).toContain('for your team. You cannot fill 1 TE slot')
    expect(screen.getByTestId('trade-value-grade-basis').textContent).toContain('Your grade is for your team')
  })

  /*
   * Seen on the live site 2026-12-25: the letters sat about 2,400px below the top of the result, under
   * the suggestions and the charts, and were printed a second time as a line of text above the boxes.
   */
  it('puts the letters first in the result, once, ahead of the advice and the charts', async () => {
    fetchMock.mockImplementation(async (url: string) => String(url).includes('/api/trade-value/analyze')
      ? { ok: true, status: 200, json: async () => ({ ...ANALYSIS, percentDiff: 3, getTotal: 5153,
          grade: { ...withYourTeamLetter(mcBrideGrade()), standingNotes: { you: 'You are playing for this season, so this counts for more.' } },
          tradeAdvice: { headline: 'Counter the offer', reasons: ['Ask for a little more.'] } }) }
      : { ok: false, status: 500, json: async () => ({}) })
    const { container } = render(<TradeCenter league={{ id: 'grade-letters-first', name: 'L', format: 'Dynasty', teamCount: 12 }} />)
    await analyze(container)
    const verdict = container.querySelector('.af-tc-verdict:not(.af-tc-verdict--pending)')!
    const at = (selector: string) => {
      const el = verdict.querySelector(selector)
      expect(el, selector).not.toBeNull()
      return [...verdict.querySelectorAll('*')].indexOf(el!)
    }
    // The heading, then the letters: nothing sits between them.
    expect(verdict.children[1].className).toContain('af-tc-verdict-row')
    expect(verdict.children[1].querySelectorAll('.af-tc-grade-letter')).toHaveLength(3)
    // What moved a letter, and how it was graded, follow it; the advice comes after both.
    expect(at('.af-tc-verdict-row')).toBeLessThan(at('[data-testid="trade-standing-notes"]'))
    expect(at('[data-testid="trade-standing-notes"]')).toBeLessThan(at('.af-tc-grade-method'))
    expect(at('.af-tc-grade-method')).toBeLessThan(at('[data-testid="trade-decision-advice"]'))
    // One set of letters, not two.
    expect(verdict.querySelectorAll('[data-testid="trade-grade-row"]')).toHaveLength(1)
    expect(verdict.textContent).not.toContain('Your grade, for your team B')
  })

  it('shows a Chimmy reaction in each team\'s letter box, and none on the market letter', async () => {
    serve(withYourTeamLetter(mcBrideGrade()))
    const { container } = render(<TradeCenter league={{ id: 'grade-reactions', name: 'L', format: 'Dynasty', teamCount: 12 }} />)
    await analyze(container)
    const boxes = [...container.querySelectorAll('.af-tc-grade')]
    expect(boxes[0].textContent).not.toContain('Nice edge')
    fireEvent.click(screen.getByRole('checkbox', { name: /Chimmy reactions/, hidden: true }))
    expect(boxes[0].textContent).toContain('Nice edge')
    expect(boxes[1].textContent).toBe('CMarket')
    expect(boxes[2].textContent).toContain('Fair exchange')
    fireEvent.click(screen.getByRole('checkbox', { name: /Chimmy reactions/, hidden: true }))
  })

  /*
   * Reported 2026-11-11: the phone bar read Get 8,433 / +1,679 while the counter sentence under the
   * same grade said "reduces the quoted gap from 1,731" — the 52 the grade credits for an open roster
   * spot was in the grade's totals and missing from the page's.
   */
  it('every total includes the roster-spot credit the grade includes, on the side the grade put it', async () => {
    const base = mcBrideGrade()
    serve({ ...base, getValue: base.getValue + 52, rosterSpot: { side: 'get', spots: 1, valuePerSpot: 52, value: 52 } })
    const { container } = render(<TradeCenter league={{ id: 'grade-roster-spot', name: 'L', format: 'Dynasty', teamCount: 12 }} />)
    await analyze(container)
    const bar = container.querySelector('.af-tc-stepbar-totals')!.textContent!
    expect(bar).toContain('Get 5,205')
    expect(bar).toContain('Send 5,000')
    expect(bar).toContain('+205')
    // The side bar says why its total is above the rows, so they still add up.
    expect(screen.getByTestId('trade-side-roster-spot').textContent).toContain('incl. open roster spot')
    expect(screen.getByTestId('trade-side-roster-spot').textContent).toContain('52')
  })

  it('keeps a league-value headline when the grade is not a your-team grade', async () => {
    serve(mcBrideGrade())
    const { container } = render(<TradeCenter league={{ id: 'grade-fit-market', name: 'L', format: 'Dynasty', teamCount: 12 }} />)
    await analyze(container)
    expect([...container.querySelectorAll('.af-tc-grade-letter')].map(el => el.textContent)).toEqual(['C', 'C'])
    expect(screen.queryByTestId('trade-grade-market')).toBeNull()
    expect(screen.getByTestId('trade-value-grade-basis').textContent).not.toMatch(/Roster fit does not change the letter/)
  })
  it('offers an explicit resume after remount, without treating an old proposal as a fresh trade', async () => {
    const league = { id: 'recovery-league', name: 'L', format: 'Dynasty', teamCount: 12 }
    const view = render(<TradeCenter league={league} viewerId="account-a" />)
    await analyze(view.container)
    expect(view.container.querySelector('.af-tc-verdict')).not.toBeNull()
    const stored = decodeTradeDraft(JSON.parse(window.localStorage.getItem(tradeDeviceDraftKey('account-a', league.id, true)!)!))
    expect(stored?.give[0]).toMatchObject({ kind: 'player', playerId: 'p1', name: 'Kenneth Walker' })
    expect(stored?.get[0]).toMatchObject({ playerId: 'p9', name: 'Trey McBride' })
    expect(stored?.partnerRosterId).toBe('r2')
    view.unmount()
    const recovered = render(<TradeCenter league={league} viewerId="account-a" />)
    expect(screen.queryByRole('button', { name: 'Remove Kenneth Walker', exact: true })).toBeNull()
    expect(screen.getByText(/An unfinished proposal is saved on this device/)).toBeTruthy()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Resume unfinished proposal' })))
    expect(screen.getByRole('button', { name: 'Remove Kenneth Walker', exact: true })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Remove Trey McBride', exact: true })).toBeTruthy()
    expect(recovered.container.querySelector('.af-tc-verdict')).toBeNull()
    await act(async () => fireEvent.click(recovered.container.querySelector<HTMLButtonElement>('.af-tc-stepbar-primary')!))
    const calls = fetchMock.mock.calls.filter(([url]) => url === '/api/trade-value/analyze')
    expect(JSON.parse(calls.at(-1)![1].body).opponentTeamExternalId).toBe('t-r2')
  })
  it('clears a previous account or league proposal without overwriting its recovery copy', async () => {
    const league = { id: 'isolation-league', name: 'L', format: 'Dynasty', teamCount: 12 }
    const view = render(<TradeCenter league={league} viewerId="account-a" />)
    fireEvent.click(screen.getByLabelText('Add Kenneth Walker'))
    const original = window.localStorage.getItem(tradeDeviceDraftKey('account-a', league.id, true)!)
    await act(async () => view.rerender(<TradeCenter league={league} viewerId="account-b" />))
    expect(screen.queryByRole('button', { name: 'Remove Kenneth Walker', exact: true })).toBeNull()
    expect(window.localStorage.getItem(tradeDeviceDraftKey('account-a', league.id, true)!)).toBe(original)
    await act(async () => view.rerender(<TradeCenter league={league} viewerId="account-a" />))
    expect(screen.queryByRole('button', { name: 'Remove Kenneth Walker', exact: true })).toBeNull()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Resume unfinished proposal' })))
    expect(screen.getByRole('button', { name: 'Remove Kenneth Walker', exact: true })).toBeTruthy()
    await act(async () => view.rerender(<TradeCenter league={{ ...league, id: 'other-league' }} viewerId="account-a" />))
    expect(screen.queryByRole('button', { name: 'Remove Kenneth Walker', exact: true })).toBeNull()
    expect(decodeTradeDraft(JSON.parse(window.localStorage.getItem(tradeDeviceDraftKey('account-a', league.id, true)!)!))).toEqual(decodeTradeDraft(JSON.parse(original!)))
  })
  it('never restores a legacy league-only device draft to a different account', async () => {
    const league = { id: 'legacy-league', name: 'L', format: 'Dynasty', teamCount: 12 }
    window.localStorage.setItem(`af-trade-draft:${league.id}`, JSON.stringify({ give: [{ kind: 'faab', amount: 10 }], get: [] }))
    render(<TradeCenter league={league} viewerId="account-b" />)
    await act(async () => fireEvent.click(screen.getByText('Restore draft')))
    expect(screen.getByText(/No saved draft for this league/)).toBeTruthy()
    expect(decodeTradeDraft({ give: [{ kind: 'faab', amount: null }], get: [] })).toBeNull()
  })
  it('does not apply an in-flight analysis to a changed proposal', async () => {
    let complete!: (value: unknown) => void
    fetchMock.mockImplementation(async (url: string) => url === '/api/trade-value/analyze'
      ? new Promise(resolve => { complete = resolve }) : { ok: false, status: 500, json: async () => ({}) })
    const view = render(<TradeCenter league={{ id: 'pending-analysis', name: 'L', format: 'Dynasty', teamCount: 12 }} viewerId="account-a" />)
    await analyze(view.container)
    expect(view.container.querySelector('[aria-busy="true"]')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Remove Kenneth Walker', exact: true }))
    await act(async () => { complete({ ok: true, status: 200, json: async () => ANALYSIS }) })
    expect(view.container.querySelector('.af-tc-verdict')).toBeNull()
    expect(screen.getByRole('button', { name: 'Remove Trey McBride', exact: true })).toBeTruthy()
  })
  it('discloses device recovery failure without reporting a successful save', async () => {
    const storage = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('Storage unavailable') })
    try {
      render(<TradeCenter league={{ id: 'private-device', name: 'L', format: 'Dynasty', teamCount: 12 }} viewerId="account-a" />)
      fireEvent.click(screen.getByLabelText('Add Kenneth Walker'))
      expect(screen.getByText(/Device recovery is unavailable/)).toBeTruthy()
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save draft', exact: true })))
      expect(screen.getByText(/Nothing could store this draft/)).toBeTruthy()
    } finally { storage.mockRestore() }
  })
  it('discards a delayed account draft after the manager changes account and starts another proposal', async () => {
    const league = { id: 'stale-restore', name: 'L', format: 'Dynasty', teamCount: 12 }
    const view = render(<TradeCenter league={league} viewerId="account-a" />)
    let complete!: (value: unknown) => void
    fetchMock.mockImplementation(async (url: string) => String(url).startsWith('/api/league/trades-panel')
      ? new Promise(resolve => { complete = resolve }) : { ok: false, status: 500, json: async () => ({}) })
    await act(async () => fireEvent.click(screen.getByText('Restore draft')))
    expect(typeof complete).toBe('function')
    await act(async () => view.rerender(<TradeCenter league={league} viewerId="account-b" />))
    fireEvent.click(screen.getByLabelText('Add Kenneth Walker'))
    const payload = { give: [{ kind: 'faab', amount: 10 }], get: [{ kind: 'faab', amount: 20 }] }
    expect(decodeTradeDraft(payload)).not.toBeNull()
    await act(async () => { complete({ ok: true, json: async () => ({ draft: { payload } }) }) })
    expect(screen.getByRole('button', { name: 'Remove Kenneth Walker', exact: true })).toBeTruthy()
    expect(screen.queryByText(/Draft restored from your account/)).toBeNull()
  })
  it('keeps same-name players on opposite sides on their own analyzed values', async () => {
    rosterData.current = {
      rosters: [roster('r1', 'You', [player('d1', 'Same Name', 'DL', 134)]),
        roster('r2', 'Matt Jones', [player('b1', 'Same Name', 'DB', 500)])],
      viewerRosterId: 'r1', viewerTeamRosterId: 'r1',
    }
    fetchMock.mockImplementation(async (url: string) => String(url).includes('/api/trade-value/analyze')
      ? { ok: true, status: 200, json: async () => ({ ...ANALYSIS, players: {
        give: [{ name: 'Same Name', playerId: 'd1', position: 'DL', marketValue: 134, leagueValue: 129 }],
        get: [{ name: 'Same Name', playerId: 'b1', position: 'DB', marketValue: 500, leagueValue: 550 }],
      } }) } : { ok: false, status: 500, json: async () => ({}) })
    const { container } = render(<TradeCenter league={{ id: `l-${Math.random()}`, name: 'L', format: 'Dynasty IDP', teamCount: 16 }} />)
    fireEvent.click(screen.getAllByLabelText('Add Same Name')[0])
    fireEvent.click([...document.querySelectorAll<HTMLButtonElement>('.af-tc-partner-chip')].find(b => b.textContent === 'Matt Jones')!)
    fireEvent.click(screen.getAllByLabelText('Add Same Name')[0])
    await act(async () => fireEvent.click(container.querySelector<HTMLButtonElement>('.af-tc-stepbar-primary')!))
    const rows = [...container.querySelectorAll<HTMLElement>('.af-tc-row')].filter(row => row.querySelector('.af-tc-remove'))
    expect(rows.find(row => row.querySelector('.af-tc-pos')?.textContent === 'DL')?.querySelector('.af-tc-row-value')?.textContent).toContain('129')
    expect(rows.find(row => row.querySelector('.af-tc-pos')?.textContent === 'DB')?.querySelector('.af-tc-row-value')?.textContent).toContain('550')
  })
  it('pauses whole-route polling while a proposal is being edited and releases on unmount', () => {
    expect(routeRefreshClaimed()).toBe(false)
    const view = render(<TradeCenter league={{ id: `l-${Math.random()}`, name: 'L', format: 'Dynasty', teamCount: 12 }} />)
    fireEvent.click(screen.getByLabelText('Add Kenneth Walker'))
    expect(routeRefreshClaimed()).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Remove Kenneth Walker', exact: true }))
    expect(routeRefreshClaimed()).toBe(false)
    fireEvent.click(screen.getByLabelText('Add Kenneth Walker'))
    view.unmount()
    expect(routeRefreshClaimed()).toBe(false)
  })
  it('pauses route polling while the first asset picker is open, before a player is selected', () => {
    expect(routeRefreshClaimed()).toBe(false)
    const view = render(<TradeCenter league={{ id: `l-${Math.random()}`, name: 'L', format: 'Dynasty', teamCount: 12 }} />)
    fireEvent.click(document.querySelector<HTMLButtonElement>(".af-tc-team[data-side='give'] .af-tc-add")!)
    expect(routeRefreshClaimed()).toBe(true)
    fireEvent.click(screen.getAllByRole('button', { name: 'Close', exact: true })[0])
    expect(routeRefreshClaimed()).toBe(false)
    view.unmount()
    expect(routeRefreshClaimed()).toBe(false)
  })
  it('a withheld shared grade suppresses legacy scores, confidence, meters and balancing advice', async () => {
    fetchMock.mockImplementation(async (url: string) => String(url).includes('/api/trade-value/analyze')
      ? { ok: true, status: 200, json: async () => ({ ...ANALYSIS, fairnessScore: 100,
        labels: { fairnessLabel: 'Even', confidenceLabel: 'MEDIUM' },
        grade: { graded: false, reason: 'One asset has no recorded value.', basis: null },
        tradeIntelligence: { why: 'Even · Confidence 72%.', whoWinsLongTerm: 'even', rebalanceSuggestions: ['Ask for a star to balance it.'] },
      }) } : { ok: false, status: 500, json: async () => ({}) })
    const { container } = render(<TradeCenter league={{ id: `l-${Math.random()}`, name: 'L', format: 'Dynasty', teamCount: 12 }} />)
    await analyze(container)
    const verdict = container.querySelector('.af-tc-verdict:not(.af-tc-verdict--pending)')!
    expect(verdict.textContent).toContain('Grade unavailable')
    expect(verdict.textContent).toContain('One asset has no recorded value.')
    // The reason takes the letters' place at the top.
    expect(verdict.children[1].textContent).toContain('Grade unavailable')
    expect(verdict.children[2].textContent).toContain('One asset has no recorded value.')
    expect(verdict.querySelector('.af-tc-score-num')).toBeNull()
    expect(verdict.querySelector('.af-tc-conf')).toBeNull()
    expect(verdict.querySelector('.af-tc-track-wrap')).toBeNull()
    expect(verdict.querySelector('.af-tc-grade')).toBeNull()
    expect(container.querySelector('.af-tc-dos')!.textContent).not.toMatch(/Confidence 72|Ask for a star/)
    const listener = vi.fn()
    window.addEventListener(COMMS_OPEN_EVENT, listener)
    fireEvent.click(screen.getByRole('button', { name: 'Ask Chimmy to explain' }))
    window.removeEventListener(COMMS_OPEN_EVENT, listener)
    expect(listener).toHaveBeenCalledOnce()
    expect((listener.mock.calls[0][0] as CustomEvent).detail.prefill).toContain('The proposal grade is unavailable.')
    expect((listener.mock.calls[0][0] as CustomEvent).detail.prefill).not.toContain('The analyzer says: Even')
  })
  it('shows future cap failure beside a value grade with stored contract terms', async () => {
    fetchMock.mockImplementation(async (url: string) => String(url).includes('/api/trade-value/analyze')
      ? { ok: true, status: 200, json: async () => ({ ...ANALYSIS, salaryCap: {
        status: 'evaluated', legal: false, contracts: [{ side: 'get', name: 'Trey McBride', salary: 30, expires: 2027 }],
        impact: { years: [{ capYear: 2027, fromCapHit: 110, fromCap: 100, toCapHit: 60, toCap: 100, fromLegal: false, toLegal: true }] },
      } }) } : { ok: false, status: 500, json: async () => ({}) })
    const { container } = render(<TradeCenter league={{ id: `l-${Math.random()}`, name: 'L', format: 'Dynasty', teamCount: 12 }} />)
    await analyze(container)
    const verdict = container.querySelector('.af-tc-verdict:not(.af-tc-verdict--pending)')!.textContent!
    expect(verdict).toContain('Salary-cap affordability')
    expect(verdict).toContain('salary 30 through 2027')
    expect(verdict).toContain('Your post-trade cap room -10')
    expect(verdict).toContain('Fails cap or floor rules')
  })
  it('discloses unavailable cap inputs instead of implying an affordable trade', async () => {
    fetchMock.mockImplementation(async (url: string) => String(url).includes('/api/trade-value/analyze')
      ? { ok: true, status: 200, json: async () => ({ ...ANALYSIS, salaryCap: { status: 'unavailable', reason: 'Missing owned contract.' } }) }
      : { ok: false, status: 500, json: async () => ({}) })
    const { container } = render(<TradeCenter league={{ id: `l-${Math.random()}`, name: 'L', format: 'Dynasty', teamCount: 12 }} />)
    await analyze(container)
    expect(screen.getByText(/Missing owned contract/).textContent).toContain('value grade does not establish cap legality')
  })
  const withDepth = () => {
    const data = rosterData.current as { rosters: Array<{ players: unknown[] }> }
    data.rosters[1]!.players.push(player('p10', 'Depth Receiver', 'WR', 300))
  }
  const planned = (over: object = {}) => ({ action: 'counter', headline: 'Counter the offer', reasons: [], leagueValuePct: -6, you: null, partner: null,
    counterPlan: { partner: 'Matt Jones', partnerRosterId: 'r2', helps: 'you', note: { kind: 'fewer' }, counters: [{ move: 'ask_player', added: 'Depth Receiver', removed: null,
      letter: 'C', partnerLetter: 'C', leagueValuePct: 0, give: [{ kind: 'player', id: 'p1', name: 'Kenneth Walker' }],
      get: [{ kind: 'player', id: 'p9', name: 'Trey McBride' }, { kind: 'player', id: 'p10', name: 'Depth Receiver' }], ...over }] } })
  const serveAdvice = (tradeAdvice: unknown, more: object = {}) => fetchMock.mockImplementation(async (url: string) => String(url).includes('/api/trade-value/analyze')
    ? { ok: true, status: 200, json: async () => ({ ...ANALYSIS, ...more, tradeAdvice }) } : { ok: false, status: 500, json: async () => ({}) })

  it('puts a suggested change on the right side, clears the previous verdict and grades the new trade', async () => {
    withDepth()
    serveAdvice(planned())
    const { container } = render(<TradeCenter league={{ id: `l-${Math.random()}`, name: 'L', format: 'Dynasty', teamCount: 12 }} />)
    await analyze(container)
    expect(screen.getByText('Ask Matt Jones to add Depth Receiver.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Use this change' }))
    expect(container.querySelector(".af-tc-team[data-side='get']")!.textContent).toContain('Depth Receiver')
    expect(container.querySelector(".af-tc-team[data-side='give']")!.textContent).toContain('Kenneth Walker')
    expect(container.querySelector('.af-tc-verdict')).toBeNull()
    await act(async () => { fireEvent.click(container.querySelector<HTMLButtonElement>('.af-tc-stepbar-primary')!) })
    const calls = fetchMock.mock.calls.filter(([url]) => String(url).includes('/api/trade-value/analyze'))
    const submitted = JSON.parse(calls.at(-1)![1].body)
    expect(submitted.sideGet).toHaveLength(2)
    expect(submitted.sideGet).toContainEqual(expect.objectContaining({ kind: 'player', name: 'Depth Receiver', playerId: 'p10' }))
    expect(submitted.sideGive).toHaveLength(1)
  })

  it('🛑 suggests changes in one place only: no second list from the old price-only search', async () => {
    withDepth()
    serveAdvice(planned(), { counterOffers: [{ addTo: 'get', name: 'Old Idea' }],
      tradeIntelligence: { alternateTargets: [{ name: 'Price List Player', position: 'WR', marketValue: 900 }], rebalanceSuggestions: [] } })
    const { container } = render(<TradeCenter league={{ id: `l-${Math.random()}`, name: 'L', format: 'Dynasty', teamCount: 12 }} />)
    await analyze(container)
    expect(screen.getAllByTestId('trade-ideas')).toHaveLength(1)
    expect(container.textContent).not.toMatch(/Old Idea|Price List Player|Make it more even|Ways to even it out/)
  })

  it('before analysis every row is its market value; after, the league value — with the market beside it', async () => {
    const { container } = render(<TradeCenter league={{ id: `l-${Math.random()}`, name: 'L', format: 'Dynasty', teamCount: 12 }} />)
    fireEvent.click(screen.getByLabelText('Add Kenneth Walker'))
    expect(container.querySelector('.af-tc-stepbar-totals')!.textContent).toContain('Send 5,000')

    fireEvent.click([...document.querySelectorAll<HTMLButtonElement>('.af-tc-partner-chip')].find((b) => b.textContent === 'Matt Jones')!)
    fireEvent.click(screen.getByLabelText('Add Trey McBride'))
    await act(async () => {
      fireEvent.click(container.querySelector<HTMLButtonElement>('.af-tc-stepbar-primary')!)
    })

    const review = container.querySelector('.af-tc-builder')!.textContent ?? ''
    expect(review).toContain('5,928')
    expect(review).toContain('base 4,500')
    // The totals add up to the grade's totals, not to the market prices.
    expect(container.querySelector('.af-tc-stepbar-totals')!.textContent).toContain('Get 5,928')
  })

  it('the verdict names what it is graded on, and lists every move with its reason', async () => {
    const { container } = render(<TradeCenter league={{ id: `l-${Math.random()}`, name: 'L', format: 'Dynasty', teamCount: 12 }} />)
    await analyze(container)
    const verdict = container.querySelector('.af-tc-verdict:not(.af-tc-verdict--pending)')!.textContent ?? ''
    expect(verdict).toContain('Graded on league value')
    expect(verdict).toContain('Dynasty · 1QB · 12 teams · PPR · TE premium +0.5')
    expect(verdict).toContain('Why the values moved')
    expect(verdict).toContain('+15% you cannot fill 1 TE slot and there is no TE available on waivers')
    expect(verdict).toContain('TE receptions are worth 1.5 here vs 1 on the chart')
    // A player nothing moved is not listed as moved.
    expect(container.querySelector('.af-tc-moves')!.textContent).not.toContain('Kenneth Walker')
  })

  it('when roster need could not be read, the verdict says so rather than implying it was priced', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      String(url).includes('/api/trade-value/analyze')
        ? {
            ok: true,
            status: 200,
            json: async () => ({
              ...ANALYSIS,
              valueBasis: { ...ANALYSIS.valueBasis, needAdjusted: false, needGap: 'which of these teams is yours — claim your team' },
            }),
          }
        : { ok: false, status: 500, json: async () => ({}) },
    )
    const { container } = render(<TradeCenter league={{ id: `l-${Math.random()}`, name: 'L', format: 'Dynasty', teamCount: 12 }} />)
    await analyze(container)
    expect(container.querySelector('.af-tc-moves')!.textContent).toContain(
      'Roster need was not priced: we could not see which of these teams is yours',
    )
  })
})


describe('pick quote recovery parity', () => {
  const league = { id: 'pick-parity', name: 'L', format: 'Dynasty', teamCount: 12 }
  function savedProposal() {
    window.localStorage.setItem(tradeDeviceDraftKey('account-a', league.id, true)!, JSON.stringify({
      give: [{ kind: 'pick', year: 2027, round: 2, label: '2027 second', value: 456 }],
      get: [{ kind: 'player', playerId: 'dk', name: 'DK Metcalf', position: 'WR', team: 'PIT', value: 1801 }],
      partnerRosterId: 'r2',
    }))
  }
  it('replaces a recovered 456 quote with 1,585 before analysis and preserves the totals after analysis', async () => {
    savedProposal()
    rosterData.current = { ...(rosterData.current as object),
      pickPreviewBook: { leagueId: league.id, values: { '2027:2': 1585 } } }
    const grade = gradeTrade({ giveValue: 1585, getValue: 1801, giveMarket: 1585, getMarket: 1801, giveCount: 1, getCount: 1,
      unpriced: 0, basis: 'Dynasty', scoringApplied: false, needApplied: false, needGap: null,
      moves: [], lines: [{ side: 'give', name: '2027 Round 2', marketValue: 1585, leagueValue: 1585 },
        { side: 'get', name: 'DK Metcalf', marketValue: 1801, leagueValue: 1801 }] })
    fetchMock.mockImplementation(async (url: string) => String(url).includes('/api/trade-value/analyze')
      ? { ok: true, status: 200, json: async () => ({ ...ANALYSIS, grade, giveTotal: 1585, getTotal: 1801,
          players: { give: [{ name: '2027 Round 2', position: 'PICK', marketValue: 1585, leagueValue: 1585, pricedSource: 'pick' }],
            get: [{ name: 'DK Metcalf', position: 'WR', marketValue: 1801, leagueValue: 1801, pricedSource: 'fantasycalc' }] } }) }
      : { ok: false, status: 500, json: async () => ({}) })
    const view = render(<TradeCenter league={league} viewerId="account-a" />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Resume unfinished proposal' })))
    const totals = view.container.querySelector('.af-tc-stepbar-totals')!
    expect(totals.textContent).toContain('Send 1,585')
    expect(totals.textContent).toContain('Get 1,801')
    expect(totals.textContent).not.toContain('456')
    await act(async () => fireEvent.click(view.container.querySelector<HTMLButtonElement>('.af-tc-stepbar-primary')!))
    expect(totals.textContent).toContain('Send 1,585')
    expect(totals.textContent).toContain('Get 1,801')
    expect([...view.container.querySelectorAll('.af-tc-grade-letter')].map(el => el.textContent)).toEqual(['B', 'D'])
  })
  it('refreshes a resumed pick when the server quote changes', async () => {
    savedProposal()
    rosterData.current = { ...(rosterData.current as object), pickPreviewBook: { leagueId: league.id, values: { '2027:2': 1585 } } }
    const view = render(<TradeCenter league={league} viewerId="account-a" />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Resume unfinished proposal' })))
    rosterData.current = { ...(rosterData.current as object), pickPreviewBook: { leagueId: league.id, values: { '2027:2': 1620 } } }
    view.rerender(<TradeCenter league={league} viewerId="account-a" />)
    expect(view.container.querySelector('.af-tc-stepbar-totals')!.textContent).toContain('Send 1,620')
  })
  it('ignores an old league book instead of trusting the saved 456 quote', async () => {
    savedProposal()
    rosterData.current = { ...(rosterData.current as object), pickPreviewBook: { leagueId: 'another-league', values: { '2027:2': 1585 } } }
    const view = render(<TradeCenter league={league} viewerId="account-a" />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Resume unfinished proposal' })))
    const totals = view.container.querySelector('.af-tc-stepbar-totals')!.textContent!
    expect(totals).not.toContain('456')
    expect(totals).not.toContain('1,585')
    expect(totals).toContain('Send —')
  })
})
