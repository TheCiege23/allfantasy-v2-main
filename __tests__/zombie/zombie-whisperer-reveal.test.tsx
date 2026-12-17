import { readFileSync } from 'node:fs'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ZombieWhispererReveal } from '@/components/zombie/ZombieWhispererReveal'
import { ZombieSetupPanel } from '@/app/zombie/components/commissioner/ZombieSetupPanel'

vi.mock('@/components/zombie/ZombieReadinessPanel', () => ({ ZombieReadinessPanel: () => null }))
vi.mock('@/components/zombie/ZombieUniverseRenewalPanel', () => ({ ZombieUniverseRenewalPanel: () => null }))

const REVEAL = { names: ['The Whispering Pines'], selectionMode: 'offer_random', key: 'u3:1' }
const showModal = vi.fn(function (this: HTMLDialogElement) { this.open = true })

beforeEach(() => {
  showModal.mockClear()
  window.localStorage.clear()
  HTMLDialogElement.prototype.showModal = showModal
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('ZombieWhispererReveal', () => {
  it('opens once per draw and remembers it was closed', () => {
    const first = render(<ZombieWhispererReveal leagueId="L1" reveal={REVEAL} lossToWhispererInfects />)
    expect(showModal).toHaveBeenCalledTimes(1)
    expect(screen.getByText('The Whispering Pines')).toBeTruthy()
    expect(screen.getByText(/one at a time/)).toBeTruthy()
    expect(screen.getByText(/you become a Zombie/)).toBeTruthy()
    fireEvent(screen.getByTestId('zombie-whisperer-reveal'), new Event('close'))
    first.unmount()

    const second = render(<ZombieWhispererReveal leagueId="L1" reveal={REVEAL} lossToWhispererInfects />)
    expect(showModal).toHaveBeenCalledTimes(1)
    second.unmount()

    render(<ZombieWhispererReveal leagueId="L1" reveal={{ ...REVEAL, key: 'u4:2' }} lossToWhispererInfects />)
    expect(showModal).toHaveBeenCalledTimes(2)
  })

  it('draws nothing without a reveal, and speaks Spanish', () => {
    const { container, rerender } = render(<ZombieWhispererReveal leagueId="L1" reveal={null} lossToWhispererInfects />)
    expect(container.innerHTML).toBe('')
    rerender(<ZombieWhispererReveal leagueId="L1" reveal={REVEAL} lossToWhispererInfects es />)
    expect(screen.getByText('El Whisperer es')).toBeTruthy()
  })
})

describe('the big-drop line in Zombie setup', () => {
  it('saves the number, and blank turns it off', async () => {
    const sent: unknown[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') { sent.push(JSON.parse(String(init.body))); return new Response('{}', { status: 200 }) }
      return new Response(JSON.stringify({ league: { name: 'Z', status: 'active', config: { dangerousDropThreshold: 12 } } }), { status: 200 })
    }))
    render(<ZombieSetupPanel leagueId="L1" canEdit />)
    const input = (await screen.findByLabelText('Flag big drops')) as HTMLInputElement
    expect(input.value).toBe('12')
    fireEvent.change(input, { target: { value: '18.5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText(/averaging 18.5 or more/)
    fireEvent.change(input, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(sent).toEqual([{ leagueId: 'L1', dangerousDropThreshold: 18.5 }, { leagueId: 'L1', dangerousDropThreshold: 0 }]))
  })

  it('is not offered to a member who cannot change settings', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ league: { name: 'Z', status: 'active' } }), { status: 200 })))
    render(<ZombieSetupPanel leagueId="L1" canEdit={false} />)
    await screen.findByText('League structure')
    expect(screen.queryByLabelText('Flag big drops')).toBeNull()
  })
})

describe("a league's own pages are never search results", () => {
  it.each([
    'app/zombie/[leagueId]', 'app/zombie/universe', 'app/app/zombie-universe', 'app/survivor/[leagueId]',
    'app/big-brother/[bblId]', 'app/c2c/[leagueId]', 'app/devy/[leagueId]', 'app/leagues/[leagueId]',
  ])('%s', (dir) => {
    expect(readFileSync(`${dir}/layout.tsx`, 'utf8')).toMatch(/robots: \{ index: false, follow: false \}/)
  })
})
