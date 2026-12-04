/**
 * AF ADP with no drafts behind it is the market's number, and the board says "Market" (owner, 2026-12-04: best ball
 * gets its own ADP board, which starts with no drafts, "show market ADP labelled Market until the AF board has samples").
 *
 * `computeAfAdp` already falls back to the market number when no imported or AllFantasy drafts have taken a player
 * (market weight 1). Before this, that number was drawn in AF blue as if it were AllFantasy's own.
 */
import React from 'react'
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { SleeperPoolTable } from '@/components/app/draft-room/SleeperPoolTable'
import { AF_ADP_MARKET_LABEL, afAdpCellTitle, afAdpIsMarketOnly } from '@/lib/draft-room/adpReadinessCopy'
import { computeAfAdp } from '@/lib/adp/afAdp'

const MARKET_ONLY = { market: 1, imported: 0, af: 0 }
const BLENDED = { market: 0.6, imported: 0.3, af: 0.1 }

describe('market-only AF ADP', () => {
  it('is what the blend returns for a player no draft has taken yet', () => {
    const af = computeAfAdp({ marketAdp: 41.2, split: null })
    expect(af?.afAdp).toBe(41.2)
    expect(afAdpIsMarketOnly(af?.contributions)).toBe(true)
  })

  it('any draft behind it, imported or ours, and it is AF ADP again', () => {
    expect(afAdpIsMarketOnly(BLENDED)).toBe(false)
    expect(afAdpIsMarketOnly({ market: 0.98, imported: 0.02, af: 0 })).toBe(false)
    expect(afAdpIsMarketOnly({ market: 0.98, imported: 0, af: 0.02 })).toBe(false)
    expect(afAdpIsMarketOnly(null)).toBe(false)
  })

  it('the tooltip says it is the market number for now', () => {
    expect(afAdpCellTitle({ hasValue: true, contributions: MARKET_ONLY })).toMatch(/Market ADP for now/)
    expect(afAdpCellTitle({ hasValue: true, contributions: BLENDED })).toContain('market 60%')
  })
})

describe('the draft room table', () => {
  const render = (contributions: typeof MARKET_ONLY) =>
    renderToStaticMarkup(
      <SleeperPoolTable
        {...({
          filtered: [{ id: 'p1', name: 'Player One', position: 'WR', team: 'BUF', adp: 41.2, afAdp: 41.2, afAdpContributions: contributions }],
          draftedNames: new Set(), selectedPlayer: null, isPlayerQueued: () => false, isPlayerDrafted: () => false,
          canDraft: true, useAiAdp: false, draftSport: 'NFL', onDraftRequest: () => {}, onAddToQueue: () => {}, onPlayerSelect: () => {},
          onCompareTap: () => {}, scrollRef: { current: null }, compareAnchor: null, disableVirtualization: true, onSortChange: () => {},
        } as never)}
      />,
    )

  it('labels a market-only number "Market" and drops the AF blue', () => {
    const html = render(MARKET_ONLY)
    expect(html).toMatch(new RegExp(`-af-adp-market"[^>]*>${AF_ADP_MARKET_LABEL}<`))
    const cell = html.slice(html.indexOf('-af-adp"'), html.indexOf('-af-adp-market"'))
    expect(cell).toContain('41.2')
    expect(cell).not.toContain('--af-blue')
  })

  it('a blended number stays AF blue with no label (positive control)', () => {
    const html = render(BLENDED)
    expect(html).not.toContain('-af-adp-market')
    expect(html).toMatch(/-af-adp"[^>]*style="color:var\(--af-blue/)
  })
})
