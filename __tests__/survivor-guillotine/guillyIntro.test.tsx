import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SeasonPage from '@/app/survivor-guillotine/[leagueId]/page'
import { SurvivorGuillotineSetup } from '@/components/survivor-guillotine/SurvivorGuillotineSetup'

/**
 * A new Survivor Guilly league opens on its season page or its setup page. Neither had ever played an intro, so the
 * Survivor Guilly film was made and nobody who made a league saw it (2026-12-27).
 */
const FILM = '/league-type-survivor-guilly-intro.mp4'

function answer({ seen = false } = {}) {
  const fetcher = vi.fn(async (url: string, options?: RequestInit) => {
    if (url.endsWith('/intro-status')) return { ok: true, json: async () => ({ seen }) }
    if (url === '/api/leagues') return { ok: true, json: async () => ({ success: true, league: { id: 'new-league' } }) }
    if (options?.method === 'PUT') return { ok: true, json: async () => ({ result: { revision: 1 } }) }
    if (url.startsWith('/api/leagues/join?')) return { ok: true, json: async () => ({ inviteLink: 'https://example.test/join' }) }
    return { ok: false, json: async () => ({ error: 'League unavailable' }) }
  })
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}
const openAt = (address: string) => window.history.replaceState(null, '', address)
const season = async () => render(await SeasonPage({ params: Promise.resolve({ leagueId: 'guilly-1' }) }))
const asked = (fetcher: ReturnType<typeof answer>, end: string) =>
  fetcher.mock.calls.filter(([url]) => String(url).endsWith(end)).length

afterEach(() => { cleanup(); vi.unstubAllGlobals(); openAt('/') })

describe('the Survivor Guilly film for a league that was just made', () => {
  it('plays on the season page a new league opens at, and only once', async () => {
    const fetcher = answer()
    openAt('/survivor-guillotine/guilly-1?playIntro=1')
    await season()
    expect(await screen.findByTestId('concept-intro-video')).toHaveAttribute('src', FILM)
    // Neither page has a replay button, so the film must not promise one.
    expect(screen.queryByText(/replay it from League Home/i)).toBeNull()
    fireEvent.click(screen.getByTestId('concept-intro-skip'))
    expect(screen.queryByTestId('concept-intro-overlay')).toBeNull()
    await waitFor(() => expect(asked(fetcher, '/api/leagues/guilly-1/intro-seen')).toBe(1))
  })

  it('stays away on every other visit, and for someone who has seen it', async () => {
    const plain = answer()
    openAt('/survivor-guillotine/guilly-1')
    await season()
    await waitFor(() => expect(plain).toHaveBeenCalled())
    expect(asked(plain, '/intro-status')).toBe(0)
    cleanup()

    const again = answer({ seen: true })
    openAt('/survivor-guillotine/guilly-1?playIntro=1')
    await season()
    await waitFor(() => expect(asked(again, '/intro-status')).toBe(1))
    expect(screen.queryByTestId('concept-intro-overlay')).toBeNull()
  })

  it('plays on the setup page a new league opens at', async () => {
    answer()
    openAt('/survivor-guillotine/setup?leagueId=guilly-1&playIntro=1')
    render(<SurvivorGuillotineSetup />)
    expect(await screen.findByTestId('concept-intro-video')).toHaveAttribute('src', FILM)
  })

  it('plays for a league made on the setup page itself, once its rules are saved', async () => {
    answer()
    openAt('/survivor-guillotine/setup')
    render(<SurvivorGuillotineSetup />)
    expect(screen.queryByTestId('concept-intro-overlay')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Create Survivor Guilly league' }))
    expect(await screen.findByTestId('concept-intro-video')).toHaveAttribute('src', FILM)
  })
})
