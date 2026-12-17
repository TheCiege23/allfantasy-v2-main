import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { configure, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react'
import { RookieLotteryBoard } from '@/components/draft/RookieLotteryBoard'
import { setAppIntlLanguage } from '@/lib/i18n/appLocale'
import { drawRookieBalls, rookieBallOdds, rookieLotteryPlan } from '@/lib/rookie-order/rookieBallLottery'
import { rookieLotteryBroadcast } from '@/lib/rookie-order/rookieLotteryBroadcast'

const first = Date.parse('2028-01-03T00:00:00Z')
const teams = [
  { rosterId: 'a', displayName: 'Anaheim' },
  { rosterId: 'b', displayName: 'Baltimore' },
  { rosterId: 'c', displayName: 'Colorado' },
  { rosterId: 'd', displayName: 'Detroit' },
]
const odds = rookieBallOdds(teams, 'nba_2027').map((row, i) => ({ ...row, ...teams[i], record: `${i}-${14 - i}`, pointsFor: 1000 + i, limit: null }))
const official = drawRookieBalls({ eligible: teams, playoff: [{ rosterId: 'z', displayName: 'Zurich' }], format: 'nba_2027', randomIndex: () => 0, runAt: new Date(first).toISOString() })
const [six] = official.revealOffsetsMs!
const preview = {
  season: 2028, activeSpecialMode: 'nba_lottery', seasonComplete: true, ready: true, ballCount: 8, drawCount: 4, format: 'nba_2027', ranking: 'record', protectedTeams: 1, protectedFloor: 3, odds,
  scheduledAt: null, warning: null, chatPosted: false,
  broadcast: rookieLotteryBroadcast(null, first),
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
function json(payload: object) { return { ok: true, json: async () => payload } }

// A busy CI box can take longer than the default second to settle the first read.
configure({ asyncUtilTimeout: 15_000 })

describe('rookie lottery room', () => {
  it('shows only the picks released so far, with every team’s balls', async () => {
    const partial = rookieLotteryBroadcast(official, first + six + 1)
    vi.stubGlobal('fetch', vi.fn(async () => json({ ...preview, isCommissioner: false, broadcast: partial })))
    const page = render(<RookieLotteryBoard leagueId="league" />)
    expect((await page.findByText('Live draw')).getAttribute('role')).toBe('status')
    expect(page.queryByRole('button', { name: 'Start the draw' })).toBeNull()
    const ladder = within(page.getByRole('list', { name: 'Lottery picks' })).getAllByRole('listitem').map(row => row.textContent)
    expect(ladder[3]).toContain(official.lotteryDraws[3].displayName)
    expect(ladder.slice(0, 3).join()).not.toMatch(/Anaheim|Baltimore|Colorado|Detroit/)
    expect(page.queryByText('Full rookie draft order')).toBeNull()
    const rows = within(page.getByRole('table')).getAllByRole('row').slice(1)
    expect(rows.map(row => row.querySelectorAll('td')[0].textContent)).toEqual(['2', '3', '2', '1'])
  })

  it('tells each manager their balls, their chance and the furthest they can fall', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({
      ...preview, isCommissioner: false, viewerRosterIds: ['a'], pickOwners: { c: { rosterId: 'a', name: 'Anaheim' } },
    })))
    const page = render(<RookieLotteryBoard leagueId="league" />)
    const card = (await page.findByRole('heading', { name: 'Your balls' })).parentElement!
    expect(card.textContent).toContain('2 balls')
    expect(card.textContent).toContain('25%')
    expect(card.textContent).toContain('0-14 record, ranked 1 of 4')
    expect(card.textContent).toContain('cannot pick later than 1.03')
    expect(card.textContent).toContain('You own this pick from Colorado.')
  })

  it('writes chances the way the rest of the page writes numbers in Spanish', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ ...preview, isCommissioner: false })))
    setAppIntlLanguage('es')
    try {
      const page = render(<RookieLotteryBoard leagueId="league" />)
      expect((await page.findAllByText('37,5%')).length).toBeGreaterThan(0)
      expect(page.container.textContent).not.toContain('37.5%')
    } finally {
      setAppIntlLanguage('en')
    }
  })

  it('shows what each finish earns before the season, when no team has balls yet', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({
      ...preview, isCommissioner: false, viewerRosterIds: ['a'], ready: false, odds: [], finishBalls: [2, 3, 3, 3, 2, 1], finishOdds: rookieLotteryPlan('nba_2027', 6).odds, ballCount: 14, drawCount: 6, protectedFloor: 5,
    })))
    const page = render(<RookieLotteryBoard leagueId="league" />)
    expect((await page.findByText('Before the season')).getAttribute('role')).toBe('status')
    const rows = within(page.getByRole('table')).getAllByRole('row').slice(1).map(row => [...row.children].map(cell => cell.textContent))
    expect(rows).toEqual([
      ['1 (worst)', '2', '14.3%'], ['2–4', '3', '21.4%'], ['5', '2', '14.3%'], ['6', '1', '7.1%'], ['Playoff teams', '0', '—'],
    ])
    expect(page.getByText('6 teams')).toBeTruthy()
    expect(page.getByText(/cannot pick later than 1\.05/)).toBeTruthy()
    expect(page.getByRole('link', { name: /Back to league/ }).getAttribute('href')).toBe('/league/league')
    expect(page.queryByRole('heading', { name: 'Your balls' })).toBeNull()
  })

  it('gives the worst team its own row in the weighted lottery, because the redraw lifts its chance', async () => {
    const plan = rookieLotteryPlan('weighted', 6)
    vi.stubGlobal('fetch', vi.fn(async () => json({
      ...preview, ...plan, isCommissioner: false, ready: false, odds: [], finishBalls: plan.balls, finishOdds: plan.odds,
    })))
    const page = render(<RookieLotteryBoard leagueId="league" />)
    await page.findByText('Weighted lottery')
    const rows = within(page.getByRole('table')).getAllByRole('row').slice(1).map(row => [...row.children].map(cell => cell.textContent))
    expect(rows).toEqual([
      ['1 (worst)', '14', '34.2%'], ['2–3', '14', '15.4%'], ['4', '13', '14.1%'], ['5', '11', '11.6%'], ['6', '9', '9.3%'], ['Playoff teams', '0', '—'],
    ])
    expect(page.getByText(/always picks 1\.03 or better/)).toBeTruthy()
    expect(page.getByText(/Every lottery pick is drawn/)).toBeTruthy()
    expect(page.queryByText(/two years in a row/)).toBeNull()
  })

  it('still describes a finished classic draw by the odds it used', async () => {
    const past = { ...official, format: 'classic' as const, lotteryDraws: official.lotteryDraws.slice(0, 2), revealOffsetsMs: official.revealOffsetsMs!.slice(0, 2) }
    vi.stubGlobal('fetch', vi.fn(async () => json({
      ...preview, isCommissioner: false, format: 'classic', protectedTeams: 0, protectedFloor: 0, broadcast: rookieLotteryBroadcast(past, first + 600_000),
    })))
    const page = render(<RookieLotteryBoard leagueId="league" />)
    await page.findByText('Classic NBA odds')
    expect(page.getByText(/The first 2 picks are drawn/)).toBeTruthy()
    expect(page.queryByText(/drawn again/)).toBeNull()
  })

  it('always leaves a way out when there is no lottery to show', async () => {
    const links = (page: ReturnType<typeof render>) => page.getAllByRole('link').map(link => link.getAttribute('href'))
    const off = { ...preview, activeSpecialMode: null, supportsSpecialOrders: true }
    vi.stubGlobal('fetch', vi.fn(async () => json({ ...off, isCommissioner: false })))
    const member = render(<RookieLotteryBoard leagueId="league" />)
    expect(await member.findByText('This league does not use a rookie lottery.')).toBeTruthy()
    expect(links(member)).toEqual(['/league/league'])
    member.unmount()

    vi.stubGlobal('fetch', vi.fn(async () => json({ ...off, isCommissioner: true })))
    const commissioner = render(<RookieLotteryBoard leagueId="league" />)
    expect(await commissioner.findByRole('link', { name: 'Open draft settings' })).toBeTruthy()
    expect(links(commissioner)).toEqual(['/league/league', '/league/league?view=settings&settingsPanel=draft'])
    commissioner.unmount()

    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })))
    const stranger = render(<RookieLotteryBoard leagueId="league" />)
    expect(await stranger.findByRole('link', { name: 'Your leagues' })).toBeTruthy()
    expect(links(stranger)).toEqual(['/core'])
  })

  it('shows the finished draw with a replay', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ ...preview, isCommissioner: false, broadcast: rookieLotteryBroadcast(official, first + 600_000) })))
    const page = render(<RookieLotteryBoard leagueId="league" />)
    fireEvent.click(await page.findByText('Full rookie draft order'))
    expect(page.getByText('Zurich')).toBeTruthy()
    fireEvent.click(page.getByRole('button', { name: 'Watch the draw' }))
    expect(page.getByRole('status').textContent).toBe('Replay')
    expect(page.queryByText('Full rookie draft order')).toBeNull()
    fireEvent.click(page.getByRole('button', { name: 'Skip to the result' }))
    expect(page.getByRole('status').textContent).toBe('Lottery complete')
  })

  it('keeps scheduling and starting the lottery as separate commissioner actions', async () => {
    const calls: { method: string; body?: string }[] = []
    const fetch = vi.fn(async (_url, request) => {
      const method = request?.method ?? 'GET'
      calls.push({ method, body: request?.body })
      return json({ ...preview, isCommissioner: true })
    })
    vi.stubGlobal('fetch', fetch)
    const page = render(<RookieLotteryBoard leagueId="league" embedded />)
    const button = await page.findByRole('button', { name: 'Start the draw' })
    expect(calls.map(call => call.method)).toEqual(['GET'])
    fireEvent.change(page.getByLabelText('Date and time, in your time zone'), { target: { value: '2030-01-01T19:00' } })
    fireEvent.click(page.getByRole('button', { name: 'Save time' }))
    await waitFor(() => expect(calls.some(call => call.method === 'PATCH')).toBe(true))
    expect(calls.some(call => call.method === 'POST')).toBe(false)
    expect(JSON.parse(calls.find(call => call.method === 'PATCH')!.body!).scheduledAt).toMatch(/^2030-01-0[12]T/)
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(button)
    expect(calls.some(call => call.method === 'POST')).toBe(false)
    fireEvent.click(page.getByRole('button', { name: 'Start the official draw' }))
    await waitFor(() => expect(calls.filter(call => call.method === 'POST')).toHaveLength(1))
  })
})
