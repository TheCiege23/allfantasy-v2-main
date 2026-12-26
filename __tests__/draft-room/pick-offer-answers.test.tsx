/**
 * Answering an incoming pick offer in the draft room (owner, 2026-12-25: "put Accept and Reject directly on
 * incoming pick offers"). Both used to sit under "Details", and an answer the server refused, or one that never
 * reached it, showed nothing at all.
 */
import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/components/app/draft-room/LazyDraftImage', () => ({ LazyDraftImage: () => null }))
vi.mock('@/hooks/useEntitlements', () => ({ useEntitlements: () => ({ canUse: () => false }) }))

import { DraftPickTradePanel } from '@/components/app/draft-room/DraftPickTradePanel'

const slotOrder = [
  { slot: 1, rosterId: 'ra', displayName: 'Alpha' },
  { slot: 2, rosterId: 'rb', displayName: 'Beta' },
  { slot: 3, rosterId: 'rc', displayName: 'Gamma' },
]

const offer = (id: string, from: string, name: string, giveRound: number, giveSlot: number) => ({
  id,
  proposerRosterId: from,
  receiverRosterId: 'ra',
  giveRound,
  giveSlot,
  receiveRound: 4,
  receiveSlot: 1,
  proposerName: name,
  receiverName: 'Alpha',
  status: 'pending',
  createdAt: new Date().toISOString(),
})

type Reply = { status?: number; body?: unknown; throws?: boolean }

