import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { RookieLotteryBoard } from '@/components/draft/RookieLotteryBoard'
import { drawRookieBalls } from '@/lib/rookie-order/rookieBallLottery'
import { rookieLotteryBroadcast } from '@/lib/rookie-order/rookieLotteryBroadcast'

const first = Date.parse('2028-01-03T00:00:00Z')
const teams = [
  { rosterId: 'a', displayName: 'Anaheim' },
  { rosterId: 'b', displayName: 'Baltimore' },
  { rosterId: 'c', displayName: 'Colorado' },
  { rosterId: 'd', displayName: 'Detroit' },
]
const odds = teams.map(team => ({ ...team, weight: 250, oddsPercent: 25 }))
const official = drawRookieBalls(teams, [], () => 0, new Date(first).toISOString())
const preview = {
  season: 2028, activeSpecialMode: 'nba_lottery', seasonComplete: true, ready: true, ballCount: 14, odds,
  scheduledAt: null, warning: null, chatPosted: false,
  broadcast: rookieLotteryBroadcast(null, first),
}

afterEach(() => { cleanup(); vi.unstubAllGlobals() })
function json(payload: object) { return { ok: true, json: async () => payload } }

describe('rookie lottery room', () => {
  it('shows managers the allocation before the first pick and only the winning balls released so far', async () => {
    const partial = rookieLotteryBroadcast(official, first + 3001)
    vi.stubGlobal('fetch', vi.fn(async () => json({ ...preview, isCommissioner: false, broadcast: partial })))
    const page = render(<RookieLotteryBoard leagueId="league" />)
    expect(await page.findByText('Drawing live')).toBeTruthy()
    expect(page.queryByRole('button', { name: 'Draw lottery balls' })).toBeNull()
    const balls = page.getByLabelText('Winning balls')
    expect(Array.from(balls.children).map(ball => Number(ball.textContent))).toEqual(official.lotteryDraws[0].balls)
    expect(page.queryByText('Full rookie draft order')).toBeNull()
    fireEvent.click(page.getByText('Ball combinations and first-pick odds'))
    expect(page.getAllByText('250')).toHaveLength(4)
    expect(page.getAllByText('25.00%')).toHaveLength(4)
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
    const button = await page.findByRole('button', { name: 'Draw lottery balls' })
    expect(calls.map(call => call.method)).toEqual(['GET'])
    fireEvent.change(page.getByLabelText('Schedule in your time zone'), { target: { value: '2030-01-01T19:00' } })
    fireEvent.click(page.getByRole('button', { name: 'Save date and time' }))
    await waitFor(() => expect(calls.some(call => call.method === 'PATCH')).toBe(true))
    expect(calls.some(call => call.method === 'POST')).toBe(false)
    expect(JSON.parse(calls.find(call => call.method === 'PATCH')!.body!).scheduledAt).toMatch(/^2030-01-0[12]T/)
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(button)
    await waitFor(() => expect(calls.filter(call => call.method === 'POST')).toHaveLength(1))
  })
})
