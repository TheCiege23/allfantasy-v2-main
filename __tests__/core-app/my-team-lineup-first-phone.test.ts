/**
 * My team leads with the lineup on every width (2026-11-07, reworked 2026-12-15). The page used to be drawn in
 * one order and re-ordered by CSS on a phone, which put the suggested lineup and the current one in different
 * places on different screens. It is one order now: what to change, the roster it changes, then the tools.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8').replace(/\r\n/g, '\n')
const code = read('components/core-app/af-my-team.css').replace(/\/\*[\s\S]*?\*\//g, '')
const tsx = read('components/core-app/screens/MyTeam.tsx')

describe('my team leads with the lineup', () => {
  it('draws the plan, then the roster, then picks and tools', () => {
    const page = tsx.slice(tsx.indexOf('<header className="af-mt-who">'))
    const at = ['<MyTeamGuide', '<LineupPlanCard', ': roster}', '<FutureDraftPicks', '<WaiverDecisionCard', '<TeamRosterWorkspace'].map((s) => page.indexOf(s))
    expect(at.every((n) => n > 0)).toBe(true)
    expect(at).toEqual([...at].sort((a, b) => a - b))
  })

  it('never moves a section of the page with CSS order', () => {
    const blocks = code.match(/[^{}]+\{[^{}]*\}/g) ?? []
    const moved = blocks.filter((b) => /(^|[;{\s])order:/.test(b) && /\.af-mt > |af-mt-(decision|starters|bench|ir|taxi|head|lock|who)\b/.test(b.split('{')[0]!))
    expect(moved).toEqual([])
  })
})
