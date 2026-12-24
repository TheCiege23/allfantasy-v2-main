import { readFileSync } from 'node:fs'
import path from 'node:path'
import { cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** Skins on the Tournament hub and the Survivor island, which are their own pages outside /league/[id]. */

const h = vi.hoisted(() => ({
  hubSettings: null as unknown,
  leagueSettings: null as unknown,
  personal: null as string | null,
  dbDown: false,
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/league/personalSkinStore', () => ({ getViewerPersonalSkin: async () => h.personal }))
vi.mock('@/lib/prisma', () => {
  const row = async (value: () => unknown) => {
    if (h.dbDown) throw new Error('db down')
    return value()
  }
  return {
    prisma: {
      legacyTournament: { findUnique: () => row(() => ({ hubSettings: h.hubSettings })) },
      league: { findUnique: () => row(() => ({ settings: h.leagueSettings })) },
    },
  }
})

import { HubSkin } from '@/components/league/HubSkin'
import { LEAGUE_SKINS_HIDDEN_STORAGE_KEY } from '@/hooks/useLeagueSkinsHidden'
import { loadSurvivorHubSkin, loadTournamentHubSkin } from '@/lib/league/hubSkin'
import { LEAGUE_CUSTOM_SKINS } from '@/lib/league/leagueCustomSkin'

beforeEach(() => {
  h.hubSettings = null
  h.leagueSettings = null
  h.personal = null
  h.dbDown = false
  window.localStorage.clear()
})
afterEach(cleanup)

const wrapper = (el: HTMLElement) => el.firstElementChild as HTMLElement

describe('reading the skin', () => {
  it('a tournament keeps its pick on hubSettings, a Survivor league on its League settings', async () => {
    h.hubSettings = { af_league_skin: 'cyberpunk' }
    h.leagueSettings = { af_league_skin: 'retro-arcade' }
    expect(await loadTournamentHubSkin('t1', null)).toEqual({ leagueSkin: 'cyberpunk', personalSkin: null })
    expect(await loadSurvivorHubSkin('l1', null)).toEqual({ leagueSkin: 'retro-arcade', personalSkin: null })
  })

  it("adds the signed-in viewer's own skin, and never asks for one when nobody is signed in", async () => {
    h.personal = 'gridiron-classic'
    expect((await loadTournamentHubSkin('t1', 'u1')).personalSkin).toBe('gridiron-classic')
    expect((await loadTournamentHubSkin('t1', null)).personalSkin).toBeNull()
  })

  it('a database error is no skin, not a broken page', async () => {
    h.dbDown = true
    expect(await loadTournamentHubSkin('t1', null)).toEqual({ leagueSkin: null, personalSkin: null })
    expect(await loadSurvivorHubSkin('l1', null)).toEqual({ leagueSkin: null, personalSkin: null })
  })
})

describe('HubSkin', () => {
  it('stamps the league type and the skin, so the type keeps its accent', () => {
    const { container } = render(<HubSkin hub="survivor" leagueSkin="cyberpunk">page</HubSkin>)
    const el = wrapper(container)
    expect(el.dataset).toMatchObject({ hubSkin: 'survivor', leagueSkin: 'survivor', leagueCustomSkin: 'cyberpunk' })
    expect(el.className).toBe('contents')
  })

  it('changes nothing without a skin', () => {
    const { container } = render(<HubSkin hub="tournament" leagueSkin={null}>page</HubSkin>)
    expect(Object.keys(wrapper(container).dataset)).toEqual([])
    expect(container.querySelector('link')).toBeNull()
  })

  it("the commissioner's pick wins over the viewer's own", () => {
    const { container } = render(<HubSkin hub="tournament" leagueSkin="cyberpunk" personalSkin="retro-arcade">page</HubSkin>)
    expect(wrapper(container).dataset.leagueCustomSkin).toBe('cyberpunk')
  })

  it('"Show league skins" off removes it on this device', () => {
    window.localStorage.setItem(LEAGUE_SKINS_HIDDEN_STORAGE_KEY, '1')
    const { container } = render(<HubSkin hub="tournament" leagueSkin="cyberpunk" personalSkin="retro-arcade">page</HubSkin>)
    expect(wrapper(container).dataset.leagueCustomSkin).toBeUndefined()
  })
})

describe('hub-skin.css', () => {
  const css = readFileSync(path.join(process.cwd(), 'components/league/hub-skin.css'), 'utf8')
    .replace(/\r\n/g, '\n')
    .replace(/\/\*[\s\S]*?\*\//g, '')
  const kit = readFileSync(path.join(process.cwd(), 'components/league/league-custom-skin.css'), 'utf8')
  const selectors = [...css.matchAll(/([^{}]+)\{[^{}]*\}/g)].map((m) => m[1].trim())

  it('every rule needs a stamped hub, so a hub with no skin is untouched', () => {
    expect(selectors.length).toBeGreaterThan(10)
    for (const list of selectors) for (const one of list.split(/,\s*(?=\[|html)/)) expect(one).toContain('[data-hub-skin')
  })

  it("never hides a hub's own art or recolours its status colours", () => {
    expect(css).not.toMatch(/display:\s*none|visibility:\s*hidden|background-image:\s*none/)
    expect(css).not.toMatch(/--(survivor-(torch|gold|immune)|tournament-(accent|gold|bubble|active|safe|elim))\s*:/)
  })

  it("Survivor's light page keeps its own ground: only the dark page takes the skin's", () => {
    const grounds = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => /--survivor-(bg|panel)\s*:/.test(m[2]))
    expect(grounds.length).toBe(1)
    expect(grounds[0][1].trim()).toMatch(/^html:not\(\[data-mode='light'\]\)/)
  })

  it('uses only kit values that every skin sets', () => {
    // A block for one named skin may use that skin's own values.
    const shared = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => !m[1].includes('data-league-custom-skin=')).map((m) => m[2])
    const used = new Set([...shared.join('\n').matchAll(/var\((--lcs-[a-z0-9-]+)/g)].map((m) => m[1]))
    expect(used.size).toBeGreaterThan(10)
    for (const skin of LEAGUE_CUSTOM_SKINS) {
      const own = `[data-league-custom-skin='${skin}']`
      const text = [kit, css]
        .flatMap((sheet) => [...sheet.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)])
        .filter((m) => m[1].includes(own))
        .map((m) => m[2])
        .join('\n')
      for (const name of used) expect(text.includes(`${name}:`), `${skin} sets ${name}`).toBe(true)
    }
  })
})
