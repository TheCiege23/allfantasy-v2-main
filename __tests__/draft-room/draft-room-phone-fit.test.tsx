/**
 * Draft room fit on narrow phones and touch tablets (2026-12-22), three defects a device-size pass
 * measured in a real browser:
 *
 *  1. The header's first row was a grid that gave the controls their full width first. On a 280px
 *     cover screen the league name got 12px: one letter per line, running under the buttons. On a
 *     360px phone the fixed viewer-count box beside the name left it 7px.
 *  2. On a touch screen 768px or wider the filter bar's buttons were 32px tall, the mouse density.
 *  3. A college prospect's card named his school twice and printed its three-letter fallback badge
 *     across his initials.
 *
 * jsdom lays nothing out, so these tests pin the structure and the rules the browser measurements
 * depend on. The widths themselves were measured with Playwright at every device size.
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/components/i18n/LanguageProviderClient', async () => {
  const { translations: dict } = await import('@/lib/i18n/translations')
  const value = () => {
    const t = (key: string) => dict.en[key] ?? key
    return { language: 'en', setLanguage: () => {}, t, tInterpolate: (key: string) => t(key) }
  }
  return { useLanguage: value, useOptionalLanguage: value }
})
vi.mock('next/image', () => ({
  default: (props: Record<string, unknown>) => (
    <img alt={String(props.alt ?? '')} src={String(props.src ?? '')} data-testid={props['data-testid'] as string | undefined} />
  ),
}))
vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

import { DraftTopBar } from '@/components/app/draft-room/DraftTopBar'
import { DraftPlayerCard } from '@/components/app/draft-room/DraftPlayerCard'
import { LazyDraftImage } from '@/components/app/draft-room/LazyDraftImage'

afterEach(cleanup)

const classes = (el: Element | null) => (el?.getAttribute('class') ?? '').split(/\s+/)

// ── CSS helpers ──────────────────────────────────────────────────────────────────────────────────
// Comments are stripped first: both stylesheets explain the rule they replaced, and a pattern must
// not pass on the explanation.
function stylesheet(name: string): string {
  const raw = readFileSync(join(process.cwd(), 'components/app/draft-room', name), 'utf8')
  return raw.replace(/\/\*[\s\S]*?\*\//g, '')
}

type MediaBlock = { query: string; body: string; start: number }

/** Top-level `@media` blocks, by brace depth, in source order. */
function mediaBlocks(css: string): MediaBlock[] {
  const blocks: MediaBlock[] = []
  let depth = 0
  let open: { query: string; start: number; bodyStart: number } | null = null
  for (let i = 0; i < css.length; i++) {
    const ch = css[i]
    if (ch === '{') {
      if (depth === 0) {
        const head = css.slice(css.lastIndexOf('}', i) + 1, i).trim()
        if (head.startsWith('@media')) open = { query: head.replace(/^@media\s*/, ''), start: i, bodyStart: i + 1 }
      }
      depth++
    } else if (ch === '}') {
      depth--
      if (depth === 0 && open) {
        blocks.push({ query: open.query, body: css.slice(open.bodyStart, i), start: open.start })
        open = null
      }
    }
  }
  return blocks
}

const squash = (s: string) => s.replace(/\s+/g, '')

/** The declarations of the rule with exactly this selector inside a block, or null. */
function declarations(block: MediaBlock, selector: string): string | null {
  const want = squash(selector)
  for (const m of block.body.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    // The whole selector first: `:is(button,select)` has a comma that is not a selector list.
    if (squash(m[1]) === want || m[1].split(',').some((part) => squash(part) === want)) return squash(m[2])
  }
  return null
}

const live = {
  leagueName: 'The League of Extraordinary Gentlemen',
  sport: 'NBA',
  draftType: 'snake',
  teamCount: 8,
  rounds: 5,
  currentManagerOnClock: 'Open Team 4',
  pickLabel: '1.04',
  overallPickNumber: 4,
  timerStatus: 'running' as const,
  timerRemainingSeconds: 54,
  isCommissioner: true,
  draftStatus: 'in_progress',
}

