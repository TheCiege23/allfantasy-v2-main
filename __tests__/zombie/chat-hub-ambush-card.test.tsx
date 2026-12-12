import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The chat hub's Whisperer card used to offer four ambush "types" (Steal Points, Horde Boost, Intel
 * Gather, Force Drop) that sent a chat command the server only answered with "use the picker". The
 * ambush is the schedule rewrite, so the hub now shows the same Ambush button and picker as the league
 * page — and only when an ambush can actually be used.
 */
vi.mock('next/navigation', () => ({ useParams: () => ({ leagueId: 'L1' }) }))

const preview = {
  week: 6, sport: 'NFL', periodLabel: 'Week', previewHash: 'h'.repeat(64), remaining: 2, byes: [],
  matches: [
    { id: 'm1', homeRosterId: 'a', awayRosterId: 'b', homeName: 'Alpha', awayName: 'Bravo', homeRole: 'Survivor', awayRole: 'Zombie', locked: false },
    { id: 'm2', homeRosterId: 'c', awayRosterId: 'd', homeName: 'Charlie', awayName: 'Delta', homeRole: 'Survivor', awayRole: 'Survivor', locked: false },
  ],
}
const inventory = {
  items: [], week: 6, experienceMode: 'enhanced', teamStatus: 'Whisperer', rules: { reviveThreshold: 2 }, resolution: { status: 'pending' },
  isWhisperer: true, ambushesRemaining: 2, pendingBashingDecision: null,
}
let roleWorkflows: Record<string, unknown>
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  const body = url.startsWith('/api/zombie/role-workflows') ? roleWorkflows
    : url.startsWith('/api/zombie/inventory') ? inventory
    : url.startsWith('/api/zombie/ambush') && (!init || init.method !== 'POST') ? preview
    : url.startsWith('/api/zombie/league') ? { league: { teams: [] } }
    : null
  return { ok: body != null, json: async () => body ?? { error: 'not found' } }
})

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true }
  roleWorkflows = { supported: true, canAmbush: true, correctionHoldFromWeek: null, workflows: [] }
  fetchMock.mockClear()
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

async function renderHub() {
  const { default: ZombieChatHubPage } = await import('@/app/zombie/[leagueId]/chat/page')
  return render(<ZombieChatHubPage />)
}

describe('Zombie chat hub — Whisperer ambush card', () => {
  it('offers the schedule-rewrite Ambush, never the old ambush types', async () => {
    await renderHub()
    expect(await screen.findByRole('button', { name: 'Ambush' })).toBeInTheDocument()
    for (const old of ['Steal Points', 'Horde Boost', 'Intel Gather', 'Force Drop', 'Invoke Ambush']) {
      expect(screen.queryByText(old)).toBeNull()
    }
  })

  it('opens the pairing picker for this week from the hub', async () => {
    await renderHub()
    fireEvent.click(await screen.findByRole('button', { name: 'Ambush' }))
    expect(await screen.findByRole('dialog', { name: /Ambush · Week 6/ })).toBeInTheDocument()
    expect(fetchMock).toHaveBeenCalledWith('/api/zombie/ambush?leagueId=L1', expect.anything())
  })

  it('shows no ambush card when no ambush can be used', async () => {
    roleWorkflows = { supported: true, canAmbush: false, correctionHoldFromWeek: null, workflows: [] }
    await renderHub()
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/zombie/role-workflows?leagueId=L1', expect.anything()))
    await new Promise(r => setTimeout(r, 0))
    expect(screen.queryByRole('button', { name: 'Ambush' })).toBeNull()
    expect(screen.queryByTestId('zombie-chat-ambush')).toBeNull()
  })

  it('keeps combat decisions out of the hub card (they have their own cards there)', async () => {
    roleWorkflows = { supported: true, canAmbush: true, correctionHoldFromWeek: null,
      workflows: [{ id: 'w1', kind: 'survivor_bash', status: 'pending', week: 6, deadlineAt: null, canRespond: true, choices: ['spare', 'infect'] }] }
    await renderHub()
    expect(await screen.findByRole('button', { name: 'Ambush' })).toBeInTheDocument()
    expect(screen.queryByText('You bashed a Survivor')).toBeNull()
    expect(screen.queryByText('Your decisions')).toBeNull()
  })
})
