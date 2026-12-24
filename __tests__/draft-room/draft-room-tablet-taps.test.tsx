/**
 * Touch tablets (2026-12-22): a touch screen 768px or wider gets the desktop layout, whose controls
 * were sized for a mouse. Measured in a browser on ten tablet and unfolded-phone sizes, 28 to 88
 * controls per screen were under the 44px tap minimum.
 *
 * What a unit test can hold is the structure: the rule exists, sits in a touch-only query, leaves
 * out the places a bigger box would break, and each of those places has its own tap area. The sizes
 * themselves were measured in a browser (the PR has the numbers).
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/components/app/draft-room/LazyDraftImage', () => ({
  LazyDraftImage: () => null,
}))

import { DraftBoardCell, type DraftBoardCellPick } from '@/components/app/draft-room/DraftBoardCell'

afterEach(cleanup)

// ── CSS helpers ─────────────────────────────────────────────────────────────────────────────────
// Comments are stripped first: the stylesheet explains what it replaced, and a pattern must not
// pass on the explanation.
function stylesheet(name: string): string {
  const raw = readFileSync(join(process.cwd(), 'components/app/draft-room', name), 'utf8')
  return raw.replace(/\/\*[\s\S]*?\*\//g, '')
}

type MediaBlock = { query: string; body: string }

/** Top-level `@media` blocks, by brace depth, in source order. */
function mediaBlocks(css: string): MediaBlock[] {
  const blocks: MediaBlock[] = []
  let depth = 0
  let open: { query: string; bodyStart: number } | null = null
  for (let i = 0; i < css.length; i++) {
    const ch = css[i]
    if (ch === '{') {
      if (depth === 0) {
        const head = css.slice(css.lastIndexOf('}', i) + 1, i).trim()
        if (head.startsWith('@media')) open = { query: head.replace(/^@media\s*/, ''), bodyStart: i + 1 }
      }
      depth++
    } else if (ch === '}') {
      depth--
      if (depth === 0 && open) {
        blocks.push({ query: open.query, body: css.slice(open.bodyStart, i) })
        open = null
      }
    }
  }
  return blocks
}

const squash = (s: string) => s.replace(/\s+/g, '')

/** Every rule of a block as [selector, declarations], both with the spaces squashed out. */
function rules(block: MediaBlock): Array<[string, string]> {
  return [...block.body.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => [squash(m[1]), squash(m[2])])
}

const css = stylesheet('draft-workspace.css')
const blocks = mediaBlocks(css)
const TABLET_TOUCH = '(min-width:768px)and(pointer:coarse)'
const tabletRules = blocks.filter((b) => squash(b.query) === TABLET_TOUCH).flatMap(rules)
const declared = (selector: string) => tabletRules.find(([s]) => s === squash(selector))?.[1] ?? null

describe('touch tablets: every control in the draft room is a 44px tap target', () => {
  const everyControl = tabletRules.find(([s]) => s.startsWith('.draft-touch-room:is(button,'))

  it('lifts buttons, labelled links, summaries and tabs to 44px in both directions', () => {
    expect(everyControl).toBeDefined()
    const [selector, body] = everyControl!
    for (const kind of ['button', 'a[aria-label]', 'summary', '[role=tab]']) expect(selector).toContain(kind)
    expect(body).toContain('min-height:44px')
    expect(body).toContain('min-width:44px')
  })

  it('leaves out the three places a bigger box would break, each of which gets a tap area of its own', () => {
    const [selector] = everyControl!
    // Board tiles are 68px tall and hold up to three icons.
    expect(selector).toContain('[data-testid^="draft-board-cell-"]')
    // The invite link is one line of the header's meta row.
    expect(selector).toContain('[data-testid="draft-copy-invite-inline"]')
    // The Split pill sits on a divider between two rows of tabs.
    expect(selector).toContain('[data-testid="draft-dock-view-menu"]')
  })

  it('lifts text fields and pickers, and makes a checkbox tappable through its label', () => {
    expect(declared('.draft-touch-room :is(input:not([type=checkbox]):not([type=radio]),select,textarea)')).toBe('min-height:44px')
    const label = tabletRules.find(([s]) => s.includes('label:has(input[type=checkbox])'))
    expect(label?.[1]).toContain('min-height:44px')
  })

  it('applies to touch screens only: no rule outside a touch or phone query sizes every button', () => {
    // A mouse keeps the desktop density. This is the check that the change cannot reach a PC.
    const outside = blocks
      .filter((b) => !/pointer:coarse|max-width:767px/.test(squash(b.query)))
      .flatMap(rules)
      .filter(([s]) => s.startsWith('.draft-touch-room:is(button,'))
    expect(outside).toEqual([])
    const top = css.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '')
    expect(squash(top)).not.toContain('.draft-touch-room:is(button,')
  })
})

