// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The settings editors in LIGHT mode (2026-12-25).
 *
 * They were drawn with fixed colours for a dark page. The hub follows the theme, but it carries `af-draft-dark`, so
 * app/globals.css's light-mode repairs skip it and components/league/league-admin.css is the only sheet that can fix an
 * old colour there. It had turned the white text to ink and left some of the dark buttons under it ("Choose leagues",
 * 1.15:1), and had no light value for blue, violet and the other pale tints (1.14:1). On the Survivor card, which keeps
 * its dark ground, the opposite: light-mode ink on near-black, 1.1:1.
 *
 * These tests read the editors' own source, so an editor that brings a new fixed colour fails here until it has a
 * light value.
 */
const root = process.cwd()
const read = (p: string) => readFileSync(join(root, p), 'utf8').replace(/\r\n/g, '\n')
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '')
const rulesOf = (css: string) => [...noComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1].trim(), body: m[2].trim() }))

const admin = rulesOf(read('components/league/league-admin.css'))
const hubCss = read('components/league-settings/hub/league-settings-hub.css')

type Rgb = [number, number, number]
const rgb = (hex: string): Rgb => {
  const h = hex.replace('#', '')
  const n = parseInt(h.length === 3 ? [...h].map((c) => c + c).join('') : h.slice(0, 6), 16)
  return [n >> 16, (n >> 8) & 255, n & 255]
}
const luminance = (c: Rgb) => {
  const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(rgb(a)), luminance(rgb(b))].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

/** Every source file of the editors the Settings page opens in place. */
function sources(dir: string): string[] {
  return readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(`${dir}/${e.name}`) : e.name.endsWith('.tsx') ? [`${dir}/${e.name}`] : [],
  )
}
const EDITORS = [
  ...sources('components/league-settings'),
  ...sources('app/league/[leagueId]/components/settings'),
  ...sources('app/zombie/components/commissioner'),
  'app/league/[leagueId]/components/LeagueSettingsSubPanels.tsx',
  'components/league/LeagueTypeConfirm.tsx',
  'components/monetization/PlanRefusalNotice.tsx',
]
/** Plain utilities only: `hover:text-…` and `focus:bg-…` are not the resting colour. */
function classesIn(pattern: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const f of EDITORS) {
    const src = noComments(read(f)).replace(/^[ \t]*\/\/.*$/gm, '')
    for (const m of src.matchAll(new RegExp(`(?<![\\w:/.-])${pattern}`, 'g'))) if (!out.has(m[0])) out.set(m[0], f)
  }
  return out
}

