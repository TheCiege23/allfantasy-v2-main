/**
 * A board change while "Chimmy analyze" is in flight (the draft-state fingerprint moves: a pick, a
 * trade, a new session write). The panel drops that answer on purpose, because it was computed for
 * the old board. It used to drop the spinner with it: the button stayed disabled on "…" until the
 * panel was closed, so the manager could not ask again.
 */
import React from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/components/app/draft-room/LazyDraftImage', () => ({ LazyDraftImage: () => null }))
vi.mock('@/hooks/useEntitlements', () => ({ useEntitlements: () => ({ canUse: () => false }) }))

import { DraftPickTradePanel } from '@/components/app/draft-room/DraftPickTradePanel'
import { tradeDraftStateFingerprint } from '@/components/app/draft-room/tradeDraftStateFingerprint'

const slotOrder = [
  { slot: 1, rosterId: 'ra', displayName: 'Alpha' },
  { slot: 2, rosterId: 'rb', displayName: 'Beta' },
  { slot: 3, rosterId: 'rc', displayName: 'Gamma' },
]

const incoming = {
  id: 'tp-1',
  proposerRosterId: 'rb',
  receiverRosterId: 'ra',
  giveRound: 2,
  giveSlot: 2,
  giveOriginalRosterId: 'rb',
  receiveRound: 3,
  receiveSlot: 1,
  receiveOriginalRosterId: 'ra',
  proposerName: 'Beta',
  receiverName: 'Alpha',
  status: 'pending',
  createdAt: new Date().toISOString(),
}

const reviewBody = {
  ok: true,
  verdict: 'counter',
  summary: 'Close, ask for more.',
  reasons: ['Near fair.'],
  declineReasons: [],
  counterReasons: ['Request an additional move-up in a later round.'],
  suggestedCounterPackage: 'Ask for their Round 4 slot 1 too.',
}

describe('Chimmy analyze across a board change', () => {
  let releaseReview: Array<() => void> = []

  beforeEach(() => {
    releaseReview = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const ok = (data: unknown) => ({ ok: true, json: async () => data })
        if (url.endsWith('/review')) {
          await new Promise<void>((resolve) => releaseReview.push(resolve))
          return ok(reviewBody)
        }
        if (url.endsWith('/trade-builder/inventory')) {
          return ok({ mine: [{ overall: 7, round: 3, slot: 1 }], byRosterId: { rb: [{ overall: 5, round: 2, slot: 2 }] }, draftInProgress: true })
        }
        if (url.endsWith('/trade-proposals')) return ok({ proposals: [incoming] })
        return ok({})
      }),
    )
  })
  afterEach(() => vi.unstubAllGlobals())

  const renderPanel = (fingerprint: string) => (
    <DraftPickTradePanel
      leagueId="L1"
      slotOrder={slotOrder}
      teamCount={3}
      rounds={4}
      draftOrder={{ draftType: 'snake' }}
      currentUserRosterId="ra"
      onClose={() => {}}
      draftStateFingerprint={fingerprint}
    />
  )

  const openReview = async () => {
    const pending = await screen.findByRole('button', { name: /^Pending offers/ })
    fireEvent.click(pending)
    fireEvent.click(await screen.findByTestId('draft-trade-review-tp-1'))
    const analyze = screen.getByTestId('draft-trade-ai-review-tp-1') as HTMLButtonElement
    fireEvent.click(analyze)
    await waitFor(() => expect(analyze.disabled).toBe(true))
    expect(analyze.textContent).toContain('…')
    await waitFor(() => expect(releaseReview).toHaveLength(1))
    return analyze
  }

  it('drops the stale answer but frees the button, and a second ask renders', async () => {
    const view = render(renderPanel('1-2-0-t1-o3'))
    const analyze = await openReview()

    view.rerender(renderPanel('2-3-0-t2-o4'))
    releaseReview[0]()

    await waitFor(() => expect(analyze.disabled).toBe(false))
    expect(analyze.textContent).toContain('Chimmy analyze')
    expect(screen.queryByText(/Counter ideas/i)).toBeNull()

    fireEvent.click(analyze)
    await waitFor(() => expect(releaseReview).toHaveLength(2))
    releaseReview[1]()
    expect(await screen.findByText(/Counter ideas/i)).toBeTruthy()
    expect(analyze.disabled).toBe(false)
  })

  it('with no board change, the answer renders', async () => {
    render(renderPanel('1-2-0-t1-o3'))
    const analyze = await openReview()
    releaseReview[0]()
    expect(await screen.findByText(/Counter ideas/i)).toBeTruthy()
    expect(analyze.disabled).toBe(false)
  })

  /*
   * The key the draft room actually passes in, built from a live session. Opening the draft room
   * writes the session (page.tsx sets sportType on every load), which moves `updatedAt` and nothing
   * on the board. That write used to drop every other manager's in-flight review.
   */
  const session = {
    version: 7,
    picks: [{ overall: 1 }, { overall: 2 }],
    tradedPicks: [],
    updatedAt: '2026-12-12T20:00:00.000Z',
  }
  const inventoryCalls = () =>
    (fetch as unknown as { mock: { calls: Array<[string]> } }).mock.calls.filter(([u]) =>
      u.endsWith('/trade-builder/inventory'),
    ).length

  it('a session write that leaves the board alone keeps the in-flight review', async () => {
    const view = render(renderPanel(tradeDraftStateFingerprint(session, 3)))
    const analyze = await openReview()
    const inventoryBefore = inventoryCalls()

    view.rerender(renderPanel(tradeDraftStateFingerprint({ ...session, updatedAt: '2026-12-12T20:00:04.000Z' }, 3)))
    releaseReview[0]()

    expect(await screen.findByText(/Counter ideas/i)).toBeTruthy()
    expect(analyze.disabled).toBe(false)
    expect(inventoryCalls()).toBe(inventoryBefore)
  })

  it('a real pick still drops the in-flight review and refreshes the panel', async () => {
    const view = render(renderPanel(tradeDraftStateFingerprint(session, 3)))
    const analyze = await openReview()
    const inventoryBefore = inventoryCalls()

    const afterPick = { ...session, version: 8, picks: [...session.picks, { overall: 3 }] }
    view.rerender(renderPanel(tradeDraftStateFingerprint(afterPick, 4)))
    releaseReview[0]()

    await waitFor(() => expect(analyze.disabled).toBe(false))
    expect(screen.queryByText(/Counter ideas/i)).toBeNull()
    await waitFor(() => expect(inventoryCalls()).toBeGreaterThan(inventoryBefore))
  })
})
