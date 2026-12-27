import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { RosterSlotLabel } from '@/components/league-settings/roster/RosterRowControl'
import type { SlotDef } from '@/components/league-settings/roster/types'
import { hubText } from '@/lib/league-settings-hub/hubI18n'
import { buildGeneralGroups } from '@/lib/league-settings-hub/hubModel'
import { scoringFormatText } from '@/lib/league-settings-hub/scoringFormatText'

/**
 * Everything a finger can press in League Settings is at least 44px tall, and its words are never cut (2026-12-27).
 * The sizes come from two sheets plus a few heights written on an element, which beat both sheets, so all three are read.
 */
const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '')
const sources = (dir: string): string[] =>
  readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sources(`${dir}/${e.name}`) : /\.tsx$/.test(e.name) ? [`${dir}/${e.name}`] : [],
  )
/** Every plain rule of a sheet, with the px `min-height` it gives. */
const heights = (css: string) =>
  [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)].flatMap((m) => {
    const px = /(?:^|[;\s])min-height:\s*([\d.]+)px/.exec(m[2]!)
    return px ? [{ selector: m[1]!.trim(), px: Number(px[1]) }] : []
  })
const ADMIN = read('components/league/league-admin.css')
const HUB = read('components/league-settings/hub/league-settings-hub.css')

afterEach(cleanup)

describe('League Settings tap targets', () => {
  it('gives no editor control less than 44px', () => {
    const rules = heights(ADMIN)
    expect(rules.length).toBeGreaterThan(5) // the reader found the sheet
    expect(rules.filter((r) => r.px < 44)).toEqual([])
    for (const word of ['summary', "a:is([class~='inline-block']"]) expect(rules.some((r) => r.px >= 44 && r.selector.includes(word)), word).toBe(true)
  })

  it('raises every short button of the Settings page to 44px on a touch screen', () => {
    const touch = [...HUB.matchAll(/@media \(pointer: coarse\) \{([\s\S]*?)\n\}/g)].flatMap((m) => heights(m[1]!)).filter((r) => r.px >= 44)
    const short = heights(HUB).filter((r) => r.px < 44).map((r) => r.selector).filter((s) => /\.af-lsh-(btn|pill|tab)\b|\ba$/.test(s))
    expect(short.length).toBeGreaterThan(2)
    const control = (s: string) => /\.af-lsh-(btn|pill|tab)\b|\.af-lsh-\w+ a$/.exec(s)![0]
    expect(short.filter((s) => !touch.some((r) => r.selector.includes(control(s))))).toEqual([])
  })

  it('gives a checkbox or radio a 44px label to be tapped through', () => {
    const boxes = "label:has(input:is([type='checkbox'], [type='radio']))"
    const touch = [...HUB.matchAll(/@media \(pointer: coarse\) \{([\s\S]*?)\n\}/g)].flatMap((m) => heights(m[1]!))
    for (const rules of [heights(ADMIN), touch]) expect(rules.some((r) => r.px >= 44 && r.selector.endsWith(boxes))).toBe(true)
    // The rule is about labels, so a box outside one stays as small as the browser draws it.
    const files = [...sources('components/league-settings'), ...sources('app/league/[leagueId]/components'), ...sources('app/zombie/components/commissioner'), 'components/draft-day/DraftDayKit.tsx']
    const all = files.flatMap((f) => { const s = read(f); return [...s.matchAll(/type=(?:"|\{')(?:checkbox|radio)/g)].map((m) => ({ f, before: s.slice(0, m.index) })) })
    expect(all.length).toBeGreaterThan(30) // the reader found them
    expect(all.filter(({ before }) => before.lastIndexOf('<label') <= before.lastIndexOf('</label>')).map(({ f }) => f)).toEqual([])
  })

  it('writes no smaller height on a button, where no sheet can raise it', () => {
    const files = [...sources('components/league-settings'), 'components/draft-day/DraftDayKit.tsx']
    const low = files.flatMap((f) =>
      [...read(f).matchAll(/style=\{\{[^}]*?minHeight:\s*(\d+)/g)].filter((m) => Number(m[1]) >= 24 && Number(m[1]) < 44).map((m) => `${f}: ${m[1]}`),
    )
    expect(low).toEqual([])
  })
})

describe('League Settings words', () => {
  it('shows a roster position in full', () => {
    render(<RosterSlotLabel def={{ key: 'RB', label: 'Running Back', shortLabel: 'RB', category: 'offense' } as SlotDef} />)
    const name = screen.getByText('Running Back')
    expect(name.className).not.toMatch(/truncate|whitespace-nowrap|line-clamp/)
    // Beside a 44px code and the stepper a phone leaves it 28px, which broke it letter by letter: it drops below instead.
    expect(name.className).toMatch(/\bbasis-24\b/)
    expect(name.parentElement?.className).toMatch(/\bflex-wrap\b/)  })

  it('gives the draft order heading room for "Selección"', () => {
    const head = /\.af-lsh-order\[data-head=true\]\s*\{\s*grid-template-columns:\s*([^;]+);/.exec(HUB)
    expect(head?.[1]).toMatch(/^minmax\(40px, max-content\)/)
  })

  it.each([
    ['half_ppr', 'Half PPR', 'Medio PPR'],
    ['HALF_PPR', 'Half PPR', 'Medio PPR'],
    ['half-ppr', 'Half PPR', 'Medio PPR'],
    ['ppr', 'PPR', 'PPR'],
    ['standard', 'Standard', 'Estándar'],
    ['points', 'Points', 'Puntos'],
    ['categories', 'Categories', 'Categorías'],
    ['te_premium', 'TE premium', 'Prima para TE'],
    ['half_ppr_college', 'Half PPR College', 'Medio PPR universitario'],
    ['Best Ball Half PPR', 'Best Ball Half PPR', 'Best Ball: Medio PPR'],
    ['Half PPR + contracts', 'Half PPR + contracts', 'Medio PPR + contratos'],
    ['Dave Special', 'Dave Special', 'Dave Special'],
    ['some_new_code', 'Some new code', 'Some new code'],
  ])('General Settings says the scoring format %s in words', (stored, en, es) => {
    const row = buildGeneralGroups({ league: { sport: 'NFL', scoring: stored } } as Parameters<typeof buildGeneralGroups>[0], 'redraft')
      .flatMap((g) => g.rows)
      .find((r) => r.key === 'scoring')
    expect(row?.value).toBe(en)
    expect(hubText('es', String(row?.value))).toBe(es)
  })

  it('has no scoring format to show for a league without one', () => {
    expect([null, undefined, '', '  '].map(scoringFormatText)).toEqual([null, null, null, null])
  })
})
