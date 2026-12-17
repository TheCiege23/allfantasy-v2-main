/** @vitest-environment jsdom */
/**
 * "See Pirate Deck" on a connected Pirate league's home (2026-12-16): the deck was only reachable as two
 * small buttons on My Team, so a Sleeper Pirate league's home gave no sign it existed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ prefetch() {}, push() {}, replace() {}, refresh() {} }),
  usePathname: () => '/core',
  useSearchParams: () => new URLSearchParams('league=e2e-redraft-core-home'),
}))

import { readFileSync } from 'node:fs'
import { RoleOverview } from '@/components/core-app/RoleOverview'
import { PirateDeckPreview } from '@/components/pirate/PirateDeckPreview'
import { offersPirateDeckPreview } from '@/lib/pirate/surface'

const fetchMock = vi.fn((..._args: unknown[]) => Promise.resolve(new Response('{}', { status: 200 })))
beforeEach(() => { fetchMock.mockClear(); vi.stubGlobal('fetch', fetchMock) })
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals() })

const confirmed = (type: string) => ({ leagueTypeConfirmation: { type, confirmedByUserId: 'u', confirmedAt: '2026-12-01T00:00:00Z', baseFormat: 'redraft' } })

describe('which leagues offer it', () => {
  it.each([
    ['a Sleeper league named Pirate', { platform: 'sleeper', name: 'Pirate League!', leagueType: 'redraft' }, true],
    ['a Sleeper league confirmed as Pirate', { platform: 'sleeper', name: 'The Crew', leagueType: 'redraft', settings: confirmed('pirate') }, true],
    ['an ordinary Sleeper league', { platform: 'sleeper', name: 'The Crew', leagueType: 'redraft' }, false],
    ['a Sleeper league confirmed as something else', { platform: 'sleeper', name: 'Pirates of Ohio', leagueType: 'dynasty', settings: confirmed('dynasty') }, false],
    ['a league hosted here, which has the live deck', { platform: 'allfantasy', name: 'Plunder Bay', leagueType: 'redraft', leagueVariant: 'pirate' }, false],
  ])('%s', (_label, league, offered) => {
    expect(offersPirateDeckPreview(league)).toBe(offered)
  })
})

/* Owner, 2026-12-16: under the headline it sat below eight blocks, at the bottom edge of a phone screen. */
describe('where the row sits on league home', () => {
  const home = (isCommissioner: boolean, feature = true) => render(
    <RoleOverview viewer="me" selected="lg" leagues={[{ id: 'lg', name: 'Pirate League!', isCommissioner }]} task={null} hasReviews
      feature={feature ? <PirateDeckPreview leagueId="lg" /> : null}>
      <section data-testid="decision">1 decision to review</section>
    </RoleOverview>,
  )
  const row = () => screen.getByTestId('see-pirate-deck')
  it('is directly under the My team / Manage league switch, in both views', () => {
    home(true)
    expect(row().previousElementSibling).toBe(screen.getByRole('group'))
    fireEvent.click(within(screen.getByRole('group')).getByRole('button', { name: 'Manage league' }))
    expect(screen.getByText(/Open commissioner tools/)).toBeTruthy()
    expect(row().previousElementSibling).toBe(screen.getByRole('group'))
  })
  it("comes right after a member's own decision, never before it", () => {
    home(false)
    expect(screen.getByTestId('decision').nextElementSibling).toBe(row())
  })
  it('is absent for every other league', () => {
    home(true, false)
    expect(screen.queryByTestId('see-pirate-deck')).toBeNull()
  })
  it('is offered by the page only on the league home itself, through the frame', () => {
    const page = readFileSync('app/core/(shell)/[[...screen]]/page.tsx', 'utf8')
    expect(page).toMatch(/homeFeature=\{activeKey === 'home' && segment === '' && selectedLeagueRow && offersPirateDeckPreview\(selectedLeagueRow\)/)
    expect(page.match(/<PirateDeckPreview/g)).toHaveLength(1)
    expect(readFileSync('components/core-app/AfCoreShell.tsx', 'utf8')).toContain('feature={props.homeFeature}')
  })
})

describe('the sample deck', () => {
  it('opens the whole deck, labelled as a sample, and saves nothing', async () => {
    render(<PirateDeckPreview leagueId="lg" />)
    fireEvent.click(screen.getByRole('button', { name: /See Pirate Deck/ }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByText('Sample league. Nothing here changes your league.')).toBeTruthy()
    expect(await dialog.findByTestId('pirate-protection-deck')).toBeTruthy()
    expect(dialog.getByTestId('pirate-claim-board')).toBeTruthy()
    expect(dialog.getByTestId('pirate-plunder').textContent).toContain('Jolly Rogers took Tony Pollard from Davy Jones Lockers')

    fireEvent.click(dialog.getByRole('button', { name: 'Save locks' }))
    expect((await dialog.findByRole('status')).textContent).toBe('Example protections saved.')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
