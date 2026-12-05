/**
 * The 2026-12-04 signed-in device pass (docs/simplify/PLAN.md backlog #7): core home, the league
 * list, create league and the league page, measured at tablet and PC sizes in dark and light on a
 * signed-in local server. These pin the fixes. The measurements themselves (widths, contrast) are in
 * the comments beside each rule; jsdom cannot lay out a page, so these check the rules exist and are
 * wired, and that the old screen-width switch is gone.
 */
import fs from 'node:fs'
import path from 'node:path'
import React from 'react'
import { render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PredraftDraftHome, type PredraftDraftHomeProps } from '@/components/league/draft-home/PredraftDraftHome'

const root = path.resolve(__dirname, '../..')
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8')

function props(over: Partial<PredraftDraftHomeProps> = {}): PredraftDraftHomeProps {
  return {
    leagueId: 'L1',
    leagueName: 'NFL Redraft',
    sport: 'NFL',
    teamCount: 12,
    teams: [{ id: 't1', teamName: 'Team 1', ownerName: 'Dana', avatarUrl: null, draftPosition: 1, filled: true }],
    draftTypeLabel: 'Snake',
    rounds: 15,
    timerSeconds: 90,
    draftDateIso: null,
    scoringLabel: 'PPR',
    inviteUrl: 'https://x.test/join?code=ABC',
    isCommissioner: true,
    onOpenSettings: vi.fn(),
    ...over,
  }
}

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ config: { slots: {} } }) })))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('league page (pre-draft home)', () => {
  it('lays the draft facts out by the column width, not the screen width', () => {
    render(<PredraftDraftHome {...props()} />)
    const facts = screen.getByTestId('predraft-draft-facts')
    expect(facts.className).toContain('af-predraft-facts')
    const grid = facts.firstElementChild as HTMLElement
    // The screen-width switch cut "90 sec per pick" to "90 sec…" in an iPad's ~470px column.
    expect(grid.className).not.toMatch(/\bmd:grid-cols-4\b/)
    expect(grid.className).not.toMatch(/grid-cols-4/)
    expect(grid.className).toContain('grid-cols-2')

    const css = read('components/league/league-workspace.css')
    expect(css).toMatch(/\.af-predraft-facts\s*\{\s*container-type:\s*inline-size;\s*\}/)
    expect(css).toMatch(/@container \(min-width: 660px\)\s*\{\s*\.af-predraft-facts > div\s*\{\s*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/)
  })

  it('Enter draft room is white on a pink that reads at 4.5:1, and the white wins over the workspace link colour', () => {
    // Enter draft room shows once the league is full or has a draft time (league page mockup, 2026-12-05).
    render(<PredraftDraftHome {...props({ draftDateIso: '2030-09-01T23:00:00.000Z' })} />)
    const room = screen.getByTestId('predraft-open-draft-room')
    expect(room.className).toContain('bg-[#d6105a]')
    expect(room.className).not.toContain('bg-[#ff3d81]')
    // `.nl-workspace a { color: inherit }` outranks a plain utility; only the important one holds.
    expect(room.className).toContain('!text-[#ffffff]')
  })

  it('the mock draft link is a full touch target', () => {
    render(<PredraftDraftHome {...props()} />)
    const mock = screen.getByTestId('predraft-start-mock-draft')
    expect(mock.className).toContain('min-h-11')
    expect(mock.className).not.toMatch(/\bblock py-1\b/)
  })

  it('light mode darkens every pink text colour on the page, scoped to the page', () => {
    const { container } = render(<PredraftDraftHome {...props()} />)
    expect(container.querySelector('[data-testid="predraft-draft-home"]')?.className).toContain('af-predraft')
    // The pink classes the rule targets are still the ones the page uses.
    expect(screen.getByTestId('predraft-start-mock-draft').className).toContain('text-[#ff8fb8]')
    expect(screen.getByTestId('predraft-open-draft-settings').className).toContain('text-[#ff8fb8]')

    const css = read('components/league/league-workspace.css')
    const rule = css.match(/html\[data-mode='light'\] \.af-predraft :is\(([^)]*)\)\s*\{\s*color:\s*(#[0-9a-f]+);/)
    expect(rule).not.toBeNull()
    expect(rule![1]).toContain('.text-\\[\\#ff3d81\\]')
    expect(rule![1]).toContain('.text-\\[\\#ff8fb8\\]')
    expect(rule![1]).toContain('.text-\\[\\#ffb8d1\\]')
    expect(rule![2]).toBe('#b0124f')
  })
})

describe('core shell at PC widths', () => {
  const css = read('components/core-app/af-core-shell.css')
  const start = css.indexOf('── PC widths: the top bar stays one row')
  const block = css.slice(start, css.indexOf('── Dual-screen phones, spanned'))

  it('keeps the top bar buttons on one row from 1081px, letting the search give up the room', () => {
    expect(start).toBeGreaterThan(-1)
    expect(block).toMatch(/@media \(min-width: 1081px\)/)
    expect(block).toMatch(/\.af-core\.af-shell \.af-topbar-right\s*\{\s*flex-wrap: nowrap;\s*flex-shrink: 0;/)
    expect(block).toMatch(/\.af-core\.af-shell \.af-topbar \.af-search-wrap\s*\{\s*min-width: 0;/)
  })

  it('keeps nav count badges inside the 188px nav', () => {
    expect(block).toMatch(/\[data-rail-open='true'\] \.af-nav\s*\{\s*padding-inline: 8px;/)
    expect(block).toMatch(/\[data-rail-open='true'\] \.af-nav-item\s*\{\s*gap: 8px;\s*padding-inline: 8px;/)
    expect(block).toMatch(/\.af-nav-label\s*\{\s*min-width: 0;\s*overflow: hidden;\s*text-overflow: ellipsis;/)
    expect(block).toMatch(/\.af-nav-badge\s*\{\s*flex: none;/)
  })
})
