// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * `startingSlots` answers "which slot does starter 3 sit in", which only Sleeper-shaped leagues can say. Anything
 * asking "who could start here" wants `startingSeats`. On 2026-12-24 ten screens asked the first for the second, and
 * every ESPN, Yahoo, Fantrax and Fleaflicker league got no waiver suggestion.
 *
 * A new caller must be one that matches slots to starters by position in the list. Everybody else: `startingSeats`.
 */
const INDEXES_STARTERS = [
  'lib/core-app/playerFinderDailyImpact.ts',
  'lib/core-app/playerImpact.ts',
  'lib/core-app/playerLeagueView.ts',
  'lib/core-app/slotEligibility.ts',
  'lib/waivers/waiverBoard.ts',
]

const source = (path: string) => readFileSync(path, 'utf8')
const callers = (name: string) =>
  execFileSync('git', ['grep', '-lE', `\\b${name}\\(`, '--', 'lib', 'app', 'components', 'server'], { encoding: 'utf8' })
    .split('\n')
    .filter((f) => f && !/\.test\.tsx?$/.test(f))
    .sort()

describe('who may ask for slots in lineup order', () => {
  it('only the readers that match a slot to a starter by index', () => {
    expect(callers('startingSlots')).toEqual(INDEXES_STARTERS)
    for (const file of INDEXES_STARTERS.filter((f) => !f.endsWith('slotEligibility.ts'))) {
      expect(source(file), file).toContain('slotForStarterIndex(')
    }
  })

  it('CONTROL: the search finds the other reader too', () => {
    expect(callers('startingSeats').length).toBeGreaterThan(10)
  })
})
