import { readFileSync } from 'node:fs'
import path from 'node:path'
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** A league's skin on /core?league=<id>, where every imported league opens. The real shell, no database. */
const nav = vi.hoisted(() => ({ router: { push: () => {}, replace: () => {}, prefetch: () => {}, refresh: () => {} } }))
vi.mock('next/navigation', () => ({ useRouter: () => nav.router, usePathname: () => '/core', useSearchParams: () => new URLSearchParams() }))
vi.mock('@/components/core-app/comms/CommsDock', () => ({ default: () => null }))
vi.mock('@/components/core-app/SyncNowButton', () => ({ default: () => null }))
vi.mock('@/components/core-app/GeoRestrictionNotice', () => ({ GeoRestrictionNotice: () => null }))
vi.mock('@/components/core-app/AfCrest', () => ({ AfCrest: () => null }))
vi.mock('@/components/MiniPlayerImg', () => ({ default: () => null }))

import AfCoreShell from '@/components/core-app/AfCoreShell'
import { LEAGUE_SKINS_HIDDEN_STORAGE_KEY } from '@/hooks/useLeagueSkinsHidden'
import { coreShellLeagueLook } from '@/lib/core-app/coreShellLeagueLook'
import { LEAGUE_CUSTOM_SKIN_COPY, LEAGUE_CUSTOM_SKINS, type LeagueCustomSkin } from '@/lib/league/leagueCustomSkin'

const PIRATE = { name: 'The Black Pearl', sport: 'NFL', leagueType: 'pirate', settings: {} }

function shell(props: { picked?: LeagueCustomSkin | null; personal?: LeagueCustomSkin | null; league?: Record<string, unknown> | null; active?: string } = {}) {
  const league = props.league === undefined ? PIRATE : props.league
  const { container } = render(
    <AfCoreShell
      active={(props.active ?? 'home') as never}
      leagues={[{ id: 'l1', name: 'The Black Pearl', platform: 'sleeper', mark: 'BP' }] as never}
      selectedLeagueId={league ? 'l1' : undefined}
      personalSkin={props.personal ?? null}
      leagueLook={coreShellLeagueLook(league as never, props.picked ?? null)}
      syncAge={{ label: 'just now', stale: false }}
      syncEligibleCount={0}
    >
      <div>screen</div>
    </AfCoreShell>,
  )
  const core = container.querySelector<HTMLElement>('.af-core.af-shell')!
  return { container, core, wrapper: core.parentElement as HTMLElement, banner: container.querySelector('[data-testid="core-league-skin-banner"]') }
}

beforeEach(() => window.localStorage.clear())
afterEach(cleanup)

describe('coreShellLeagueLook', () => {
  it("keeps the league type's own look and art, and adds the pick", () => {
    expect(coreShellLeagueLook(PIRATE as never, 'noir')).toMatchObject({ type: 'pirate', sport: null, picked: 'noir', name: 'The Black Pearl', typeLabel: 'Pirate' })
    expect(coreShellLeagueLook(PIRATE as never, null)!.artUrl).toContain('/league-art/hero/')
  })
  it('a Zombie league is a Zombie league wherever its row says so', () => {
    expect(coreShellLeagueLook({ leagueType: 'redraft', leagueVariant: 'zombie' } as never, null)!.type).toBe('zombie')
  })
  it('colours redraft by its sport', () => {
    expect(coreShellLeagueLook({ leagueType: 'redraft', sport: 'NBA' } as never, null)).toMatchObject({ type: 'redraft', sport: 'nba', typeLabel: 'Redraft · NBA' })
  })
  it('is nothing with no league open', () => expect(coreShellLeagueLook(null, 'noir')).toBeNull())
})

describe('the /core shell with a league open', () => {
  it.each(LEAGUE_CUSTOM_SKINS)('wears %s: the same attributes, art and font as /league/[id]', (skin) => {
    const { wrapper, banner } = shell({ picked: skin })
    expect(wrapper.dataset).toMatchObject({ leagueSkin: 'pirate', leagueCustomSkin: skin })
    expect(wrapper.style.getPropertyValue('--lcs-art')).toContain(coreShellLeagueLook(PIRATE as never, skin)!.artUrl)
    expect(wrapper.querySelector('link[rel="stylesheet"]')?.getAttribute('href') ?? null).toBe(LEAGUE_CUSTOM_SKIN_COPY[skin].fontHref ?? null)
    expect(banner?.textContent).toContain('The Black Pearl')
  })

  it("the commissioner's pick wins over the viewer's own skin; without a pick the viewer's shows", () => {
    expect(shell({ picked: 'cyberpunk', personal: 'noir' }).wrapper.dataset.leagueCustomSkin).toBe('cyberpunk')
    cleanup()
    const own = shell({ personal: 'noir' })
    expect(own.wrapper.dataset.leagueCustomSkin).toBe('noir')
    // One skin at a time: the home pages' own version of it stays off while a league is open.
    expect(own.core.dataset.personalSkin).toBeUndefined()
  })

  it('"Show league skins" turned off on this device takes all of it off, and back on brings it back', () => {
    window.localStorage.setItem(LEAGUE_SKINS_HIDDEN_STORAGE_KEY, '1')
    const { container, core, wrapper } = shell({ picked: 'cyberpunk', personal: 'noir' })
    expect(Object.keys(wrapper.dataset)).toEqual([])
    expect(wrapper.style.getPropertyValue('--lcs-art')).toBe('')
    expect(container.querySelector('[data-testid="core-league-skin-banner"]')).toBeNull()
    act(() => {
      window.localStorage.removeItem(LEAGUE_SKINS_HIDDEN_STORAGE_KEY)
      window.dispatchEvent(new Event('af-league-skins-visibility'))
    })
    expect(wrapper.dataset.leagueCustomSkin).toBe('cyberpunk')
    // Flipping the switch restyles the page; it must not throw the page away and start again.
    expect(container.querySelector('.af-core.af-shell')).toBe(core)
  })

  it('a league with no skin looks exactly as it did', () => {
    const { wrapper, banner } = shell()
    expect(Object.keys(wrapper.dataset)).toEqual([])
    expect(wrapper.className).toBe('contents')
    expect(banner).toBeNull()
  })

  it('the art banner is on the overview only; the colours are on every league screen', () => {
    const { wrapper, banner } = shell({ picked: 'comic-book', active: 'standings' })
    expect(wrapper.dataset.leagueCustomSkin).toBe('comic-book')
    expect(banner).toBeNull()
  })
})

describe('with no league open', () => {
  it("home keeps the viewer's own skin", () => {
    const { core, wrapper } = shell({ league: null, personal: 'deep-space' })
    expect(Object.keys(wrapper.dataset)).toEqual([])
    expect(core.dataset.personalSkin).toBe('deep-space')
  })
})

describe('af-core-league-skin.css', () => {
  const css = readFileSync(path.join(process.cwd(), 'components/core-app/af-core-league-skin.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
  const selectors = css.split('}').map((r) => r.split('{').slice(0, -1).join('{').trim()).filter((s) => s && !s.startsWith('@media'))

  it('touches nothing unless a league skin is showing', () => {
    expect(selectors.length).toBeGreaterThan(8)
    for (const s of selectors) expect(s).toContain('[data-core-league-skin]')
  })
  it("never sets the league type's accent, and never hides its art", () => {
    expect(css).not.toMatch(/--lsk-accent\s*:/)
    expect(css).not.toMatch(/--lcs-art\s*:/)
    expect(css).not.toMatch(/background-image\s*:\s*none/)
  })
})
