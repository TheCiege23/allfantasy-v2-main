/**
 * NBA Devy has one roster shape (2026-12-24). Creation listed 7 starters, 10 bench and 5 devy seats in the league's
 * settings while saving a template of 11, 6 and 8, and ran a 21-round pro draft into that template's 17 active spots:
 * every team finished its first draft four players over its limit.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

import { DEFAULT_DEVY_SLOTS_NBA, DEFAULT_TAXI_NBA } from '@/lib/devy/constants'
import {
  collegeRoundsAfterLengthChange,
  planStartupDrafts,
  proDraftOfTwoIsNext,
  readStartupCollegeDraft,
  switchStartupDraftMode,
} from '@/lib/draft-defaults/startupCollegeDraft'
import { computeProStartupDraftCapacity, computeStartupDraftCapacity } from '@/lib/draft/draftSettingsPolicy'
import { resolveFormatRosterDefaults } from '@/lib/league/roster-defaults'
import { resolveNbaRosterTemplate } from '@/lib/nba-roster/NbaRosterTemplates'
import { validateRedraftLineup } from '@/lib/redraft/lineupValidation'
import { resolveRedraftRosterConfig } from '@/lib/redraft/rosterConfigResolver'
import { getDraftDefaults, getRosterDefaults } from '@/lib/sport-defaults/SportDefaultsRegistry'

const template = resolveNbaRosterTemplate('devy').slots
const RESERVE = ['BN', 'IL', 'TAXI', 'DEVY']
const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0)
const starters = Object.fromEntries(Object.entries(template).filter(([key]) => !RESERVE.includes(key)))
const ACTIVE = sum(starters) + template.BN!
/** The template as the draft room reads it (RosterTemplateService). */
const asDraftSlots = (slots: Record<string, number>) =>
  Object.entries(slots).map(([slotName, n]) => ({
    slotName,
    starterCount: RESERVE.includes(slotName) || slotName === 'CAMPUS' || slotName.startsWith('C2C_BN') ? 0 : n,
    benchCount: slotName === 'BN' || slotName.startsWith('C2C_BN') ? n : 0,
    reserveCount: slotName === 'IL' ? n : 0,
    taxiCount: slotName === 'TAXI' ? n : 0,
    devyCount: slotName === 'DEVY' || slotName === 'CAMPUS' ? n : 0,
  }))

describe('the settings a new league records and the template it plays on', () => {
  it('are the same shape: starters, bench, injured list, taxi and devy', () => {
    const roster = resolveFormatRosterDefaults({ sport: 'NBA', formatId: 'devy' })
    expect(roster).toMatchObject({ starterSlots: starters, benchSlots: template.BN, irSlots: template.IL, taxiSlots: template.TAXI, devySlots: template.DEVY })
    expect(getRosterDefaults('NBA', 'devy_dynasty').starter_slots).toEqual(starters)
  })

  it('hold the taxi and devy seats the league config is created with', () => {
    expect(template).toMatchObject({ TAXI: DEFAULT_TAXI_NBA, DEVY: DEFAULT_DEVY_SLOTS_NBA })
  })

  it('every flex spot says who can fill it', () => {
    const flex = Object.fromEntries(getRosterDefaults('NBA', 'devy_dynasty').flex_definitions.map((f) => [f.slotName, f.allowedPositions]))
    expect(flex.UTIL).toEqual(expect.arrayContaining(['PG', 'SG', 'SF', 'PF', 'C']))
    for (const slot of Object.keys(flex)) expect(starters).toHaveProperty(slot)
  })
})

