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
  let offers: Array<ReturnType<typeof offer> & { responsePayload?: unknown }> = []
  let picks: { mine: unknown[]; byRosterId: Record<string, unknown[]> } | null = null
  let reply: Reply = {}
  let hold: Promise<void> | null = null
  let sent: Array<{ url: string; action: string }> = []
  let counters: Array<Record<string, unknown>> = []

  beforeEach(() => {
    counters = []
    picks = {
      // 5.03 is a pick Alpha traded for.
      mine: [{ overall: 12, round: 4, slot: 1 }, { overall: 13, round: 5, slot: 1 }, { overall: 15, round: 5, slot: 3 }],
      byRosterId: { rb: [{ overall: 5, round: 2, slot: 2 }, { overall: 8, round: 3, slot: 2 }], rc: [] },
    }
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
        if (url.endsWith('/trade-builder/inventory')) return picks ? json({ ...picks, draftInProgress: true }) : json({}, 500)
        if (url.endsWith('/trade-proposals') && init?.method === 'POST') {
          const body = JSON.parse(String(init.body))
          counters.push(body)
          if (hold) await hold
          if (reply.throws) throw new TypeError('Failed to fetch')
          if ((reply.status ?? 200) < 400) offers = offers.filter((o) => o.id !== body.counterForProposalId)
          return json(reply.body, reply.status)
        }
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
        draftOrder={{ draftType: 'snake' }}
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
    expect(screen.getByRole('button', { name: 'Counter the offer from Beta' })).toBeTruthy()

    // Opening Details does not draw the answers a second time.
    fireEvent.click(button('draft-trade-review-tp-1'))
    for (const answer of ['accept', 'reject', 'counter']) {
      expect(screen.getAllByTestId(`draft-trade-${answer}-tp-1`)).toHaveLength(1)
    }
  })

  it('accepts in one tap, says which picks moved and hands the room the new board', async () => {
    const session = { id: 's1', version: 9 }
    reply = { body: { ok: true, action: 'accepted', session } }
    const { onTradeAccepted, onOfferClosed } = await open()
    fireEvent.click(button('draft-trade-accept-tp-1'))

    const note = await screen.findByTestId('draft-trade-answer-note')
    expect(note.textContent).toBe('Accepted. You get 2.02 and Beta gets 4.03.')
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
    expect(button('draft-trade-counter-tp-1').disabled).toBe(true)
    expect(button('draft-trade-reject-tp-1').disabled).toBe(false)
    // The window says why.
    expect(screen.getByText(/Trades are only available during a live draft|Pick trades are turned off/)).toBeTruthy()
  })

  describe('Counter', () => {
    const select = (id: 'give' | 'get') => screen.getByTestId(`draft-trade-counter-${id}-tp-1`) as HTMLSelectElement
    const values = (id: 'give' | 'get') => [...select(id).options].map((o) => o.value)
    const sendButton = () => button('draft-trade-counter-send-tp-1')
    const openCounter = async (props = {}) => {
      const fns = await open(props)
      fireEvent.click(button('draft-trade-counter-tp-1'))
      await screen.findByTestId('draft-trade-counter-form-tp-1')
      return fns
    }

    it('opens on the card with their trade filled in, and sends nothing yet', async () => {
      await openCounter()
      // Named as on the board: Alpha's pick in round 4, a reversed round, is that round's third.
      expect(select('give').value).toBe('4.03')
      expect(select('get').value).toBe('2.02')
      // Every pick each side still owns, the traded one included.
      expect(values('give')).toEqual(['4.03', '5.01', '5.03'])
      expect(values('get')).toEqual(['2.02', '3.02'])
      expect(document.activeElement).toBe(select('give'))
      // The same trade back is not a counter.
      expect(sendButton().disabled).toBe(true)
      expect(screen.getByText('Change at least one pick, then send.')).toBeTruthy()
      // One set of actions at a time, and the other offer is untouched.
      expect(screen.queryByTestId('draft-trade-accept-tp-1')).toBeNull()
      expect(button('draft-trade-accept-tp-2').disabled).toBe(false)
      expect(counters).toEqual([])
      expect(sent).toEqual([])
    })

    it('sends one new offer that names theirs, says what was sent and refreshes the pending count', async () => {
      const { onOfferClosed, onTradeAccepted } = await openCounter()
      fireEvent.change(select('give'), { target: { value: '5.03' } })
      fireEvent.click(sendButton())

      const note = await screen.findByTestId('draft-trade-answer-note')
      expect(note.textContent).toBe('Counter sent to Beta. You give 5.03 and get 2.02.')
      expect(counters).toEqual([
        {
          giveRound: 5, giveSlot: 3, receiveRound: 2, receiveSlot: 2, receiverRosterId: 'rb', receiverName: 'Beta',
          counterForProposalId: 'tp-1',
        },
      ])
      expect(sent).toEqual([])
      expect(onOfferClosed).toHaveBeenCalledTimes(1)
      expect(onTradeAccepted).not.toHaveBeenCalled()
      await waitFor(() => expect(screen.queryByTestId('draft-trade-counter-form-tp-1')).toBeNull())
    })

    it('Cancel sends nothing, keeps their offer open and returns to the Counter button', async () => {
      await openCounter()
      fireEvent.change(select('give'), { target: { value: '5.01' } })
      fireEvent.click(button('draft-trade-counter-cancel-tp-1'))
      expect(document.activeElement).toBe(button('draft-trade-counter-tp-1'))
      expect(button('draft-trade-accept-tp-1').disabled).toBe(false)
      expect(counters).toEqual([])
      expect(sent).toEqual([])
    })

    it('a refused counter keeps the form, the chosen picks and the reason', async () => {
      reply = { status: 400, body: { error: 'Cannot trade picks that are already on the board.' } }
      const { onOfferClosed } = await openCounter()
      fireEvent.change(select('get'), { target: { value: '3.02' } })
      fireEvent.click(sendButton())
      expect((await screen.findByTestId('draft-trade-answer-error-tp-1')).textContent).toMatch(/already on the board/)
      expect(select('get').value).toBe('3.02')
      expect(onOfferClosed).not.toHaveBeenCalled()
      await waitFor(() => expect(sendButton().disabled).toBe(false), { timeout: 5000 })
    })

    it('an old error does not follow the manager into the counter form', async () => {
      reply = { status: 400, body: { error: 'The draft moved.' } }
      await open()
      fireEvent.click(button('draft-trade-accept-tp-1'))
      await screen.findByTestId('draft-trade-answer-error-tp-1')
      await waitFor(() => expect(button('draft-trade-counter-tp-1').disabled).toBe(false), { timeout: 5000 })
      fireEvent.click(button('draft-trade-counter-tp-1'))
      expect(screen.queryByTestId('draft-trade-answer-error-tp-1')).toBeNull()
    })

    it('a pick that is gone is named, and cannot be sent', async () => {
      picks!.mine = [{ overall: 13, round: 5, slot: 1 }]
      await openCounter()
      expect(select('give').value).toBe('')
      expect(screen.getByText("4.03 can't be traded anymore. Choose another pick.")).toBeTruthy()
      expect(sendButton().disabled).toBe(true)
      fireEvent.change(select('give'), { target: { value: '5.01' } })
      expect(sendButton().disabled).toBe(false)
    })

    it('offers a retry when the picks did not load', async () => {
      picks = null
      await openCounter()
      expect(sendButton().disabled).toBe(true)
      picks = { mine: [{ overall: 12, round: 4, slot: 1 }], byRosterId: { rb: [{ overall: 5, round: 2, slot: 2 }] } }
      fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
      await waitFor(() => expect(select('give').value).toBe('4.03'))
    })

    it('one tap sends one counter, and every other answer is off meanwhile', async () => {
      let release = () => {}
      hold = new Promise<void>((resolve) => (release = resolve))
      await openCounter()
      fireEvent.change(select('give'), { target: { value: '5.01' } })
      fireEvent.click(sendButton())
      await waitFor(() => expect(sendButton().disabled).toBe(true))
      fireEvent.submit(screen.getByTestId('draft-trade-counter-form-tp-1'))
      expect(button('draft-trade-accept-tp-2').disabled).toBe(true)
      expect(counters).toHaveLength(1)
      release()
      await screen.findByTestId('draft-trade-answer-note')
    })
  })

  it('when no reply comes back and the offer is gone, it does not claim the answer failed', async () => {
    reply = { throws: true }
    await open()
    offers = offers.filter((o) => o.id !== 'tp-1')
    fireEvent.click(button('draft-trade-accept-tp-1'))
    await waitFor(() => expect(screen.queryByTestId('draft-trade-accept-tp-1')).toBeNull())
    expect(screen.getByTestId('draft-trade-answer-note').textContent).toBe(
      'That offer is closed now. Check your picks and your sent offers.',
    )
  })

  it.each([
    ['a manager', { counterFor: 'tp-0' }],
    ['Chimmy', { chimmyDraftOffer: 'counter' }],
  ])('says so when the offer is a counter from %s', async (_who, responsePayload) => {
    offers[0]!.responsePayload = responsePayload
    await open()
    expect(screen.getAllByText('Counter to your offer')).toHaveLength(1)
  })
})
