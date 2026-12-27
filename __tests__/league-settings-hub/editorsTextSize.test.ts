// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Nothing in League Settings reads smaller than 12px (2026-12-25).
 *
 * The editors write their small print as `text-[11px]`, about 650 times, so components/league/league-admin.css raises
 * the class once for all of them. These tests read the editors' own source: an editor that brings a new small size
 * (`text-[10px]`, `sm:text-[11px]`, `fontSize: 11`) fails here until it is raised.
 */
const root = process.cwd()
const read = (p: string) => readFileSync(join(root, p), 'utf8').replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '')
const sources = (dir: string): string[] =>
  readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : [],
  )

const EDITORS = [
  ...sources('components/league-settings'),
  ...sources('app/league/[leagueId]/components/settings'),
  ...sources('app/zombie/components/commissioner'),
  ...sources('app/idp/components/settings'),
  'app/league/[leagueId]/components/LeagueSettingsSubPanels.tsx',
  'app/league/[leagueId]/components/LeagueSettingsModal.tsx',
  'components/i18n/LanguageToggle.tsx',
  'components/survivor/SurvivorIdolSetup.tsx',
  'components/survivor/SurvivorSettingsScreen.tsx',
].map((f) => ({ f, src: read(f) }))
const SHEETS = [
  'components/league/league-admin.css',
  'components/league-settings/hub/league-settings-hub.css',
  'components/league-settings/home/league-settings-home.css',
  'app/league/[leagueId]/components/settings/survivor/survivor-tribe-plan.css',
]

/** The px size each rule of league-admin.css gives, by the words in its selector. */
const raised = [...read('components/league/league-admin.css').matchAll(/([^{}]+)\{[^{}]*font-size:\s*([\d.]+)px/g)].map((m) => ({ selector: m[1], px: Number(m[2]) }))
const raisedTo12 = (word: string) => raised.some((r) => r.px >= 12 && r.selector.includes('.af-league-admin') && r.selector.includes(word))

describe('League Settings text size', () => {
  it('raises every small text class an editor uses to 12px', () => {
    const small = new Map<string, string>()
    for (const { f, src } of EDITORS)
      for (const m of src.matchAll(/(?<![\w:-])(?:[\w-]+:)*text-\[([\d.]+)(px|rem|em)\]/g))
        if (Number(m[1]) * (m[2] === 'px' ? 1 : 16) < 12) small.set(m[0], f)
    expect(small.has('text-[11px]')).toBe(true) // the reader found the editors
    expect([...small].filter(([cls]) => !raisedTo12(`[class~='${cls}']`))).toEqual([])
  })

  it('leaves the Settings page buttons at the larger size they inherit', () => {
    expect(read('components/league-settings/hub/league-settings-hub.css')).toContain('.af-lsh button { font: inherit; }')
    const rule = raised.find((r) => r.selector.includes("[class~='text-[11px]']"))
    expect(rule?.selector.trim()).toMatch(/:not\(\.af-lsh button\)$/)
  })

  it('has no smaller size in the settings sheets', () => {
    const small = SHEETS.flatMap((f) =>
      [...read(f).matchAll(/([^{};]*)\{[^{}]*?font(?:-size)?:[^;{}]*?(?<![\d.])([\d.]+)px/g)].filter((m) => Number(m[2]) < 12).map((m) => `${f}: ${m[1].trim()} ${m[2]}px`),
    )
    expect(small).toEqual([])
  })

  it('has no smaller size written on an element', () => {
    const small = EDITORS.flatMap(({ f, src }) => [...src.matchAll(/fontSize:\s*['"]?([\d.]+)(?:px)?['"]?(?=\s*[,}])/g)].filter((m) => Number(m[1]) < 12).map((m) => `${f}: ${m[0]}`))
    expect(small).toEqual([])
  })

  it('raises the Survivor labels that other screens share', () => {
    const own = ['components/survivor/survivor-core.css', 'components/survivor/survivorIdols.css'].map(read).join('\n')
    const markup = ['components/survivor/SurvivorIdolSetup.tsx', 'components/survivor/SurvivorSettingsScreen.tsx', 'components/survivor/SurvivorIdolCard.tsx'].map(read).join('\n')
    const inEditors = (selector: string) => [...selector.matchAll(/\.([\w-]+)/g)].every((m) => new RegExp(`["'\\s]${m[1]}["'\\s]`).test(markup))
    const small = [...own.matchAll(/([^{}]+)\{[^{}]*font(?:-size)?:[^;{}]*?(?<![\d.])([\d.]+)px/g)].filter((m) => Number(m[2]) < 12 && inEditors(m[1])).map((m) => m[1].trim())
    expect(small.length).toBeGreaterThan(0)
    expect(small.filter((selector) => !raisedTo12(selector))).toEqual([])
  })
})
