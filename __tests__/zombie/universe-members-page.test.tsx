// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'

vi.mock('next/navigation', () => ({ useParams: () => ({ universeId: 'uni-1' }) }))
vi.mock('@/components/zombie/ZombieUniverseStandingsClient', () => ({ ZombieUniverseStandingsClient: () => <div>standings-tab</div> }))
vi.mock('@/components/zombie/ZombieUniverseForumClient', () => ({ ZombieUniverseForumClient: () => <div>forum-tab</div> }))
vi.mock('@/components/zombie/ZombieUniverseAIPanel', () => ({ ZombieUniverseAIPanel: () => <div>chimmy-tab</div> }))

import Page from '@/app/app/zombie-universe/[universeId]/page'

function serve(hubStatus: number) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.startsWith('/api/zombie/universe-hub')) return new Response('{}', { status: hubStatus })
    return new Response(JSON.stringify({ universe: { name: 'Outbreak League' } }), { status: 200 })
  }))
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('the universe members page', () => {
  it('shows the universe and its three tabs to a member, with no hub link', async () => {
    serve(403)
    render(<Page />)
    expect(await screen.findByRole('heading', { name: 'Outbreak League' })).toBeTruthy()
    expect(screen.getAllByRole('tab').map(t => t.textContent)).toEqual(['Standings', 'Forum', 'Chimmy'])
    expect(screen.getByText('standings-tab')).toBeTruthy()
    expect(screen.queryByTestId('zombie-universe-hub-link')).toBeNull()
  })

  it('links the owner to the commissioner hub', async () => {
    serve(200)
    render(<Page />)
    const link = await screen.findByTestId('zombie-universe-hub-link')
    expect(link.getAttribute('href')).toBe('/zombie/universe/uni-1')
  })

  it('no longer draws the counts and design notes that were always empty for members', async () => {
    serve(403)
    render(<Page />)
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Outbreak League' })).toBeTruthy())
    for (const gone of ['Universe War Room', 'Tier Lanes', 'Movement Stakes', 'Survivors', 'Whisperers']) {
      expect(screen.queryByText(gone)).toBeNull()
    }
  })
})
