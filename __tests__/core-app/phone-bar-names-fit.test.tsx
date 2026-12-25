import { readFileSync } from 'node:fs'
import postcss, { type AtRule } from 'postcss'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

/**
 * The phone's bottom bar in Spanish (2026-12-25). Six equal tabs cut the longer names in two ("Intercamb/ios" at
 * 393px) and ran them together at 320px; in a keeper league "Jugadores conservados" went off the edge. Measured in a
 * browser at 320, 344, 360, 375 and 393px after the fix. jsdom has no layout, so this holds the rules that did it.
 */

const nav = vi.hoisted(() => ({ language: 'es' }))
vi.mock('next/navigation', () => ({
  usePathname: () => '/profile', useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('@/components/i18n/LanguageProviderClient', async (original) => ({
  ...(await original<object>()),
  useOptionalLanguage: () => ({ language: nav.language, t: (k: string) => k, tInterpolate: (k: string) => k, setLanguage: () => {} }),
}))

import { JourneyPrimary, type LeagueTabLink } from '@/components/core-app/JourneyNav'
import MobileBottomTabs from '@/components/navigation/MobileBottomTabs'

afterEach(() => { cleanup(); nav.language = 'es' })

const tab = (id: string, label: string): LeagueTabLink => ({ id, label, href: `/core/${id}`, icon: 'matchup', current: false, flagged: false })
const bar = (tabs: LeagueTabLink[], mobile: boolean) => {
  render(<JourneyPrimary active="home" sections={[]} tabs={tabs} mobile={mobile} moreOpen={false} toggle={() => {}} />)
  return screen.getAllByRole('link').map((a) => a.textContent)
}

describe('names on the bar', () => {
  const keeper = [tab('keepers', 'Jugadores conservados'), tab('draft', 'Draft'), tab('matchup', 'Enfrentamiento'), tab('team', 'Equipo')]

  it('a league\u2019s long tab names are short on a phone, and whole on a computer', () => {
    expect(bar(keeper, true)).toEqual(['Keepers', 'Draft', 'Duelo', 'Equipo'])
    cleanup()
    expect(bar(keeper, false).slice(0, 4)).toEqual(['Jugadores conservados', 'Draft', 'Enfrentamiento', 'Equipo'])
  })

  it('the older menu on Profile, Wallet and Brackets is in the reader\u2019s language', () => {
    render(<MobileBottomTabs />)
    expect(screen.getAllByRole('link').map((a) => a.textContent)).toEqual(['Inicio', 'Ligas', 'AF Legacy', 'Chimmy', 'Perfil'])
    expect(screen.getByRole('link', { name: 'Perfil' }).getAttribute('aria-current')).toBe('page')
    cleanup()
    nav.language = 'en'
    render(<MobileBottomTabs />)
    expect(screen.getAllByRole('link').map((a) => a.textContent)).toEqual(['Home', 'Leagues', 'AF Legacy', 'Chimmy', 'Profile'])
  })
})

describe('room for the names', () => {
  const css = (file: string) => postcss.parse(readFileSync(`components/core-app/${file}`, 'utf8'))
  /** Every declaration that applies to a phone, in order: outside a media query, or in one a phone matches. */
  const onPhone = (file: string, selector: RegExp) => {
    const out: Array<{ prop: string; value: string; selector: string }> = []
    css(file).walkRules((rule) => {
      const media = rule.parent?.type === 'atrule' ? (rule.parent as AtRule).params : ''
      if (/min-width:\s*(72[1-9]|[89]\d\d|1\d{3})/.test(media)) return
      for (const one of rule.selectors) if (selector.test(one)) rule.walkDecls((d) => { out.push({ prop: d.prop, value: d.value, selector: one }) })
    })
    return out
  }

  it('no rule cuts a word in two', () => {
    const wraps = ['af-core-shell.css', 'af-journey.css', 'af-league-detail.css']
      .flatMap((file) => onPhone(file, /\.af-tabbar(-label|-item)?\b|\.af-tabbar\.af-journey-primary/))
      .filter((d) => ['overflow-wrap', 'word-break', 'hyphens', 'line-break'].includes(d.prop))
    expect(wraps).toEqual([])
  })

  it('a tab is never narrower than its longest word, nor than a thumb', () => {
    const shell = onPhone('af-core-shell.css', /\.af-tabbar$/)
    const last = (list: typeof shell, prop: string) => list.filter((d) => d.prop === prop).at(-1)?.value
    expect(last(shell, 'display')).toBe('grid')
    expect(last(shell, 'grid-template-columns')).toBe('none')
    expect(last(shell, 'grid-auto-columns')).toBe('minmax(min-content, auto)')
    expect(last(onPhone('af-core-shell.css', /\.af-tabbar-item$/), 'min-width')).toBe('44px')
    const league = onPhone('af-journey.css', /\.af-tabbar\.af-journey-primary(\[data-league-tabs\])?$/)
    expect(last(league, 'grid-template-columns')).toBe('none')
    expect(last(league, 'grid-auto-columns')).toBe('minmax(min-content, 1fr)')
    // Nothing loaded after them puts equal columns back.
    expect(onPhone('af-league-detail.css', /\.af-tabbar\b/)).toEqual([])
  })
})