/** What each rule of league-admin.css paints in light mode (a rule with no mode works in both), by class. */
const painted = admin
  .filter(({ selector }) => !/\[aria-pressed='true'\]\s*$/.test(selector) && !/data-mode='(?!light)/.test(selector))
  .map(({ selector, body }) => ({
    props: new Set([...body.matchAll(/(?:^|;)\s*([\w-]+)\s*:/g)].map((m) => m[1])),
    names: [...selector.matchAll(/\[class(\^|\*|~)='([^']+)'\]/g)].map(([, op, raw]) => ({ op: raw.startsWith(' ') ? '^' : op, v: raw.trim() })),
  }))
const hasValue = (cls: string, prop: string) =>
  painted.some((r) => r.props.has(prop) && r.names.some(({ op, v }) => (op === '~' ? cls === v : op === '^' ? cls.startsWith(v) : cls.includes(v))))

describe('settings editors in light mode', () => {
  it('gives every fixed text colour an editor uses a light value', () => {
    const used = classesIn(String.raw`text-(?:(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(?:50|100|200|300|400)|\[#[0-9a-fA-F]{6}\]|white)(?:/(?:\d+|\[[\d.]+\]))?`)
    expect(used.size).toBeGreaterThan(80)
    const missing = [...used].filter(([cls]) => {
      const hex = /#([0-9a-fA-F]{6})/.exec(cls)?.[0]
      // Ink written for a bright button (`bg-cyan-400 text-[#04121a]`) already reads on it.
      if (hex && luminance(rgb(hex)) < 0.05) return false
      return !hasValue(cls, 'color')
    })
    expect(missing).toEqual([])
  })

  it('gives every dark panel or button an editor draws a light ground, so ink never sits on navy', () => {
    const used = classesIn(String.raw`bg-(?:\[#[0-9a-fA-F]{6}\](?:/\d+)?|(?:slate|gray|zinc|neutral|stone)-9(?:00|50)(?:/\d+)?)`)
    const dark = [...used].filter(([cls]) => {
      const hex = /#([0-9a-fA-F]{6})/.exec(cls)?.[0]
      return !hex || luminance(rgb(hex)) < 0.05
    })
    expect(dark.length).toBeGreaterThan(8)
    expect(dark.filter(([cls]) => !hasValue(cls, 'background-color'))).toEqual([])
  })

  it('uses the light colours globals.css gives the same classes, and each reads at 4.5:1', () => {
    const globals = rulesOf(read('app/globals.css'))
    const card = '#ffffff'
    const well = /--lsh-card-2: (#f\w{5});/.exec(hubCss)?.[1] ?? ''
    for (const hue of ['orange', 'pink', 'fuchsia', 'purple', 'violet', 'indigo', 'blue', 'sky', 'teal', 'lime']) {
      const ours = admin.find((r) => r.selector.includes(`[class^='text-${hue}-']`))
      const theirs = globals.find((r) => r.selector.includes(`.text-${hue}-300,`) && r.selector.startsWith('html:not('))
      expect(ours?.body, hue).toBe(theirs?.body)
      const ink = /#[0-9a-f]{6}/.exec(ours?.body ?? '')?.[0] ?? '#ffffff'
      for (const ground of [card, well]) expect(contrast(ink, ground), `${hue} on ${ground}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('changes light mode only, and leaves the two dark panels alone', () => {
    const css = read('components/league/league-admin.css')
    const added = rulesOf(css.slice(css.indexOf('/* ─── Light mode: the dark-panel colours'), css.indexOf('/* Two panels keep their own dark ground')))
    expect(added.length).toBeGreaterThan(20)
    for (const { selector } of added) {
      expect(selector).toMatch(/^:where\(html\[data-mode='light'\]\) \.af-league-admin /)
      expect(selector).toContain(':where(:not(.svk, .svk *, .zombie-renewal-shell, .zombie-renewal-shell *))')
    }
  })
})

describe('the Survivor card keeps its dark ground in light mode', () => {
  it('opts out of the site-wide light repairs on all three of its states', () => {
    const roots = [...read('components/survivor/SurvivorSettingsScreen.tsx').matchAll(/<div className="(svk\b[^"]*)"/g)].map((m) => m[1])
    expect(roots.filter((c) => c === 'svk af-draft-dark')).toHaveLength(3)
  })

  it('carries its own light-on-dark ink, readable on its cards', () => {
    const island = admin.find((r) => r.selector === "html[data-mode='light'] .af-league-admin :is(.svk, .zombie-renewal-shell)")
    const token = (name: string) => new RegExp(`${name}: (#[0-9a-f]{6})`).exec(island?.body ?? '')?.[1] ?? '#000000'
    const card = /--svk-card2?:\s*(#[0-9a-f]{6})/.exec(read('components/survivor/survivor-core.css'))?.[1] ?? '#ffffff'
    expect(luminance(rgb(card))).toBeLessThan(0.02)
    for (const name of ['--text', '--text2', '--muted', '--faint', '--good', '--warn', '--bad']) {
      expect(contrast(token(name), card), name).toBeGreaterThanOrEqual(4.5)
    }
    // Without its own accent, a picked option took the light theme's dark teal: 2.2:1.
    expect(island?.body).toMatch(/--accent: var\(--lsh-accent, #22d3ee\)/)
  })
})

describe('the hub around the editors', () => {
  it('draws the Urgent, Soon and Suggestion tags dark enough on a light card', () => {
    const light = hubCss.slice(hubCss.indexOf('html[data-mode="light"] .af-lsh,'))
    for (const tag of ['bad', 'warn', 'info']) {
      const ink = new RegExp(`--lsh-tag-${tag}: (#[0-9a-f]{6});`).exec(light)?.[1] ?? '#ffffff'
      expect(contrast(ink, '#f9fafa'), tag).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('draws the waiver controls through the editors’ colour bridge', () => {
    expect(read('components/league-settings/hub/LeagueSettingsHubView.tsx')).toMatch(
      /<div className="af-core af-lsh-core-host af-league-admin min-w-0">\s*<CommissionerWaiverControls /,
    )
  })
})

describe('Settings on the Zombie scene, which stays dark in light mode', () => {
  it('puts a light card behind every tab it draws straight on the scene', () => {
    const rule = rulesOf(read('components/league/native/zombie-workspace.css')).find((r) => r.selector.includes('.af-lsh-tab'))
    expect(rule?.selector).toBe("html[data-mode='light'] .nl-workspace[data-format=zombie] .af-lsh-tab:not([aria-selected=true])")
    expect(rule?.body).toContain('background:var(--lsh-card)')
    const light = hubCss.slice(hubCss.indexOf('html[data-mode="light"] .af-lsh,'))
    const token = (name: string) => new RegExp(`${name}: (#[0-9a-f]{6});`).exec(light)?.[1] ?? '#000000'
    expect(contrast(token('--lsh-chip-text'), token('--lsh-card'))).toBeGreaterThanOrEqual(4.5)
  })
})

describe('the Commissioner Hub button on phones', () => {
  const css = noComments(read('components/league-home/league-home-actions.css'))
  const narrow = css.slice(css.indexOf('@media (max-width: 1023px)'), css.indexOf('@media (max-width: 539px)'))

  it('scrolls away on Settings, where it covered an open editor’s Done button', () => {
    expect(narrow).toMatch(/\.nl-content:has\(> \.nl-tab-content\[data-view='settings'\]\) > \.league-home-actions \{ position: static; \}/)
  })

  it('still stays at the top of every other section', () => {
    expect(narrow).toMatch(/\.league-home-actions \{\s*position: sticky;/)
  })

  it('names the section the way the workspace does', () => {
    const workspace = read('components/league/native/NativeLeagueWorkspace.tsx')
    expect(workspace).toMatch(/<div className="nl-content">\s*\{leagueActions\}/)
    expect(workspace).toMatch(/className=\{`nl-tab-content[^>]*data-view=\{activeTab\}/)
    expect(read('app/league/[leagueId]/LeagueShell.tsx')).toMatch(/\{ id: 'settings', label:/)
  })
})
