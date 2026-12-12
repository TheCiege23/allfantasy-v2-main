/** @vitest-environment jsdom */
/**
 * The Pirate pop-up opens by itself once a week for what is due (2026-12 audit: "the protections pop-up is
 * not automatic"): protections before the lock, then a claim to rank, choose or answer.
 */
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'
import { piratePromptFocus, piratePromptKey, takePiratePrompt } from '@/lib/pirate/weekPrompt'

vi.mock('@/components/ui/AppModal', () => ({
  AppModal: ({ open, title, description, children }: { open: boolean; title?: string; description?: string; children: ReactNode }) =>
    open ? <div role="dialog" aria-label={title}><h2>{title}</h2>{description ? <p>{description}</p> : null}{children}</div> : null,
}))
vi.mock('@/components/pirate/PirateHome', () => ({
  PirateHome: ({ focus, preview }: { focus?: string; preview?: boolean }) => <p>{`deck:${focus}:${preview ? 'preview' : 'live'}`}</p>,
}))

import { PirateActionLauncher } from '@/components/pirate/PirateActionLauncher'

const NOW = new Date('2027-09-12T15:00:00.000Z')
const LATER = '2027-09-12T17:00:00.000Z'

function memoryStorage() {
  const map = new Map<string, string>()
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), map }
}

describe('piratePromptFocus: which pop-up handles this week’s job', () => {
  it.each([
    ['Protect your players', 'protections'],
    ['Rank your claim picks', 'steal'],
    ['Choose your player', 'steal'],
    ['Respond to a claim', 'steal'],
  ])('%s opens %s', (label, focus) => {
    expect(piratePromptFocus({ label, week: 3, deadline: LATER }, NOW)).toBe(focus)
  })

  it('opens nothing with no job, an unknown job, or a deadline already passed', () => {
    expect(piratePromptFocus(null, NOW)).toBeNull()
    expect(piratePromptFocus({ label: 'Open Pirate Deck', week: 3 }, NOW)).toBeNull()
    expect(piratePromptFocus({ label: 'Protect your players', week: 3, deadline: '2027-09-12T14:59:00.000Z' }, NOW)).toBeNull()
  })
})

describe('takePiratePrompt: once per league, week and job', () => {
  const protect = { label: 'Protect your players', week: 3, deadline: LATER }

  it('opens the first time and remembers it', () => {
    const storage = memoryStorage()
    expect(takePiratePrompt(storage, 'lg', protect, NOW)).toBe('protections')
    expect(storage.map.has(piratePromptKey('lg', 3, 'Protect your players'))).toBe(true)
    expect(takePiratePrompt(storage, 'lg', protect, NOW)).toBeNull()
  })

  it('prompts again for the next job, the next week and another league', () => {
    const storage = memoryStorage()
    takePiratePrompt(storage, 'lg', protect, NOW)
    expect(takePiratePrompt(storage, 'lg', { label: 'Choose your player', week: 3, deadline: LATER }, NOW)).toBe('steal')
    expect(takePiratePrompt(storage, 'lg', { ...protect, week: 4 }, NOW)).toBe('protections')
    expect(takePiratePrompt(storage, 'other', protect, NOW)).toBe('protections')
  })

  it('never opens when it could not remember having opened (private mode)', () => {
    const throwing = { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') } }
    const forgetful = { getItem: () => null, setItem: () => {} }
    expect(takePiratePrompt(throwing, 'lg', protect, NOW)).toBeNull()
    expect(takePiratePrompt(forgetful, 'lg', protect, NOW)).toBeNull()
    expect(takePiratePrompt(null, 'lg', protect, NOW)).toBeNull()
  })
})

describe('PirateActionLauncher opens the pop-up by itself', () => {
  let action: { label: string; week: number; deadline: string | null } | null
  const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ previousChampion: null, action }) }))

  beforeEach(() => {
    window.localStorage.clear()
    action = { label: 'Protect your players', week: 5, deadline: '2099-09-12T17:00:00.000Z' }
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockClear()
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  const mount = async (props: Partial<Parameters<typeof PirateActionLauncher>[0]> = {}) => {
    render(<PirateActionLauncher leagueId="lg" primary="steal" live {...props} />)
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)) })
  }

  it('opens protections, live, with the due time, on the first visit of the week', async () => {
    await mount()
    expect(fetchMock).toHaveBeenCalledWith('/api/leagues/lg/pirate?view=week', expect.objectContaining({ cache: 'no-store' }))
    expect(screen.getByRole('dialog', { name: 'Protect your players' })).toBeTruthy()
    expect(screen.getByText('deck:protections:live')).toBeTruthy()
    expect(screen.getByText(/^Due /)).toBeTruthy()
  })

  it('does not open again that week once shown', async () => {
    await mount()
    cleanup()
    await mount()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens the steals view for a claim to choose', async () => {
    action = { label: 'Choose your player', week: 5, deadline: '2099-09-13T17:00:00.000Z' }
    await mount({ primary: 'protections' })
    expect(screen.getByRole('dialog', { name: 'Pirate steals' })).toBeTruthy()
    expect(screen.getByText('deck:steal:live')).toBeTruthy()
  })

  it('stays shut with nothing due, and never runs in the example league', async () => {
    action = null
    await mount()
    expect(screen.queryByRole('dialog')).toBeNull()
    cleanup()
    action = { label: 'Protect your players', week: 5, deadline: '2099-09-12T17:00:00.000Z' }
    fetchMock.mockClear()
    await mount({ live: false })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('waits while another dialog is open, without using up the week’s prompt', async () => {
    const other = document.createElement('div')
    other.setAttribute('role', 'dialog')
    document.body.appendChild(other)
    await mount()
    expect(screen.queryByRole('dialog', { name: 'Protect your players' })).toBeNull()
    expect(window.localStorage.getItem(piratePromptKey('lg', 5, 'Protect your players'))).toBeNull()
    other.remove()
    cleanup()
    await mount()
    expect(screen.getByRole('dialog', { name: 'Protect your players' })).toBeTruthy()
  })
})