describe('draft room header on a phone', () => {
  it('keeps the whole league name on the heading, also as its title', () => {
    render(<DraftTopBar {...live} onlineCount={3} />)
    const name = screen.getByTestId('draft-topbar-league-name')
    expect(name.tagName).toBe('H1')
    expect(name.textContent).toBe(live.leagueName)
    expect(name.getAttribute('title')).toBe(live.leagueName)
  })

  it('flows the name and the viewer count as one block of at most two lines', () => {
    render(<DraftTopBar {...live} onlineCount={3} />)
    const clamp = screen.getByTestId('draft-topbar-title-clamp')
    const row = screen.getByTestId('draft-topbar-title-row')
    const name = screen.getByTestId('draft-topbar-league-name')
    const count = screen.getByTestId('draft-topbar-online-count')

    expect(classes(clamp)).toContain('max-sm:line-clamp-2')
    // ONE block child: a line clamp counts the lines inside its children, so the heading and the
    // count as direct children would each be laid out as a block of their own.
    expect(clamp.children).toHaveLength(1)
    expect(clamp.firstElementChild).toBe(row)

    // Below 640px the row is a plain block and the heading is inline text in it …
    expect(classes(row)).toContain('max-sm:block')
    // 20px lines: two of them fit the 44px row the back button already makes.
    expect(classes(row)).toContain('max-sm:leading-5')
    expect(classes(name)).toContain('max-sm:inline')
    // … and the count follows the name in the same line box instead of taking a fixed column.
    expect(row.contains(count)).toBe(true)
    expect(classes(count)).toContain('max-sm:align-middle')
    expect(name.compareDocumentPosition(count) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    // From 640px up it is the flex row it always was, and from 768px the name truncates on one line.
    expect(classes(row)).toEqual(expect.arrayContaining(['flex', 'items-center', 'gap-2']))
    expect(classes(name)).toContain('md:truncate')
  })

  it('marks the first row so the phone stylesheet can lay it out', () => {
    render(<DraftTopBar {...live} />)
    const row = screen.getByTestId('draft-topbar-center-slot').parentElement!
    expect(row.getAttribute('data-room-row')).toBe('true')
    expect(row.querySelector(':scope > .draft-room-identity')).not.toBeNull()
    expect(row.querySelector(':scope > .draft-room-actions')).not.toBeNull()
    // In progress is not the compact (not yet started, unscheduled) layout.
    expect(row.hasAttribute('data-room-compact')).toBe(false)
  })

  describe('draft-mobile.css', () => {
    const css = stylesheet('draft-mobile.css')
    const blocks = mediaBlocks(css)
    const phone = blocks.find((b) => squash(b.query) === '(max-width:767px)' && b.body.includes('data-room-row'))
    const row = '.draft-touch-room>header>[data-room-row]'

    it('lays the first row out as a wrapping flex row below 768px only', () => {
      expect(phone).toBeDefined()
      const rule = declarations(phone!, row)
      expect(rule).toContain('display:flex')
      expect(rule).toContain('flex-wrap:wrap')
      // Not in the wider phone query: that one also covers landscape phones up to 1023px wide,
      // which lay the header out with the md classes.
      for (const other of blocks) {
        if (other === phone) continue
        expect(other.body).not.toContain('[data-room-row]{display:flex')
      }
    })

    it('gives the name a floor beside the back button and lets the controls wrap past it', () => {
      const identity = declarations(phone!, `${row}>.draft-room-identity`)
      // A basis, not a min-width: a wrapping row breaks on the basis, so the controls move to the
      // next line when name + controls do not fit, and the name may still shrink below it alone.
      // `flex: 1 1 8rem` with the spaces squashed out.
      expect(identity).toContain('flex:118rem')
      expect(identity).toContain('min-width:0')
      expect(declarations(phone!, `${row}>.draft-room-actions`)).toContain('margin-left:auto')
      // The on-clock card and the pool notice each keep a full line.
      expect(declarations(phone!, `${row}>[data-testid=draft-topbar-center-slot]`)).toContain('flex:00100%')
      expect(declarations(phone!, `${row}>[role=status]`)).toContain('flex:00100%')
    })

    it('keeps the not-yet-started layout: name on its own line, Start beside the controls', () => {
      const compact = `${row}[data-room-compact]`
      expect(declarations(phone!, `${compact}>.draft-room-identity`)).toContain('flex-basis:100%')
      const start = declarations(phone!, `${compact}>[data-testid=draft-topbar-center-slot]`)
      expect(start).toContain('order:1')
      expect(start).toContain('width:auto')
      expect(declarations(phone!, `${compact}>.draft-room-actions`)).toContain('order:2')
    })

    it('drops the decorative shield under 400px, where its width goes to the name', () => {
      const narrow = blocks.find((b) => squash(b.query) === '(max-width:399px)')
      expect(narrow).toBeDefined()
      expect(declarations(narrow!, '.draft-touch-room>header [data-testid=draft-topbar-brand-plate]')).toBe('display:none')
    })

    it('raises the floor by the shield\'s width where the shield shows', () => {
      const wide = blocks.find((b) => squash(b.query) === '(min-width:400px)and(max-width:767px)')
      expect(wide).toBeDefined()
      expect(declarations(wide!, `${row}:not([data-room-compact])>.draft-room-identity:has([data-testid=draft-topbar-brand-plate])`)).toBe('flex-basis:10.5rem')
    })

    it('never lets a logo or shield floor reach the not-yet-started row, whose name block is a full line', () => {
      // Both floors weigh as much as that row's `flex-basis:100%`, so one written later wins on order alone.
      const floors = [...css.matchAll(/([^{}]+)\{[^{}]*flex-basis:\s*[\d.]+rem[^{}]*\}/g)].map((m) => m[1].trim())
      expect(floors.length).toBeGreaterThanOrEqual(2)
      for (const selector of floors) expect(selector).toContain(':not([data-room-compact])')
    })
  })
})

describe('filter bar on a touch tablet (draft-workspace.css)', () => {
  const css = stylesheet('draft-workspace.css')
  const blocks = mediaBlocks(css)
  const toolbar = '.draft-touch-room [data-testid="draft-player-toolbar"]'
  const mouse = blocks.find((b) => squash(b.query) === '(min-width:768px)')
  const touch = blocks.find((b) => squash(b.query) === '(min-width:768px)and(pointer:coarse)')

  it('still sets the 32px mouse density from 768px', () => {
    expect(mouse).toBeDefined()
    expect(declarations(mouse!, `${toolbar} button`)).toBe('min-height:32px')
  })

  it('lets the pill row hold a 32px pill: it is 28px by class and clipped 2px off each edge', () => {
    const row = declarations(mouse!, `${toolbar} [data-testid="draft-position-filter"]`)
    expect(row).toContain('height:auto')
    expect(row).toContain('min-height:32px')
  })

  it('lifts every button and picker in the bar to 44px on a touch screen', () => {
    expect(touch).toBeDefined()
    expect(declarations(touch!, `${toolbar} :is(button,select)`)).toBe('min-height:44px')
    expect(declarations(touch!, `${toolbar} input`)).toBe('min-height:44px')
    expect(declarations(touch!, `${toolbar} [data-testid="draft-pool-view-mode"] button`)).toBe('min-width:44px')
  })

  it('comes after the 32px rule: both selectors weigh the same, so the later one wins', () => {
    expect(touch!.start).toBeGreaterThan(mouse!.start)
  })

  it('lets the pill row grow: it is 28px tall by class and would clip a 44px pill', () => {
    const row = declarations(touch!, `${toolbar} [data-testid="draft-position-filter"]`)
    expect(row).toContain('height:auto')
    expect(row).toContain('min-height:44px')
  })
})

describe('college prospect card', () => {
  const school = "St. John's Red Storm"

  function prospect(extra: Record<string, unknown> = {}) {
    render(
      <ul>
        <DraftPlayerCard
          name="Tounde Yessoufou"
          position="G"
          team={school}
          school={school}
          isDevy
          poolType="college"
          classYearLabel="Sophomore"
          draftSport="NBA"
          variant="row"
          testId="c0"
          {...extra}
        />
      </ul>,
    )
  }

  it('names the school once, in the meta line, when the school is the team', () => {
    prospect()
    expect(screen.queryByTestId('c0-school-chip')).toBeNull()
    const card = screen.getByTestId('c0')
    const mentions = [...card.querySelectorAll('span, p')].filter(
      (el) => el.children.length === 0 && (el.textContent ?? '').trim().toLowerCase() === school.toLowerCase(),
    )
    // The team chip beside the name is hidden below md; the meta line is the one a phone shows.
    const onAPhone = mentions.filter((el) => !classes(el).includes('max-md:hidden'))
    expect(onAPhone).toHaveLength(1)
    expect(onAPhone[0].closest('p')?.textContent).toContain('Sophomore')
  })

  it('keeps the school chip when it says something the team label does not', () => {
    prospect({ team: 'SJU' })
    expect(screen.getByTestId('c0-school-chip').textContent).toBe(school)
  })

  it('ignores case and outer spaces when comparing the two labels', () => {
    prospect({ team: `  ${school.toUpperCase()} ` })
    expect(screen.queryByTestId('c0-school-chip')).toBeNull()
  })

  it('shows nothing over the initials while a logo loads, and nothing once it fails', () => {
    prospect()
    // A college school has no logo. The card still guesses an address for it, which does not exist.
    const guess = screen.getByTestId('c0-team-logo-image')
    // Loading: the badge is laid out (the image watches its own box) but not painted.
    expect(classes(screen.getByTestId('c0-team-logo-badge'))).toContain('invisible')
    fireEvent.error(guess)
    expect(screen.queryByTestId('c0-team-logo-badge')).toBeNull()
    expect(screen.queryByTestId('c0-team-logo-image')).toBeNull()
    // And never the three-letter text fallback that covered the initials.
    expect(screen.queryByTestId('c0-team-logo-fallback')).toBeNull()
  })

  it('pins a real team logo to the avatar corner once it has loaded', () => {
    render(
      <ul>
        <DraftPlayerCard name="Example Guard" position="PG" team="OKC" draftSport="NBA" variant="row" testId="c1" />
      </ul>,
    )
    const badge = screen.getByTestId('c1-team-logo-badge')
    expect(classes(badge)).toEqual(expect.arrayContaining(['absolute', '-bottom-0.5', '-right-0.5', 'invisible']))
    const logo = screen.getByTestId('c1-team-logo-image')
    expect(logo.getAttribute('alt')).toBe('OKC')
    fireEvent.load(logo)
    expect(classes(screen.getByTestId('c1-team-logo-badge'))).not.toContain('invisible')
    expect(screen.getByTestId('c1-team-logo-badge').getAttribute('data-loaded')).toBe('true')
  })
})

describe('lazy image', () => {
  type Entry = { isIntersecting: boolean }
  let deliver: ((entries: Entry[]) => void) | null = null

  function withObserver(run: () => void) {
    const real = (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver
    ;(globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = class {
      constructor(callback: (entries: Entry[]) => void) {
        deliver = callback
      }
      observe() {}
      disconnect() {}
    }
    try {
      run()
    } finally {
      ;(globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = real
      deliver = null
    }
  }

  it('waits for its box to come into view', () => {
    withObserver(() => {
      render(<LazyDraftImage src="https://example.test/logo.png" alt="Logo" width={14} height={14} testId="lazy" />)
      expect(screen.queryByTestId('lazy')).toBeNull()
      act(() => deliver!([{ isIntersecting: false }]))
      expect(screen.queryByTestId('lazy')).toBeNull()
    })
  })

  it('loads when "hidden" and "visible" arrive in one call', () => {
    // A list that mounts hidden and is then shown: a busy browser hands over both changes together.
    // Reading only the first one left every team logo on a phone list unloaded.
    withObserver(() => {
      render(<LazyDraftImage src="https://example.test/logo.png" alt="Logo" width={14} height={14} testId="lazy" />)
      act(() => deliver!([{ isIntersecting: false }, { isIntersecting: true }]))
      expect(screen.getByTestId('lazy').getAttribute('src')).toBe('https://example.test/logo.png')
    })
  })

  it('tells its parent when the picture has loaded', () => {
    const onLoad = vi.fn()
    render(<LazyDraftImage src="https://example.test/logo.png" alt="Logo" width={14} height={14} testId="lazy" onLoad={onLoad} />)
    expect(onLoad).not.toHaveBeenCalled()
    fireEvent.load(screen.getByTestId('lazy'))
    expect(onLoad).toHaveBeenCalledTimes(1)
  })
})

/**
 * The clock and the on-the-clock chip share one row (2026-12-23). The clock never shrinks and the
 * chip's label could not either, so with the draft PAUSED the label ran under the clock on a 280px
 * cover screen, and the team's name had 0 to 55px on every phone. Measured in a browser at 19 sizes
 * with the clock running, paused, and counting hours: no overlap, and the name keeps 58px or more.
 */
describe('draft room header: the clock beside the team on the clock', () => {
  const chip = () => screen.getByTestId('draft-topbar-on-clock-chip')
  const name = () => screen.getByTestId('draft-topbar-on-clock-manager')
  const label = () => chip().querySelector('[data-on-clock-label]')!
  const paused = { ...live, timerStatus: 'paused' as const, draftStatus: 'paused', timerRemainingSeconds: 75 }

  it('never shrinks the clock, and clips the chip instead of letting its text run out', () => {
    render(<DraftTopBar {...paused} />)
    expect(classes(screen.getByTestId('draft-topbar-clock'))).toContain('shrink-0')
    expect(classes(chip())).toEqual(expect.arrayContaining(['min-w-0', 'overflow-hidden']))
  })

  it("paused on a phone: another team's turn shows the team, its label is for screen readers", () => {
    render(<DraftTopBar {...paused} />)
    expect(name().textContent).toBe('Open Team 4')
    expect(classes(name())).not.toContain('max-[479px]:sr-only')
    expect(classes(label())).toContain('max-[479px]:sr-only')
    expect(label().textContent).toMatch(/on the clock/i)
  })

  it('paused on a phone: your own turn shows that it is your turn, and that label can shrink', () => {
    render(<DraftTopBar {...paused} currentManagerOnClock="Night Owls" isCurrentUserOnClock />)
    expect(classes(name())).toContain('max-[479px]:sr-only')
    expect(classes(label())).not.toContain('max-[479px]:sr-only')
    expect(classes(label())).toEqual(
      expect.arrayContaining(['max-[479px]:min-w-0', 'max-[479px]:shrink', 'max-[479px]:truncate']),
    )
  })

  it('a short running clock leaves room for both on a phone; only a folded cover drops one', () => {
    render(<DraftTopBar {...live} />)
    expect(classes(label())).toContain('max-[359px]:sr-only')
    expect(classes(label())).not.toContain('max-[479px]:sr-only')
  })

  it('a slow draft counting hours needs the room a paused one does', () => {
    render(<DraftTopBar {...live} timerRemainingSeconds={86_399} />)
    expect(screen.getByTestId('draft-topbar-timer-value').textContent!.length).toBeGreaterThan(5)
    expect(classes(label())).toContain('max-[479px]:sr-only')
  })
})