describe('touch screens 1024px to 1279px wide: the pick clock keeps its own header row', () => {
  // From 1024px the header is one row: league details, pick clock, buttons. With 44px buttons that
  // row no longer fits. Measured at 1032px (iPad Pro 13 upright): the last button dropped under
  // the others and the league name was cut to "HARDW…".
  const narrowDesktop = blocks
    .filter((b) => squash(b.query) === '(min-width:1024px)and(max-width:1279px)and(pointer:coarse)')
    .flatMap(rules)
  const at = (selector: string) => narrowDesktop.find(([s]) => s === squash(selector))?.[1] ?? null

  it('goes back to the two-column grid the header uses below 1024px', () => {
    expect(at('.draft-touch-room>header>[data-room-row]')).toBe('grid-template-columns:minmax(0,1fr)auto')
  })

  it('puts the clock on a row of its own, under the league details and the buttons', () => {
    expect(at('.draft-touch-room>header>[data-room-row]>[data-testid=draft-topbar-center-slot]')).toBe('order:3;grid-column:1/-1')
    expect(at('.draft-touch-room>header>[data-room-row]>.draft-room-actions')).toBe('order:2')
  })

  it('names the parts the header really has', async () => {
    // A selector that matches nothing would pass the two tests above and fix nothing.
    const source = readFileSync(join(process.cwd(), 'components/app/draft-room/DraftTopBar.tsx'), 'utf8')
    expect(source).toMatch(/^\s*<div data-room-row="true"/m)
    expect(source).toMatch(/^\s*data-testid="draft-topbar-center-slot"/m)
    expect(source).toMatch(/^\s*<div className="draft-room-actions /m)
    // And the layout it restores is the one those parts start from.
    expect(source).toContain('grid-cols-[minmax(0,1fr)_auto]')
    expect(source).toContain('order-3 col-span-2')
  })
})

describe('touch tablets: controls that keep their look and get a tap area', () => {
  it('gives the invite link 13px of tap area above and below its 18px line', () => {
    expect(declared('.draft-touch-room>header [data-testid="draft-copy-invite-inline"]::before')).toBe('content:"";position:absolute;inset:-13px-4px')
    expect(declared('.draft-touch-room>header [data-testid="draft-copy-invite-inline"]')).toContain('position:relative')
  })

  it('grows the divider under the board so the Split pill has room for a 44px tap area', () => {
    // The pill has a tab straight above and straight below: its tap area must stay on the divider.
    // 45px, not 44: the divider's own 1px border is inside its height.
    expect(declared('.draft-touch-room [data-testid="draft-dock-size-bar"]')).toBe('height:45px')
    // 13px, not 12: the area is measured from inside the pill's 1px border (18px + 26px = 44px).
    // At 12px it measured 42px on every tablet size.
    expect(declared('.draft-touch-room [data-testid="draft-dock-view-menu"]::before')).toBe('content:"";position:absolute;inset:-13px-6px')
  })

  it('centres the Split pill in its divider, so the tap area is the divider and nothing past it', () => {
    // The wrapper was a text line taller than the pill: the pill sat 4px low and its tap area ran
    // past the divider's bottom edge, under the panel below. Measured 40px at 1280x800.
    expect(declared('.draft-touch-room [data-testid="draft-dock-size-bar"]>div')).toBe('display:flex')
  })

  it('opens the Split menu under the divider, not over the pill that closes it', () => {
    // 20px pill + 12px of divider under it + the divider's 1px border + a 4px gap.
    expect(declared('.draft-touch-room [data-testid="draft-dock-size-control"]')).toBe('top:37px')
  })

  it('keeps each Split menu button on one line, on every screen size', () => {
    // The menu is placed from the middle of a 94px pill, so it is laid out narrower than its words:
    // "Hide board" measured 50px wide on a PC, its two words stacked inside a 28px button.
    const rule = squash('.draft-touch-room [data-testid="draft-dock-size-control"] button{white-space:nowrap}')
    expect(squash(css)).toContain(rule)
    // Outside every query: a mouse gets it too.
    for (const block of blocks) expect(squash(block.body)).not.toContain(rule)
  })

  it('opens the music panel under the taller music button, not over its bottom edge', () => {
    // The panel sits 40px under the top of a button that was 32px tall. At 44px it covered 4px of it.
    expect(declared('.draft-touch-room [data-testid="draft-room-music-toggle"]+section')).toBe('top:52px')
  })

  it('gives the music panel\'s "See plans" link a tap area without changing its line', () => {
    expect(declared('.draft-touch-room [data-testid="draft-room-music-locked"] a')).toBe('position:relative')
    expect(declared('.draft-touch-room [data-testid="draft-room-music-locked"] a::before')).toBe('content:"";position:absolute;inset:-13px0')
  })

  it('raises the player table header to 44px and keeps each label on its column side', () => {
    // The header's 40px is an inline style, so only !important reaches it.
    expect(declared('.draft-touch-room [data-testid="sleeper-pool-table-header"]')).toBe('height:44px!important')
    expect(declared('.draft-touch-room [data-testid="sleeper-pool-table-header"] :is(button,a)')).toBe('justify-content:inherit')
    expect(declared('.draft-touch-room [data-testid="af-adp-lock-cta"]')).toContain('min-height:44px')
  })

  it('shows the board tile icons without hover, and the trade icon on your own picks only', () => {
    // From 768px up the icons appear on hover, and a touch screen has none: they were invisible and
    // still took the tap. A bigger tap area on an icon nobody can see would be worse than a small one.
    expect(declared('.draft-touch-room [data-tile-icon]')).toBe('opacity:.8')
    expect(declared('.draft-touch-room [data-tile-icon="edit"]')).toBe('opacity:.6')
    expect(declared('.draft-touch-room [data-tile-icon="trade"]:not([data-own-pick])')).toBe('display:none')
  })

  it('gives a board tile icon a 44px tap area from its own corner, 22px when it shares the corner', () => {
    expect(declared('.draft-touch-room [data-tile-icon]::before')).toBe('content:"";position:absolute;width:44px;height:44px')
    expect(declared('.draft-touch-room [data-tile-icon][data-tile-corner="top-left"]::before')).toBe('top:-2px;left:-2px')
    expect(declared('.draft-touch-room [data-tile-icon][data-tile-corner="bottom-right"]::before')).toBe('bottom:-2px;right:-2px')
    expect(declared('.draft-touch-room [data-tile-icon][data-tile-crowded]::before')).toBe('width:22px')
  })
})

// ── Board tile: which corner each icon is in, and whether another icon follows it there ────────────
function makePick(overrides: Partial<DraftBoardCellPick> = {}): DraftBoardCellPick {
  return {
    overall: 5,
    round: 1,
    slot: 5,
    pickLabel: '1.05',
    playerName: 'Tounde Yessoufou',
    position: 'G',
    team: "St. John's Red Storm",
    playerId: 'pid-ty',
    playerImageUrl: null,
    sport: 'NBA',
    injuryStatus: null,
    byeWeek: null,
    displayName: 'Team E',
    ...overrides,
  }
}
const emptyPick = () => makePick({ playerName: null, position: null, team: null })
const traded = { tradedPickMeta: { originalRosterId: 'r1', newOwnerName: 'Team B', previousOwnerName: 'Team E' } }
const icon = (name: 'commish-edit' | 'trade' | 'history') => screen.getByTestId(`draft-board-cell-${name}-5`)
const noop = () => {}

describe('board tile icons say where their tap area goes', () => {
  it('a made pick with one icon: top-left, the whole 44px', () => {
    render(<DraftBoardCell pick={makePick()} isEmpty={false} onTradeFromCell={noop} />)
    expect(icon('trade').getAttribute('data-tile-icon')).toBe('trade')
    expect(icon('trade').getAttribute('data-tile-corner')).toBe('top-left')
    expect(icon('trade').hasAttribute('data-tile-crowded')).toBe(false)
  })

  it('an open pick keeps trade in the bottom-right corner', () => {
    render(<DraftBoardCell pick={emptyPick()} isEmpty onTradeFromCell={noop} isOwnPick />)
    expect(icon('trade').getAttribute('data-tile-corner')).toBe('bottom-right')
    expect(icon('trade').hasAttribute('data-tile-crowded')).toBe(false)
  })

  it('marks the trade icon of your own pick, which is the only one a touch tablet shows', () => {
    const { unmount } = render(<DraftBoardCell pick={makePick()} isEmpty={false} onTradeFromCell={noop} isOwnPick />)
    expect(icon('trade').getAttribute('data-own-pick')).toBe('true')
    unmount()
    render(<DraftBoardCell pick={makePick()} isEmpty={false} onTradeFromCell={noop} />)
    expect(icon('trade').hasAttribute('data-own-pick')).toBe(false)
  })

  it('commissioner edit on your own made pick: the pencil shares the corner with trade, trade is last', () => {
    render(<DraftBoardCell pick={makePick()} isEmpty={false} onCommissionerEditPick={noop} onTradeFromCell={noop} isOwnPick />)
    expect(icon('commish-edit').getAttribute('data-tile-corner')).toBe('top-left')
    expect(icon('commish-edit').getAttribute('data-tile-crowded')).toBe('true')
    expect(icon('trade').hasAttribute('data-tile-crowded')).toBe(false)
  })

  it('commissioner edit on another team\'s made pick: trade is hidden on touch, so the pencil has the corner', () => {
    render(<DraftBoardCell pick={makePick()} isEmpty={false} onCommissionerEditPick={noop} onTradeFromCell={noop} />)
    expect(icon('commish-edit').hasAttribute('data-tile-crowded')).toBe(false)
  })

  it('commissioner edit on an open pick: the pencil has the top-left corner to itself', () => {
    // Trade and history sit bottom-right on an open pick, so nothing follows the pencil.
    render(<DraftBoardCell pick={emptyPick()} isEmpty onCommissionerEditPick={noop} onTradeFromCell={noop} isOwnPick />)
    expect(icon('commish-edit').hasAttribute('data-tile-crowded')).toBe(false)
    expect(icon('trade').getAttribute('data-tile-corner')).toBe('bottom-right')
  })

  it('a traded pick: trade gives way to the history icon, which is last in the corner', () => {
    render(<DraftBoardCell pick={makePick(traded)} isEmpty={false} onTradeFromCell={noop} onViewTradeHistory={noop} />)
    expect(icon('trade').getAttribute('data-tile-crowded')).toBe('true')
    expect(icon('history').getAttribute('data-tile-corner')).toBe('top-left')
    expect(icon('history').hasAttribute('data-tile-crowded')).toBe(false)
  })

  it('a history handler without a traded pick does not crowd the corner', () => {
    render(<DraftBoardCell pick={makePick()} isEmpty={false} onCommissionerEditPick={noop} onViewTradeHistory={noop} />)
    expect(screen.queryByTestId('draft-board-cell-history-5')).toBeNull()
    expect(icon('commish-edit').hasAttribute('data-tile-crowded')).toBe(false)
  })

  it('all three on one of your own made picks: only the last one gets the whole 44px', () => {
    render(<DraftBoardCell pick={makePick(traded)} isEmpty={false} onCommissionerEditPick={noop} onTradeFromCell={noop} onViewTradeHistory={noop} isOwnPick />)
    expect(icon('commish-edit').getAttribute('data-tile-crowded')).toBe('true')
    expect(icon('trade').getAttribute('data-tile-crowded')).toBe('true')
    expect(icon('history').hasAttribute('data-tile-crowded')).toBe(false)
  })
})
