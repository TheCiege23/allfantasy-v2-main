// @vitest-environment jsdom
/**
 * The "Enter a sale" screen of an auction held in person: the commissioner picks the player, the winning team and the
 * price, sees what was saved, and can take it back. Everyone else only watches.
 */
import React, { useState } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const lang = vi.hoisted(() => ({ value: 'en' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({
  useOptionalLanguage: () => ({ language: lang.value, t: (k: string) => k }),
  useLanguage: () => ({ language: lang.value, t: (k: string) => k, tInterpolate: (k: string) => k }),
}))

import { DraftModeBanner } from '@/components/app/draft-room/DraftModeBanner'
import { OfflineAuctionPanel } from '@/components/app/draft-room/OfflineAuctionPanel'
import type { PlayerEntry } from '@/components/app/draft-room/PlayerPanel'
import { useOfflineAuctionSale } from '@/hooks/useOfflineAuctionSale'
import type { AuctionSeatSidesView } from '@/lib/live-draft-engine/auction/auctionSeatSides'
import type { DraftPickSnapshot, DraftSessionSnapshot } from '@/lib/live-draft-engine/types'

const TEAMS = [['r1', 'Alpha'], ['r2', 'Beta'], ['r3', 'Gamma']] as const
const players: PlayerEntry[] = [
  { name: 'Josh Allen', position: 'QB', team: 'BUF', byeWeek: 7, display: { playerId: 'p-allen' } as never },
  { name: 'Keenan Allen', position: 'WR', team: 'CHI' },
  { name: 'Saquon Barkley', position: 'RB', team: 'PHI', playerId: 'p-barkley' },
  { name: 'Arch Manning', position: 'QB', team: 'Texas', isDevy: true },
]
const pick = (overall: number, rosterId: string, playerName: string, amount: number): DraftPickSnapshot => ({
  id: `pick-${overall}`, overall, round: 1, slot: overall, rosterId, displayName: TEAMS.find(([id]) => id === rosterId)![1], playerName, position: 'RB', team: 'SF', byeWeek: 9,
  playerId: `id-${overall}`, tradedPickMeta: null, source: 'user', pickLabel: String(overall), amount, createdAt: '2026-08-20T00:00:00Z',
})
const sessionOf = (picks: DraftPickSnapshot[], seatSides?: AuctionSeatSidesView) => ({
  rounds: 2, picks,
  auction: {
    nominationOrder: TEAMS.map(([rosterId, displayName], i) => ({ slot: i + 1, rosterId, displayName })),
    budgetPerTeam: 100,
    budgets: Object.fromEntries(TEAMS.map(([id]) => [id, 100 - picks.filter((p) => p.rosterId === id).reduce((sum, p) => sum + (p.amount ?? 0), 0)])),
    auctionState: { nominationOrderIndex: 0, currentNomination: null, currentBid: 0, currentBidderRosterId: null, bidTimerEndAt: null, minNextBid: 1 },
    ...(seatSides ? { seatSides } : {}),
  },
}) as unknown as DraftSessionSnapshot

const posts: Array<{ url: string; body: Record<string, unknown> }> = []
let reply: () => { ok: boolean; body: unknown }

function Room({ picks = [], commissioner = true, paused = false, seatSides }: { picks?: DraftPickSnapshot[]; commissioner?: boolean; paused?: boolean; seatSides?: AuctionSeatSidesView }) {
  const [session, setSession] = useState(() => sessionOf(picks, seatSides))
  const sale = useOfflineAuctionSale({ leagueId: 'L 1', onSession: setSession, onSaved: () => {} })
  const nothing = () => {}
  return (
    <OfflineAuctionPanel
      panel={{
        auction: session.auction!, currentUserRosterId: 'r2', isCommissioner: commissioner, onNominate: nothing, onBid: nothing, onResolve: nothing,
        timerRemainingSeconds: null, timerStatus: 'none', rosterSize: session.rounds, picks: session.picks,
      }}
      paused={paused}
      sale={commissioner ? sale : null}
      players={players}
    />
  )
}

beforeEach(() => {
  lang.value = 'en'
  posts.length = 0
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return { ok: true, json: async () => ({ bids: [] }) }
    posts.push({ url, body: JSON.parse(String(init.body)) })
    const r = reply()
    return { ok: r.ok, json: async () => r.body }
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const search = () => screen.getByRole<HTMLInputElement>('searchbox', { name: 'Player' })
const team = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Winning team' })
const price = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Price' })
const save = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save sale' })

describe('entering a sale', () => {
  it('takes a player, a team and a price, sends them once, and is ready for the next one', async () => {
    reply = () => ({ ok: true, body: { ok: true, session: sessionOf([pick(1, 'r3', 'Josh Allen', 42)]) } })
    render(<Room />)
    expect(screen.getByText('No sales yet.')).toBeTruthy()
    expect(save().disabled).toBe(true)

    fireEvent.change(search(), { target: { value: 'all' } })
    expect(within(screen.getByTestId('offline-auction-matches')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Josh AllenQB · BUF', 'Keenan AllenWR · CHI'])
    fireEvent.click(screen.getByRole('button', { name: /Josh Allen/ }))
    expect(document.activeElement, 'the team is next').toBe(team())
    fireEvent.change(team(), { target: { value: 'r3' } })
    expect(screen.getByTestId('offline-auction-limit').textContent).toBe('Gamma can pay up to $99, with 2 roster spots to fill.')
    fireEvent.change(price(), { target: { value: '$42' } })
    fireEvent.click(save())
    fireEvent.click(screen.getByTestId('offline-auction-save'))

    await screen.findByText(/Josh Allen to Gamma for \$42/)
    expect(posts).toEqual([{
      url: '/api/leagues/L%201/draft/controls',
      body: { action: 'enter_sale', playerName: 'Josh Allen', position: 'QB', team: 'BUF', playerId: 'p-allen', byeWeek: 7, rosterId: 'r3', amount: 42 },
    }])
    expect([search().value, team().value, price().value]).toEqual(['', '', ''])
    await waitFor(() => expect(document.activeElement, 'ready for the next player').toBe(search()))
    expect(screen.getByRole('option', { name: 'Gamma · $58 left' })).toBeTruthy()
  })

  it('will not send a price the team cannot pay, or a sale to a full team', () => {
    render(<Room picks={[pick(1, 'r1', 'A', 40), pick(2, 'r2', 'B', 1), pick(3, 'r2', 'C', 1)]} />)
    expect(screen.getByRole<HTMLOptionElement>('option', { name: 'Beta · roster full' }).disabled).toBe(true)
    fireEvent.change(search(), { target: { value: 'saquon' } })
    fireEvent.keyDown(search(), { key: 'Enter' })
    fireEvent.change(team(), { target: { value: 'r1' } })
    fireEvent.change(price(), { target: { value: '61' } })
    expect(screen.getByRole('alert').textContent).toBe('Alpha can pay $60 at most.')
    expect(save().disabled).toBe(true)
    fireEvent.submit(screen.getByTestId('offline-auction-form'))
    expect(posts).toEqual([])
    fireEvent.change(price(), { target: { value: '60' } })
    expect(save().disabled).toBe(false)
  })

  it('a Devy or C2C auction: a team with no room left for this kind of player cannot be chosen', () => {
    const seatSides: AuctionSeatSidesView = {
      teams: { r1: { pro: 1, college: 0, next: 'pro' }, r2: { pro: 0, college: 1, next: 'college' }, r3: { pro: 1, college: 1, next: 'pro' } },
      lot: null, nominate: { pro: 'own_full', college: null },
    }
    render(<Room seatSides={seatSides} />)
    const off = () => screen.getAllByRole<HTMLOptionElement>('option').filter((option) => option.disabled).map((option) => option.textContent)
    expect(off(), 'nobody is out before the player is known').toEqual([])
    fireEvent.change(team(), { target: { value: 'r1' } })
    fireEvent.change(price(), { target: { value: '5' } })
    fireEvent.change(search(), { target: { value: 'arch' } })
    fireEvent.keyDown(search(), { key: 'Enter' })
    expect(off()).toEqual(['Alpha · college seats full'])
    expect(screen.getByRole('alert').textContent).toBe('Alpha · college seats full')
    expect(save().disabled).toBe(true)
    fireEvent.submit(screen.getByTestId('offline-auction-form'))
    expect(posts).toEqual([])
    fireEvent.change(team(), { target: { value: 'r3' } })
    expect(save().disabled).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: 'Arch Manning. Change player' }))
    fireEvent.change(search(), { target: { value: 'saquon' } })
    fireEvent.keyDown(search(), { key: 'Enter' })
    expect(off()).toEqual(['Beta · pro spots full'])
    cleanup()
    render(<Room seatSides={seatSides} commissioner={false} />)
    expect(screen.getByTestId('offline-auction-viewer-stats').textContent).toContain('Pro 0 left, College 1 left')
  })

  it('shows why the server refused, and keeps what was typed', async () => {
    reply = () => ({ ok: false, body: { error: "Alpha's roster is full." } })
    render(<Room />)
    fireEvent.change(search(), { target: { value: 'keenan' } })
    fireEvent.keyDown(search(), { key: 'Enter' })
    fireEvent.change(team(), { target: { value: 'r1' } })
    fireEvent.change(price(), { target: { value: '3' } })
    fireEvent.click(save())
    expect((await screen.findByTestId('offline-auction-error')).textContent).toBe("Alpha's roster is full.")
    expect(screen.getByRole('button', { name: 'Keenan Allen. Change player' })).toBeTruthy()
    expect([team().value, price().value]).toEqual(['r1', '3'])
  })

  it('takes the last sale back and refills it, so a wrong price is one change away', async () => {
    reply = () => ({ ok: true, body: { ok: true, session: sessionOf([pick(1, 'r1', 'First Sale', 5)]) } })
    render(<Room picks={[pick(1, 'r1', 'First Sale', 5), pick(2, 'r3', 'Second Sale', 71)]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(price().value).toBe('71'))
    // The server refuses an undo that does not say why.
    expect(posts[0]!.body).toEqual({ action: 'undo_pick', reason: expect.stringMatching(/\S/) })
    expect(screen.getByRole('button', { name: 'Second Sale. Change player' })).toBeTruthy()
    expect(team().value).toBe('r3')
    expect(screen.getByTestId('offline-auction-last-sale').textContent).toContain('First Sale to Alpha for $5')
  })

  it('is locked while the draft is paused', () => {
    render(<Room paused />)
    expect([search().disabled, team().disabled, price().disabled, save().disabled]).toEqual([true, true, true, true])
    expect(screen.getByText('The draft is paused. Resume it to enter sales.')).toBeTruthy()
  })

  it('speaks Spanish', () => {
    lang.value = 'es'
    render(<Room picks={[pick(1, 'r1', 'Saquon Barkley', 12)]} />)
    expect(screen.getByRole('heading', { name: 'Registrar una venta' })).toBeTruthy()
    expect(screen.getByTestId('offline-auction-last-sale').textContent).toContain('Saquon Barkley a Alpha por $12')
    expect(screen.getByRole('button', { name: 'Guardar venta' })).toBeTruthy()
  })
})

describe('everyone else', () => {
  it('sees the last sale and their own money, with nothing to enter or undo', () => {
    render(<Room commissioner={false} picks={[pick(1, 'r2', 'Saquon Barkley', 12)]} />)
    expect(screen.getByText('This auction is held in person. The commissioner enters each sale as it happens.')).toBeTruthy()
    expect(screen.getByTestId('offline-auction-last-sale').textContent).toContain('Saquon Barkley to Beta for $12')
    expect(screen.getByTestId('offline-auction-viewer-stats').textContent).toContain('$88 left of $100')
    expect(screen.queryByTestId('offline-auction-form')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
  })

  it('is told before the start what an auction held in person is, not that a pick goes to the team on the clock', () => {
    const { rerender } = render(<DraftModeBanner mode="offline" isCommissioner auction />)
    expect(screen.getByRole('status').textContent).toContain('the player, the winning team and the price')
    rerender(<DraftModeBanner mode="offline" isCommissioner />)
    expect(screen.getByRole('status').textContent).toContain('the team on the clock')
  })
})
