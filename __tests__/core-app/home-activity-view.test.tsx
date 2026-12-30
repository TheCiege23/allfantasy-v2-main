import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import { HomeToday } from '@/components/core-app/home/HomeToday'
import { HomeTools } from '@/components/core-app/home/HomeMore'
import { BriefActions } from '@/components/core-app/home/BriefActions'
import { buildHomeGlance } from '@/lib/core-app/homeGlance'
import type { Dash34League } from '@/components/core-app/screens/Dashboard34'
import type { ActivityFeed } from '@/lib/core-app/homeActivity'

vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => ({ language: 'en' }) }))
afterEach(cleanup)

describe('Home activity streaming', () => {
  it('renders actions without waiting on provider data and clears the old scope on navigation', async () => {
    const now = Date.now()
    const view = buildHomeGlance([{ id: 'x', name: 'Coast', platform: 'manual', href: '/league/x' } as Dash34League], now)
    const card = (feed: ActivityFeed) => <>
      <HomeToday glance={view} feed={feed} nowMs={now} leagueCount={1} />
      <HomeTools glance={view} feed={feed} nowMs={now} streakDays={null}
        briefing={<div data-testid="brief"><BriefActions showTrades showWaivers recent={null} /></div>} />
    </>
    const { rerender } = render(card({
      pendingOffers: new Promise(() => {}),
      nativeActivity: Promise.resolve({ offers: [{ id: 'x', count: 1, expiresAt: now + 60_000 }],
        windows: [{ id: 'x', claims: 2, runAt: now + 120_000 }] }),
    }))
    expect(await screen.findByTestId('home-glance-primary')).toHaveAttribute('href', '/core/trades?league=x')
    const notes = within(screen.getByTestId('brief')).getAllByRole('link')
    expect(notes[0]).toHaveAttribute('href', '/core/trades?league=x')
    expect(notes[1]).toHaveTextContent('Estimated processing')
    rerender(card({ pendingOffers: new Promise(() => {}) }))
    expect(screen.queryByTestId('home-glance-primary')).toBeNull()
    expect(screen.getByTestId('brief')).toBeEmptyDOMElement()
  })
})