describe('the pro draft', () => {
  it('has one round per active spot, and none for taxi or devy', () => {
    expect(ACTIVE).toBe(17)
    expect(getDraftDefaults('NBA', 'devy_dynasty').rounds_default).toBe(ACTIVE)
    expect(computeProStartupDraftCapacity(asDraftSlots(template))).toBe(ACTIVE)
    // The single-draft count, which a merged draft uses, still holds the devy seats.
    expect(computeStartupDraftCapacity(asDraftSlots(template))).toBe(ACTIVE + DEFAULT_DEVY_SLOTS_NBA)
  })

  it("leaves a C2C league's college lineup and campus seats to its college draft", () => {
    expect(computeProStartupDraftCapacity(asDraftSlots(resolveNbaRosterTemplate('c2c').slots))).toBe(15)
  })

  it('a roster drafted that long passes the lineup check; four more players do not', () => {
    const config = resolveRedraftRosterConfig('NBA', { nba_roster_config: { slots: template } })
    const open = Object.entries(starters).flatMap(([slot, n]) => Array.from({ length: n }, () => slot))
    const POSITION: Record<string, string> = { PG: 'PG', SG: 'SG', G: 'PG', SF: 'SF', PF: 'PF', F: 'SF', C: 'C', UTIL: 'PG' }
    const drafted = (rounds: number) =>
      Array.from({ length: rounds }, (_, i) => ({
        playerId: `p${i}`, playerName: `P${i}`, position: POSITION[open[i] ?? 'UTIL']!, slotType: open[i] ?? 'BENCH', sport: 'NBA',
      }))
    const check = (rounds: number) => validateRedraftLineup({ sport: 'NBA', week: 1, players: drafted(rounds) as never, rosterConfig: config })
    expect(check(getDraftDefaults('NBA', 'devy_dynasty').rounds_default).issues).toEqual([])
    expect(check(ACTIVE + DEFAULT_TAXI_NBA).issues.map((i) => i.code)).toContain('bench_slot_overflow')
  })
})

describe('one merged draft', () => {
  const plan = (merged: boolean, rounds: number) =>
    planStartupDrafts({ format: 'devy', rounds, devyConfig: { enabled: true, devyRounds: [16, 17] }, c2cConfig: null, collegeDraftRounds: 5, mergedDevyRounds: 5, merged })

  it('ends with one college-only round per devy seat', () => {
    expect(plan(true, 22).first).toMatchObject({ rounds: 22, draftModeLabel: null, devyConfig: { enabled: true, devyRounds: [18, 19, 20, 21, 22] } })
  })

  it('switching to it and back keeps both halves whole', () => {
    const two = plan(false, 17)
    expect(two.first).toMatchObject({ rounds: 17, devyConfig: { devyRounds: [] } })
    const one = switchStartupDraftMode(two.state, { rounds: 17, devyConfig: two.first.devyConfig, c2cConfig: null }, 'merged')!
    expect(one).toMatchObject({ rounds: 22, draftModeLabel: null, devyConfig: { devyRounds: [18, 19, 20, 21, 22] } })
    // Read back from the league's settings, as the switch does.
    const stored = readStartupCollegeDraft({ startupCollegeDraft: one.state })!
    const back = switchStartupDraftMode(stored, { rounds: 22, devyConfig: one.devyConfig, c2cConfig: null }, 'separate')!
    expect(back).toMatchObject({ rounds: 17, draftModeLabel: 'startup_pro', devyConfig: { devyRounds: [] }, state: two.state })
  })

  it('keeps its college rounds last when its length changes', () => {
    expect(collegeRoundsAfterLengthChange([18, 19, 20, 21, 22], 22, 21)).toEqual([17, 18, 19, 20, 21])
    expect(collegeRoundsAfterLengthChange([14, 15], 15, 16)).toEqual([15, 16])
    // Nothing to move: no list, the same length, a list the commissioner placed elsewhere, or a college-only draft.
    expect(collegeRoundsAfterLengthChange(undefined, 22, 21)).toBeNull()
    expect(collegeRoundsAfterLengthChange([], 22, 21)).toBeNull()
    expect(collegeRoundsAfterLengthChange([21, 22], 22, 22)).toBeNull()
    expect(collegeRoundsAfterLengthChange([3, 4], 22, 21)).toBeNull()
    expect(collegeRoundsAfterLengthChange([1, 2, 3], 3, 4)).toBeNull()
  })
})

describe('which draft a league is on', () => {
  it('is the pro one only until the college draft opens', () => {
    const plan = { mode: 'separate', format: 'devy', collegeRounds: 5, status: 'pending' }
    expect(proDraftOfTwoIsNext({ startupCollegeDraft: plan })).toBe(true)
    expect(proDraftOfTwoIsNext({ startupCollegeDraft: { ...plan, status: 'open' } })).toBe(false)
    expect(proDraftOfTwoIsNext({ startupCollegeDraft: { ...plan, mode: 'merged' } })).toBe(false)
    expect(proDraftOfTwoIsNext({})).toBe(false)
  })
})
