/**
 * Dynasty tools a commissioner can find (owner's test, 2026-12-01: "supplemental + dispersal drafts not shown in
 * commissioner hub", "Dynasty War Room and league health — don't see either").
 *
 * What the owner hit: the War Room sat under Matchup (absent until the schedule exists) or fell into League as
 * "AF Legacy"; a native commissioner never reached the settings tab that links the supplemental / dispersal drafts;
 * Commissioner Hub and Commissioner tools linked none of the four; the dispersal "in progress" banner was hard-coded off.
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { buildNativeLeagueNavigation, nativeNavLeafIds, nativeNavTabFor } from '@/lib/league/nativeLeagueNavigation'
import { dynastyFormatCard } from '@/lib/core-app/commissioner/formatCards'
import { dynastyToolLinks } from '@/components/league-settings/hub/LeagueSettingsHubView'

const tabsOf = (ids: string[]) => ids.map((id) => ({ id, label: id === 'war_room' ? 'AF Legacy' : id }))
const BASE = ['native_home', 'draft', 'roster', 'matchups', 'players', 'trades', 'standings', 'war_room', 'settings', 'commissioner']

describe('the sidebar names the Dynasty War Room', () => {
  it('a dynasty league: "Dynasty War Room" in the Dynasty group, before the draft and after it', () => {
    for (const scheduleMade of [false, true]) {
      const nav = buildNativeLeagueNavigation(tabsOf([...BASE, 'dynasty', 'dynasty_taxi', 'dynasty_picks']), true, false, undefined, { scheduleMade })
      const dynasty = nav.find((g) => g.id === 'dynasty')!
      const leaves = dynasty.items.flatMap((i) => i.children)
      expect(leaves.find((c) => c.id === 'war_room')?.label, `scheduleMade=${scheduleMade}`).toBe('Dynasty War Room')
      // Once, and never as "AF Legacy" under League or under Matchup.
      expect(nativeNavLeafIds(nav).filter((id) => id === 'war_room')).toHaveLength(1)
    }
  })

  it('a non-dynasty league keeps its War Room under Matchup, unchanged', () => {
    const nav = buildNativeLeagueNavigation(tabsOf(BASE), true, false, undefined, { scheduleMade: true })
    expect(nativeNavTabFor(nav, 'war_room')?.id).not.toBe('dynasty')
    expect(nav.find((g) => g.id === 'dynasty')?.items ?? []).toHaveLength(0)
  })
})

describe('Commissioner Hub: the dynasty card links the tools', () => {
  const facts = { rosterSize: 27, taxiSlots: 4, devySlots: null, rookieDraftRounds: 4, rookieDraftType: 'linear', futurePicksYearsOut: 3, rollover: null }

  it('a native league: supplemental, dispersal, Dynasty War Room and health', () => {
    const card = dynastyFormatCard('L1', facts)
    const byKey = Object.fromEntries(card.links!.map((l) => [l.key, l.href]))
    expect(byKey).toMatchObject({
      supplemental: '/league/L1/supplemental-draft/setup',
      dispersal: '/league/L1/dispersal-draft/setup',
      war_room: '/league/L1?view=war_room',
      health: '#ch-health',
    })
  })

  it('an imported league: health only (its drafts and War Room are not run here)', () => {
    const keys = dynastyFormatCard('L1', { ...facts, native: false }).links!.map((l) => l.key)
    expect(keys).toContain('health')
    expect(keys).not.toContain('supplemental')
    expect(keys).not.toContain('war_room')
  })
})

describe('Settings › Commissioner Hub › Dynasty tools (what a native commissioner actually reaches)', () => {
  // The old Commissioner center carried these until 2026-12-02; the hub's Dynasty tools card does now.
  // "League health" left this card 2026-12-02: the meter leads the same Commissioner Hub tab.
  it('links the three tools', () => {
    expect(dynastyToolLinks('lg1').map((l) => [l.testid, l.href])).toEqual([
      ['hub-dynasty-supplemental', '/league/lg1/supplemental-draft/setup'],
      ['hub-dynasty-dispersal', '/league/lg1/dispersal-draft/setup'],
      ['hub-dynasty-war-room', '/league/lg1?view=war_room'],
    ])
  })

  it('the hub turns the card on for a dynasty-family league, by the dispersal-draft rule', () => {
    const src = readFileSync('components/league-settings/hub/LeagueSettingsHub.tsx', 'utf8')
    expect(src).toMatch(/return isLeagueEligibleForDispersalDraft\(\{/)
    expect(src).toMatch(/dynastyTools: canEdit && native && dynastyTools,/)
  })
})

describe('the dispersal "in progress" banner', () => {
  it('reads the active draft instead of a hard-coded null', () => {
    const src = readFileSync('app/league/[leagueId]/page.tsx', 'utf8')
    expect(src).not.toMatch(/dispersalDraftInProgress=\{null\}/)
    expect(src).toMatch(/^\s*\? await DispersalDraftEngine\.getActiveDraftForLeague\(leagueId\)\.catch\(\(\) => null\)/m)
  })
})