describe('answering an incoming pick offer', () => {
  let offers: ReturnType<typeof offer>[] = []
  let reply: Reply = {}
  let hold: Promise<void> | null = null
  let sent: Array<{ url: string; action: string }> = []

  beforeEach(() => {
    offers = [offer('tp-1', 'rb', 'Beta', 2, 2), offer('tp-2', 'rc', 'Gamma', 3, 3)]
    reply = { body: { ok: true } }
    hold = null
    sent = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const json = (data: unknown, status = 200) => ({ ok: status < 400, status, json: async () => data })
        if (url.endsWith('/respond')) {
          sent.push({ url, action: JSON.parse(String(init?.body)).action })
          if (hold) await hold
          if (reply.throws) throw new TypeError('Failed to fetch')
          if ((reply.status ?? 200) < 400) offers = offers.filter((o) => !url.includes(`/${o.id}/`))
          return json(reply.body, reply.status)
        }
        if (url.endsWith('/trade-builder/inventory')) return json({ mine: [], byRosterId: {}, draftInProgress: true })
        if (url.endsWith('/trade-proposals')) return json({ proposals: offers })
        return json({})
      }),
    )
  })
  afterEach(() => vi.unstubAllGlobals())

  const open = async (props: Partial<React.ComponentProps<typeof DraftPickTradePanel>> = {}) => {
    const onTradeAccepted = vi.fn()
    const onOfferClosed = vi.fn()
    render(
      <DraftPickTradePanel
        leagueId="L1"
        slotOrder={slotOrder}
        teamCount={3}
        rounds={5}
        currentUserRosterId="ra"
        onClose={() => {}}
        onTradeAccepted={onTradeAccepted}
        onOfferClosed={onOfferClosed}
        {...props}
      />,
    )
    fireEvent.click(await screen.findByRole('button', { name: /^Pending offers/ }))
    await screen.findByTestId('draft-trade-accept-tp-1')
    return { onTradeAccepted, onOfferClosed }
  }
  const button = (id: string) => screen.getByTestId(id) as HTMLButtonElement

  it('shows Accept and Reject on every offer without opening Details', async () => {
    await open()
    for (const id of ['tp-1', 'tp-2']) {
      expect(button(`draft-trade-accept-${id}`).disabled).toBe(false)
      expect(button(`draft-trade-reject-${id}`).disabled).toBe(false)
    }
    expect(screen.getByRole('button', { name: 'Accept the offer from Beta' })).toBeTruthy()
    // Counter closes the offer without sending one back, so it is not one tap away.
    expect(screen.queryByTestId('draft-trade-counter-tp-1')).toBeNull()

    // Opening Details adds Counter and does not draw a second Accept.
    fireEvent.click(button('draft-trade-review-tp-1'))
    expect(button('draft-trade-counter-tp-1')).toBeTruthy()
    expect(screen.getAllByTestId('draft-trade-accept-tp-1')).toHaveLength(1)
  })

  it('accepts in one tap, says which picks moved and hands the room the new board', async () => {
    const session = { id: 's1', version: 9 }
    reply = { body: { ok: true, action: 'accepted', session } }
    const { onTradeAccepted, onOfferClosed } = await open()
    fireEvent.click(button('draft-trade-accept-tp-1'))

    const note = await screen.findByTestId('draft-trade-answer-note')
    expect(note.textContent).toBe('Accepted. You get 2.02 and Beta gets 4.01.')
    expect(note.getAttribute('role')).toBe('status')
    expect(sent).toEqual([{ url: '/api/leagues/L1/draft/trade-proposals/tp-1/respond', action: 'accept' }])
    expect(onTradeAccepted).toHaveBeenCalledWith(session)
    expect(onOfferClosed).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByTestId('draft-trade-accept-tp-1')).toBeNull())
  })

  it('rejects in one tap and tells the room its pending count changed', async () => {
    const { onTradeAccepted, onOfferClosed } = await open()
    fireEvent.click(button('draft-trade-reject-tp-1'))

    expect((await screen.findByTestId('draft-trade-answer-note')).textContent).toBe('You rejected the offer from Beta.')
    expect(sent.map((s) => s.action)).toEqual(['reject'])
    expect(onOfferClosed).toHaveBeenCalledTimes(1)
    expect(onTradeAccepted).not.toHaveBeenCalled()
  })

  it("shows the server's reason on the offer it refused, and lets the manager try again", async () => {
    reply = { status: 400, body: { error: 'One of these picks has already been made.' } }
    const { onTradeAccepted } = await open()
    fireEvent.click(button('draft-trade-accept-tp-1'))

    const error = await screen.findByTestId('draft-trade-answer-error-tp-1')
    expect(error.textContent).toBe('One of these picks has already been made.')
    expect(error.getAttribute('role')).toBe('alert')
    expect(screen.queryByTestId('draft-trade-answer-error-tp-2')).toBeNull()
    expect(screen.queryByTestId('draft-trade-answer-note')).toBeNull()
    expect(onTradeAccepted).not.toHaveBeenCalled()
    await waitFor(() => expect(button('draft-trade-accept-tp-1').disabled).toBe(false), { timeout: 5000 })
  })

  it('says so when the answer never reached the server', async () => {
    reply = { throws: true }
    await open()
    fireEvent.click(button('draft-trade-reject-tp-1'))
    expect((await screen.findByTestId('draft-trade-answer-error-tp-1')).textContent).toMatch(/didn't go through/)
    await waitFor(() => expect(button('draft-trade-reject-tp-1').disabled).toBe(false), { timeout: 5000 })
  })

  it('keeps the reason on screen when the refused offer is already gone', async () => {
    reply = { status: 400, body: { error: 'Proposal already responded to' } }
    await open()
    offers = offers.filter((o) => o.id !== 'tp-1')
    fireEvent.click(button('draft-trade-accept-tp-1'))

    await waitFor(() => expect(screen.queryByTestId('draft-trade-accept-tp-1')).toBeNull())
    const note = screen.getByTestId('draft-trade-answer-note')
    expect(note.textContent).toBe('Proposal already responded to')
    expect(note.getAttribute('role')).toBe('alert')
  })

  it('turns every answer off while one is being sent, and never blanks the list', async () => {
    let release = () => {}
    hold = new Promise<void>((resolve) => (release = resolve))
    await open()
    fireEvent.click(button('draft-trade-accept-tp-1'))
    await waitFor(() => expect(button('draft-trade-accept-tp-1').disabled).toBe(true))
    expect(button('draft-trade-accept-tp-2').disabled).toBe(true)
    expect(button('draft-trade-reject-tp-2').disabled).toBe(true)
    // The second tap of a double tap.
    fireEvent.click(button('draft-trade-accept-tp-2'))

    release()
    // Beta's offer leaves and Gamma's moves up under the same finger: still off until the hold ends.
    await waitFor(() => expect(screen.queryByTestId('draft-trade-accept-tp-1')).toBeNull())
    expect(screen.queryByText('Loading offers…')).toBeNull()
    expect(button('draft-trade-accept-tp-2').disabled).toBe(true)
    expect(sent).toHaveLength(1)
    await waitFor(() => expect(button('draft-trade-accept-tp-2').disabled).toBe(false), { timeout: 5000 })
  })

  it.each([
    ['the draft is paused', { draftSessionStatus: 'paused' }],
    ['the commissioner turned pick trades off', { pickTradeEnabled: false }],
  ])('turns Accept off and leaves Reject on when %s', async (_why, props) => {
    await open(props)
    expect(button('draft-trade-accept-tp-1').disabled).toBe(true)
    expect(button('draft-trade-reject-tp-1').disabled).toBe(false)
    // The window says why.
    expect(screen.getByText(/Trades are only available during a live draft|Pick trades are turned off/)).toBeTruthy()
  })
})
