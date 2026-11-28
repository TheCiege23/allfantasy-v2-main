/**
 * Settings tab, 2026-11-28 (owner: "the entire settings tab visuals are messed up on PC … make sure all the toggles
 * work"). Two defects: the 184px jump-list column outlived the jump list, so on a wide screen every card sat in it;
 * and a draft switch with no stored value had no switch at all.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildDraftGroups } from '@/lib/league-settings-hub/hubModel'

describe('wide-screen layout', () => {
  it('the settings body is one column at every width', () => {
    const css = readFileSync(join(process.cwd(), 'components/league-settings/hub/league-settings-hub.css'), 'utf8')
    expect(css).not.toMatch(/\.af-lsh-body \{ grid-template-columns: 184px/)
    expect(css).toMatch(/@container \(min-width: 1040px\) \{[\s\S]*?\.af-lsh-body \{ grid-template-columns: minmax\(0, 1fr\);/)
  })
})

describe('draft switches always switch', () => {
  const rows = () => buildDraftGroups({ settings: {} }).flatMap((g) => g.rows)
  it('an unset Auto-start / CPU autopick / Alphabetical sort shows a switch at its real default', () => {
    const byField = Object.fromEntries(rows().filter((r) => r.toggle).map((r) => [r.toggle!.field, r.toggle!.on]))
    expect(byField).toMatchObject({ autostart: false, cpuAutoPick: true, alphabeticalSort: false })
  })
  it('a stored value wins', () => {
    const r = buildDraftGroups({ settings: { autostart: true, cpuAutoPick: false, alphabeticalSort: true } }).flatMap((g) => g.rows)
    const byField = Object.fromEntries(r.filter((x) => x.toggle).map((x) => [x.toggle!.field, x.toggle!.on]))
    expect(byField).toMatchObject({ autostart: true, cpuAutoPick: false, alphabeticalSort: true })
  })
})
