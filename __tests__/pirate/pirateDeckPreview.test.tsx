/** @vitest-environment jsdom */
/**
 * The Pirate card on league home: the weekly actions with their artwork, and for a connected league a link to
 * the whole sample deck. It holds the spot the "See Pirate Deck" row had (2026-12-16).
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
import { LeagueHome } from '@/components/core-app/screens/LeagueHome'
import { PirateActionLauncher } from '@/components/pirate/PirateActionLauncher'
import { hasPirateSurface } from '@/lib/pirate/surface'
import { DEMO_WEEK, publicPirateWeek } from '@/lib/pirate/publicDemo'
import { homeFixture } from '@/app/e2e/redraft-core/home/fixture'

const fetchMock = vi.fn((..._args: unknown[]) => Promise.resolve(new Response('{}', { status: 200 })))
beforeEach(() => { fetchMock.mockClear(); vi.stubGlobal('fetch', fetchMock) })
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals() })

const confirmed = (type: string) => ({ leagueTypeConfirmation: { type, confirmedByUserId: 'u', confirmedAt: '2026-12-01T00:00:00Z', baseFormat: 'redraft' } })

const card = () => <PirateActionLauncher home leagueId="lg" primary="protections" live={false} />

describe('which leagues show it', () => {
  it.each([
    ['a Sleeper league named Pirate', { platform: 'sleeper', name: 'Pirate League!', leagueType: 'redraft' }, true],
    ['a Sleeper league confirmed as Pirate', { platform: 'sleeper', name: 'The Crew', leagueType: 'redraft', settings: confirmed('pirate') }, true],
    ['an ordinary Sleeper league', { platform: 'sleeper', name: 'The Crew', leagueType: 'redraft' }, false],
    ['a Sleeper league confirmed as something else', { platform: 'sleeper', name: 'Pirates of Ohio', leagueType: 'dynasty', settings: confirmed('dynasty') }, false],
    ['a Pirate league hosted here', { platform: 'allfantasy', name: 'Plunder Bay', leagueType: 'redraft', leagueVariant: 'pirate' }, true],
  ])('%s', (_label, league, shown) => {
    expect(hasPirateSurface(league)).toBe(shown)
  })
})

/* Owner, 2026-12-16: under the headline it sat below eight blocks, at the bottom edge of a phone screen. */
describe('where the card sits on league home', () => {
  const home = (isCommissioner: boolean, feature = true) => render(
    <RoleOverview viewer="me" selected="lg" leagues={[{ id: 'lg', name: 'Pirate League!', isCommissioner }]} task={null} hasReviews
      feature={feature ? card() : null}>
      <section data-testid="decision">1 decision to review</section>
    </RoleOverview>,
  )
  const row = () => screen.getByRole('region', { name: 'This week in Pirate League' })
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
    expect(screen.queryByRole('region', { name: 'This week in Pirate League' })).toBeNull()
  })
  it('is offered by the page only on the league home itself, through the frame', () => {
    const page = readFileSync('app/core/(shell)/[[...screen]]/page.tsx', 'utf8')
    expect(page).toMatch(/homeFeature=\{activeKey === 'home' && segment === '' && selectedLeagueRow && hasPirateSurface\(selectedLeagueRow\)\s+\? <PirateActionLauncher home /)
    expect(page.match(/<PirateActionLauncher home/g)).toHaveLength(1)
    expect(readFileSync('components/core-app/AfCoreShell.tsx', 'utf8')).toContain('feature={props.homeFeature}')
  })
  it('leaves the practice to the card: the scoreboard below has scores and no second practice', () => {
    const data = { ...homeFixture('nfl', { identity: true }).data, pirateMirror: publicPirateWeek(DEMO_WEEK) }
    render(<LeagueHome data={data} otherLeagueIssueCount={0} identityInShell rail={null} />)
    const scores = within(screen.getByRole('region', { name: 'Pirate League scores' }))
    expect(scores.getByRole('button', { name: 'Standings' })).toBeTruthy()
    expect(scores.queryByRole('button', { name: /Try Pirate|Preview/ })).toBeNull()
  })
})

describe('the sample deck', () => {
  it('opens the whole deck, labelled as a sample, and saves nothing', async () => {
    render(card())
    fireEvent.click(screen.getByRole('button', { name: /See Pirate Deck/ }))
    const dialog = within(await screen.findByRole('dialog'))
    expect(dialog.getByText('Sample league. Nothing here changes your league.')).toBeTruthy()
    expect(await dialog.findByTestId('pirate-protection-deck')).toBeTruthy()
    expect(dialog.getByTestId('pirate-claim-board')).toBeTruthy()
    expect(dialog.getByTestId('pirate-plunder').textContent).toContain('Jolly Rogers took Tony Pollard from Davy Jones Lockers')

    fireEvent.click(dialog.getByRole('button', { name: 'Save protections' }))
    expect((await dialog.findByText('Example protections saved.')).getAttribute('role')).toBe('status')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
