/** Coming back from connecting a platform starts the sync they connected it for, once. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'

const h = vi.hoisted(() => ({ account: 'U1' as string | null, phase: 'idle', start: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock('@/components/providers/ClientSyncAccountProvider', () => ({ useClientSyncAccount: () => h.account }))
vi.mock('@/lib/core-app/clientSyncJob', () => ({
  bindClientSyncAccount: vi.fn(),
  claimClientSyncRefresh: () => false,
  getClientSyncSnapshot: () => h.phase === 'busy' ? BUSY : IDLE,
  getServerSyncSnapshot: () => IDLE,
  resumeClientSync: () => null,
  startClientSync: h.start,
  subscribeClientSync: () => () => undefined,
}))
const IDLE = { phase: 'idle', message: null, completion: 0 }
const BUSY = { phase: 'busy', message: null, completion: 0 }

import SyncNowButton from '@/components/core-app/SyncNowButton'

const button = (autoStart?: boolean, eligibleCount = 1) => (
  <SyncNowButton onlyKey="yahoo:nfl.l.424242" eligibleCount={eligibleCount} autoStart={autoStart} />
)

beforeEach(() => {
  h.account = 'U1'
  h.phase = 'idle'
  h.start.mockReset()
  h.start.mockResolvedValue(undefined)
})
afterEach(cleanup)

describe('SyncNowButton autoStart', () => {
  it('starts this league’s sync once, not again when that sync has finished', () => {
    const { rerender } = render(button(true))
    for (const phase of ['busy', 'idle']) {
      h.phase = phase
      rerender(button(true))
    }
    expect(h.start).toHaveBeenCalledTimes(1)
    expect(h.start).toHaveBeenCalledWith('yahoo:nfl.l.424242')
  })

  it('does nothing unless asked', () => {
    render(button())
    expect(h.start).not.toHaveBeenCalled()
  })

  it('waits for the account, and for a sync already running', () => {
    h.account = null
    const { rerender } = render(button(true))
    h.account = 'U1'
    h.phase = 'busy'
    rerender(button(true))
    expect(h.start).not.toHaveBeenCalled()
    h.phase = 'idle'
    rerender(button(true))
    expect(h.start).toHaveBeenCalledTimes(1)
  })
})
