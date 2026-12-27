/**
 * Zombie after the 2026-11-23 audit: the always-dark Zombie scene reads in light mode, player screens speak in plain
 * words (no "Combat & Whisperer command", no QA rehearsal, no raw server errors), your matchup comes before league
 * business, the outbreak grid shows names, one row of navigation, the bash/maul meter never stacks two labels, the
 * War Room fits mid-season, and the full hub says each thing once.
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'

vi.mock('next/link', () => ({ default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => <a href={href} {...rest}>{children}</a> }))

import { ZombieRoleActions } from '@/components/zombie/ZombieRoleActions'
import { ZombieSeasonOperations } from '@/components/zombie/ZombieSeasonOperations'
import { ZombieBashingCard } from '@/components/zombie/ZombieBashingCard'
import { ZombieWarRoomShortcuts } from '@/components/zombie/ZombieWarRoomShortcuts'

const read = (p: string) => readFileSync(path.join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n')
const failing = () => vi.fn(async () => new Response(JSON.stringify({ error: 'harness' }), { status: 503, headers: { 'Content-Type': 'application/json' } }))

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('light mode: the Zombie scene stays dark', () => {
  it('the tab content and header opt out of the light-mode remap and carry dark tokens', () => {
    const ws = read('components/league/native/NativeLeagueWorkspace.tsx')
    expect(ws).toMatch(/nl-tab-content\$\{zombieBanner \? ' af-draft-dark' : ''\}/)
    expect(ws).toMatch(/nl-league-heading\$\{zombieBanner \? ' af-draft-dark' : ''\}/)
    expect(read('components/league/native/zombie-workspace.css')).toMatch(/\.nl-workspace\[data-format=zombie\] \.nl-tab-content,[^{]*\{[^}]*--surface:\s*#0a1d30[^}]*--text:\s*#f4f9fc/)
  })

  // 2026-12-24, on a real league: both team names on the matchup card were dark ink on the dark card, because a token
  // light mode changes further up the page was not put back here. So: every one of those the screens read is put back.
  const strip = (p: string) => read(p).replace(/\/\*[\s\S]*?\*\//g, '')
  const declared = (css: string, selector: RegExp) => new Set(
    [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => selector.test(m[1]))
      .flatMap((m) => [...m[2].matchAll(/(--[a-z0-9-]+)\s*:/g)].map((t) => t[1])))
  const screens = () => strip('components/league/native/screens/native-screens.css') + strip('components/league/native/native-league.css')
  const frame = () => declared(strip('components/league/native/zombie-workspace.css'), /data-format=zombie\] \.nl-tab-content\s*,/)

  it('puts back every colour light mode changes that the league screens read', () => {
    const light = new Set([
      ...declared(strip('components/core-app/af-core.css'), /data-mode='light'\] \.af-core\s*$/),
      ...declared(strip('app/field-brand.css'), /data-mode='light'\]/),
    ])
    const readByScreens = new Set([...screens().matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]))
    // --hero is the glow behind the page and the league heading; zombie art covers it.
    const needed = [...readByScreens].filter((t) => light.has(t) && t !== '--hero')
    expect(needed.length).toBeGreaterThan(15)
    expect(needed.filter((t) => !frame().has(t))).toEqual([])
  })
  it('works the screens’ own aliases and the league skin’s text colours out again inside the frame', () => {
    const aliases = [...declared(screens(), /^\s*\.nl-workspace\s*$/)].filter((t) => t !== '--nl-mono')
    expect(aliases).toContain('--nl-win')
    const lsk = [...declared(strip('components/league/league-type-skin.css'), /data-mode='light'\] \[data-league-skin\] \.af-core\s*$/)]
    expect(lsk).toContain('--lsk-text')
    expect([...aliases, ...lsk].filter((t) => !frame().has(t))).toEqual([])
  })
  it('keeps light mode’s dark inks out of the frame: badges, injury tags and projections', () => {
    const css = strip('components/league/native/screens/native-screens.css') + strip('components/league/league-type-skin.css') + strip('components/core-app/league-actions.css')
    const inks = [...css.matchAll(/html\[data-mode=['"]?light['"]?\] (?:\.league-flow )?\.(league-flow-manage|nls-pos|nls-week-alert|af-inj-tag|af-proj-af)[^{]*\{/g)].map((m) => m[0])
    expect(inks.length).toBe(10)
    for (const rule of inks) expect(rule).toContain(':where(:not(.af-draft-dark *))')
  })
  it('never prints Zombie labels fainter than 4.5:1 on the dark scene (white at 45% measured 4.47, at 40% 3.71)', () => {
    for (const name of ['ZombieHome', 'ZombieArmory', 'ZombieBashingCard', 'ZombieCommandHero', 'ZombieDangerMeter', 'ZombieTradePolicyCard']) {
      expect(read(`components/zombie/${name}.tsx`), name).not.toMatch(/(?<![:\w-])text-white\/(?:[1-3]\d|4[0-5])\b/)
    }
  })
  it('gives the in-season screens room inside the frame, on a phone too', () => {
    const css = strip('components/league/native/zombie-workspace.css')
    const pads = [...css.matchAll(/\.nl-tab-content \.nls \{\s*padding:(\d+)px (\d+)px/g)].map((m) => [Number(m[1]), Number(m[2])])
    expect(pads.length).toBe(2)
    for (const [y, x] of pads) { expect(y).toBeGreaterThanOrEqual(16); expect(x).toBeGreaterThanOrEqual(10) }
  })
  it('prints nothing smaller than 12px (the line above each scene title was 11px until 2026-12-27)', () => {
    const css = strip('components/league/native/zombie-workspace.css')
    const sizes = [...css.matchAll(/font(?:-size)?\s*:\s*[^;}]*?(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]))
    expect(sizes.length).toBeGreaterThanOrEqual(5)
    expect(sizes.filter((px) => px < 12)).toEqual([])
  })
})

describe('plain words on player screens', () => {
  it('decisions card: no ops wording, and a failed load is not the server’s raw error', async () => {
    expect(read('components/zombie/ZombieRoleActions.tsx')).not.toMatch(/Combat &amp; Whisperer command|2025 NFL rules · role choices|Refresh decisions/)
    vi.stubGlobal('fetch', failing())
    render(<ZombieRoleActions leagueId="L1" />)
    await waitFor(() => expect(screen.getByText(/didn’t load/)).toBeTruthy())
    expect(document.body.textContent).not.toMatch(/harness/)
  })
  it('league business: no QA rehearsal or ops wording, and nothing at all when it fails to load', async () => {
    const src = read('components/zombie/ZombieSeasonOperations.tsx')
    expect(src).not.toMatch(/Manager acceptance rehearsal|accounting, universe votes, owner recovery and acceptance|Refresh operations|Loading season operations/)
    vi.stubGlobal('fetch', failing())
    const { container } = render(<ZombieSeasonOperations leagueId="L1" />)
    await new Promise((r) => setTimeout(r, 20))
    expect(container.textContent).toBe('')
  })
  it('full hub: no "Shadow asset", "Identity classified" or "Command summary"', () => {
    expect(read('components/zombie/ZombieCommandHero.tsx')).not.toMatch(/Shadow asset/)
    expect(read('app/zombie/components/ZombieWhispererCard.tsx')).not.toMatch(/Identity classified/)
    expect(read('app/zombie/[leagueId]/ZombieLeagueHomeClient.tsx')).not.toMatch(/title="Command summary"/)
  })
})

describe('the Zombie tab', () => {
  const src = () => read('components/zombie/ZombieHome.tsx')
  it('puts your matchup before league business and the universe map', () => {
    const s = src()
    expect(s.indexOf('id="zombie-week-matchup"')).toBeGreaterThan(0)
    expect(s.indexOf('id="zombie-week-matchup"')).toBeLessThan(s.indexOf('<ZombieSeasonOperations'))
    expect(s.indexOf('id="zombie-week-matchup"')).toBeLessThan(s.indexOf('<ZombieUniverseMap'))
  })
  it('one navigation row: no second Matchups/Items/Rules/Chat chip row', () => {
    expect(src()).not.toMatch(/aria-label="Zombie league"/)
  })
  it('the outbreak grid wraps names instead of cutting them to "The …"', () => {
    expect(src()).not.toMatch(/block truncate text-\[13px\] font-semibold/)
    expect(src()).toMatch(/line-clamp-2/)
  })
  it('the home says the rules once, folded, and lays the outbreak out two across on a phone (2026-11-24)', () => {
    const s = src().replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/^\s*\/\/.*$/gm, '')
    expect(s).not.toContain('Whisperers lead the outbreak. Lose to')
    expect(s).toMatch(/<details className="[^"]*" data-testid="zombie-rules-30s">\s*<summary className="[^"]*min-h-\[44px\][^"]*">/)
    expect(s).toMatch(/className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-\[repeat\(auto-fill,minmax\(150px,1fr\)\)\]" data-testid="zombie-outbreak-grid"/)
    expect(read('components/league/specialty/zombie/ZombieUniverseMap.tsx')).toMatch(/testId="zombie-universe-map"[\s\S]{0,400}?\n\s*fold\n/)
  })
})

describe('the bash/maul meter', () => {
  it('one marker and one label when the two lines are the same number', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    const side = (rosterId: string, name: string, score: number) => ({ rosterId, name, status: 'Survivor', score })
    render(
      <ZombieBashingCard
        m={{ id: 'm1', home: side('a', 'Alpha', 120), away: side('b', 'Bravo', 80), final: false, margin: 40, leader: 'home', atRisk: null, outcome: null, transfer: null, mySide: 'home' } as never}
        rules={{ bashingThreshold: 60, maulingThreshold: 60, bashShare: 1, maulShare: 1 }}
      />,
    )
    expect(screen.getByText('Bash or maul 60')).toBeTruthy()
    expect(screen.queryByText('Bash 60')).toBeNull()
    expect(errors.mock.calls.flat().join(' ')).not.toMatch(/same key/)
    errors.mockRestore()
  })
})

describe('the War Room', () => {
  it('no draft wording mid-season', () => {
    expect(read('components/league/native/NativeLeagueWorkspace.tsx')).not.toMatch(/war_room: \{ label: 'Strategy bunker', detail: 'Plan your draft/)
  })
  it('"1 weapon", not "1 weapons"', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      myRosterId: 'r1', myStatus: 'Survivor', revivedRosterIds: [], myResources: { serums: 1, weapons: 1, ambush: 0 },
    }))))
    render(<ZombieWarRoomShortcuts leagueId="L1" />)
    await waitFor(() => expect(screen.getByText(/Your supplies/)).toBeTruthy())
    expect(screen.getByText(/Your supplies/).textContent).toBe('Your supplies: 1 serum · 1 weapon')
  })
})

describe('the full hub says each thing once', () => {
  it('no second LeagueSafe/FanCred pair and no "Jump to live surfaces" card', () => {
    const s = read('app/zombie/[leagueId]/ZombieLeagueHomeClient.tsx')
    expect(s).not.toMatch(/zombie-quick-leaguesafe|zombie-quick-fancred/)
    expect(s).not.toMatch(/Jump to live surfaces/)
  })
  it('the hero drops the survivor/horde/whisperer tiles the sidebar already counts', () => {
    expect(read('components/zombie/ZombieCommandHero.tsx')).not.toMatch(/label="Survivors"/)
  })
})
