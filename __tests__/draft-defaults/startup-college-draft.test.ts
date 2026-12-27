/**
 * Devy and C2C startup drafts: a pro draft then a college draft by default, one merged draft when the
 * commissioner turns it on (owner's rule, 2026-11-22). lib/draft-defaults/startupCollegeDraft.ts.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  collegeDraftRoundConfig,
  draftRoundSide,
  fitStartupDraftToSeats,
  isDevyCollegeRound,
  openStartupCollegeDraftInTransaction,
  planStartupDrafts,
  poolTypeForStartupDraftLabel,
  readStartupCollegeDraft,
  roundListsAfterLengthChange,
  startupDraftChoice,
  supportsSeparateStartupDrafts,
  switchStartupDraftMode,
} from '@/lib/draft-defaults/startupCollegeDraft'
import { validateC2CEligibilityAsync, validateDevyEligibilityAsync } from '@/lib/live-draft-engine/PickValidation'

// The configs the league defaults give one draft (measured from getLeagueDefaults, 2026-11-22).
const NFL_DEVY = { enabled: true, adapterId: 'nfl_devy', devySlotCount: 6 }
const NFL_C2C = { enabled: true, collegeRounds: [14, 15] }
/** The seats of the rosters those leagues save (lib/nfl-roster/NflRosterTemplates.ts). */
const DEVY_SEATS = { pro: 22, college: 6 }
const C2C_SEATS = { pro: 21, college: 19 }
const devy = (merged: boolean, seats = DEVY_SEATS) => planStartupDrafts({ format: 'devy', seats, devyConfig: NFL_DEVY, c2cConfig: null, merged })
const c2c = (merged: boolean, seats = C2C_SEATS) => planStartupDrafts({ format: 'c2c', seats, devyConfig: null, c2cConfig: NFL_C2C, merged })
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

describe('which leagues get two drafts', () => {
  it('NFL and NBA Devy / C2C: the pool keeps pro and college apart there', () => {
    for (const format of ['devy', 'c2c']) for (const sport of ['NFL', 'nba']) expect(supportsSeparateStartupDrafts(format, sport)).toBe(true)
  })
  it('a college-sport league, and every other format, keeps one draft', () => {
    for (const sport of ['NCAAF', 'NCAAB']) expect(supportsSeparateStartupDrafts('c2c', sport)).toBe(false)
    expect(supportsSeparateStartupDrafts('dynasty', 'NFL')).toBe(false)
  })
})

describe('planStartupDrafts: one round per seat', () => {
  it('Devy, default: a pro-only draft of the pro seats, then a college draft of the DEVY seats', () => {
    const plan = devy(false)
    expect(plan.first).toMatchObject({ rounds: 22, draftModeLabel: 'startup_pro', devyConfig: { enabled: true, devyRounds: [] }, c2cConfig: null })
    expect(plan.first.devyConfig).toMatchObject({ adapterId: 'nfl_devy' })
    expect(plan.state).toEqual({ mode: 'separate', format: 'devy', collegeRounds: 6, status: 'pending' })
  })

  it("C2C, default: the pro seats, then the whole college lineup, whatever rounds the league's defaults listed", () => {
    const plan = c2c(false)
    expect(plan.first).toMatchObject({ rounds: 21, draftModeLabel: 'startup_pro', c2cConfig: { enabled: true, collegeRounds: [] }, devyConfig: null })
    expect(plan.state).toEqual({ mode: 'separate', format: 'c2c', collegeRounds: 19, status: 'pending' })
  })

  it('merged: one draft of both, its last rounds college-only, one per college seat', () => {
    expect(devy(true).first).toMatchObject({ rounds: 28, draftModeLabel: null, devyConfig: { adapterId: 'nfl_devy', enabled: true, devyRounds: range(23, 28) }, c2cConfig: null })
    expect(c2c(true).first).toMatchObject({ rounds: 40, draftModeLabel: null, c2cConfig: { enabled: true, collegeRounds: range(22, 40) }, devyConfig: null })
    expect(c2c(true).state).toEqual({ mode: 'merged', format: 'c2c', collegeRounds: 19, status: 'open' })
  })

  it('a roster with no college seats drafts pros only, in one draft or two', () => {
    for (const merged of [true, false]) {
      expect(devy(merged, { pro: 22, college: 0 })).toMatchObject({ first: { rounds: 22, devyConfig: { devyRounds: [] } }, state: { collegeRounds: 0 } })
    }
  })

  it('past the 50-round limit a merged draft gives up college rounds, never pro ones', () => {
    expect(c2c(true, { pro: 40, college: 19 }).first).toMatchObject({ rounds: 50, c2cConfig: { collegeRounds: range(41, 50) } })
    // Two drafts have no such limit, and the league still knows it has 19 college seats.
    expect(c2c(false, { pro: 40, college: 19 })).toMatchObject({ first: { rounds: 40 }, state: { collegeRounds: 19 } })
    expect(c2c(true, { pro: 40, college: 19 }).state.collegeRounds).toBe(19)
  })
})

describe('fitStartupDraftToSeats: a roster edit before the draft', () => {
  it('moves both halves of a two-draft startup', () => {
    const { state, first } = devy(false)
    expect(fitStartupDraftToSeats(state, first, { pro: 23, college: 7 })).toMatchObject({ first: { rounds: 23, devyConfig: { devyRounds: [] } }, state: { mode: 'separate', collegeRounds: 7, status: 'pending' } })
  })

  it('keeps a merged draft\'s college rounds last, one per seat', () => {
    const { state, first } = c2c(true)
    expect(fitStartupDraftToSeats(state, first, { pro: 22, college: 18 }).first).toMatchObject({ rounds: 40, c2cConfig: { collegeRounds: range(23, 40) } })
    expect(fitStartupDraftToSeats(state, first, { pro: 21, college: 20 }).first).toMatchObject({ rounds: 41, c2cConfig: { collegeRounds: range(22, 41) } })
  })

  it('leaves college rounds the commissioner placed elsewhere, while there is still one per seat', () => {
    const { state, first } = devy(true)
    const placed = { ...first, devyConfig: { ...first.devyConfig, devyRounds: range(1, 6) } }
    expect(fitStartupDraftToSeats(state, placed, { pro: 23, college: 6 }).first).toMatchObject({ rounds: 29, devyConfig: { adapterId: 'nfl_devy', devyRounds: range(1, 6) } })
    expect(fitStartupDraftToSeats(state, placed, { pro: 22, college: 7 }).first).toMatchObject({ rounds: 29, devyConfig: { devyRounds: range(23, 29) } })
  })
})

describe('roundListsAfterLengthChange: the Draft tab changes only the length', () => {
  it('a merged draft keeps its college rounds last, a college draft stays college-only, a pro draft lists none', () => {
    expect(roundListsAfterLengthChange({ ...c2c(true).first }, 39)).toEqual({ c2cConfig: { enabled: true, collegeRounds: range(21, 39) } })
    expect(roundListsAfterLengthChange({ draftModeLabel: 'college', rounds: 6, devyConfig: { enabled: true, devyRounds: range(1, 6) }, c2cConfig: null }, 8)).toEqual({ devyConfig: { enabled: true, devyRounds: range(1, 8) } })
    expect(roundListsAfterLengthChange({ ...devy(false).first }, 23)).toEqual({})
    expect(roundListsAfterLengthChange({ draftModeLabel: null, rounds: 15 }, 16)).toEqual({})
  })
})

describe('draftRoundSide: which players a round takes', () => {
  it('reads the round list, and no list as any player', () => {
    const merged = devy(true).first
    expect([22, 23, 28].map((r) => draftRoundSide(merged, r))).toEqual(['pro', 'college', 'college'])
    expect([21, 22].map((r) => draftRoundSide(c2c(true).first, r))).toEqual(['pro', 'college'])
    expect(draftRoundSide(devy(false).first, 1)).toBe('pro')
    expect(draftRoundSide({ draftModeLabel: null, devyConfig: NFL_DEVY }, 1)).toBeNull()
    expect(draftRoundSide({ draftModeLabel: null, devyConfig: { enabled: false, devyRounds: [1] } }, 1)).toBeNull()
    expect(draftRoundSide({ draftModeLabel: 'merged_rookie_college', c2cConfig: { annualSeason: 2027 } }, 1)).toBeNull()
    expect(draftRoundSide(null, 1)).toBeNull()
  })

  it('a DEVY seat is filled by a devy college round only, never a C2C one', () => {
    expect(isDevyCollegeRound(devy(true).first, 23)).toBe(true)
    expect(isDevyCollegeRound(devy(true).first, 22)).toBe(false)
    expect(isDevyCollegeRound(c2c(true).first, 40)).toBe(false)
    expect(isDevyCollegeRound({ draftModeLabel: 'college', devyConfig: NFL_DEVY }, 1)).toBe(true)
  })
})

describe('the round restrictions the engine already enforces', () => {
  const db = (college: boolean) => ({ devyPlayer: { findFirst: vi.fn(async () => (college ? { graduatedToNFL: false } : null)) } })

  it('the pro draft refuses a college player in every round, and takes a pro', async () => {
    const { first } = c2c(false)
    const c2cConfig = first.c2cConfig as { enabled: boolean; collegeRounds: number[] }
    for (const currentRound of [1, 13]) {
      expect((await validateC2CEligibilityAsync({ currentRound, playerName: 'A', c2cConfig }, db(true))).valid).toBe(false)
      expect((await validateC2CEligibilityAsync({ currentRound, playerName: 'B', c2cConfig }, db(false))).valid).toBe(true)
    }
    const devyConfig = devy(false).first.devyConfig as { enabled: boolean; devyRounds: number[] }
    expect((await validateDevyEligibilityAsync({ currentRound: 21, playerName: 'A', devyConfig }, db(true))).valid).toBe(false)
  })

  it('the college draft takes only college players, in every round', async () => {
    const { c2cConfig } = collegeDraftRoundConfig('c2c', 6, null)
    for (const currentRound of [1, 6]) {
      expect((await validateC2CEligibilityAsync({ currentRound, playerName: 'A', c2cConfig: c2cConfig as never }, db(true))).valid).toBe(true)
      expect((await validateC2CEligibilityAsync({ currentRound, playerName: 'B', c2cConfig: c2cConfig as never }, db(false))).valid).toBe(false)
    }
    const { devyConfig } = collegeDraftRoundConfig('devy', 6, NFL_DEVY)
    expect(devyConfig).toMatchObject({ adapterId: 'nfl_devy', devyRounds: [1, 2, 3, 4, 5, 6] })
    expect((await validateDevyEligibilityAsync({ currentRound: 4, playerName: 'B', devyConfig: devyConfig as never }, db(false))).valid).toBe(false)
  })

  it('each draft reads its own side of the pool', () => {
    expect(poolTypeForStartupDraftLabel('startup_pro', { isC2C: true, isDevy: false })).toBe('startup_pro')
    expect(poolTypeForStartupDraftLabel('startup_pro', { isC2C: false, isDevy: true })).toBe('startup_vet')
    expect(poolTypeForStartupDraftLabel('college', { isC2C: true, isDevy: false })).toBe('startup_college')
    expect(poolTypeForStartupDraftLabel('college', { isC2C: false, isDevy: true })).toBe('devy')
    expect(poolTypeForStartupDraftLabel(null, { isC2C: true, isDevy: false })).toBeNull()
    expect(poolTypeForStartupDraftLabel('rookie', { isC2C: true, isDevy: false })).toBeNull()
  })
})

describe('openStartupCollegeDraftInTransaction', () => {
  const pro = {
    id: 's1', draftModeLabel: 'startup_pro', draftType: 'snake', teamCount: 12, slotOrder: [{ slot: 1, rosterId: 'r1' }],
    timerSeconds: 90, thirdRoundReversal: false, sportType: 'NFL', cpuAutoPick: true, aiAutoPick: false,
    devyConfig: null, c2cConfig: { enabled: true, collegeRounds: [] },
  }
  const tx = (settings: unknown, existing = 0) => ({
    league: { findUnique: vi.fn(async () => ({ settings })), update: vi.fn(async () => ({})) },
    draftSession: { count: vi.fn(async () => existing), create: vi.fn(async () => ({ id: 's2' })) },
  })
  const pending = { theme: 'x', startupCollegeDraft: { mode: 'separate', format: 'c2c', collegeRounds: 6, status: 'pending' } }

  it('opens the college draft when the pro draft completes: college-only, same order, and marks it open', async () => {
    const t = tx(pending)
    expect(await openStartupCollegeDraftInTransaction(t, 'L', pro)).toBe('s2')
    expect(t.draftSession.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        leagueId: 'L', status: 'pre_draft', rounds: 6, teamCount: 12, slotOrder: pro.slotOrder, draftModeLabel: 'college',
        c2cConfig: { enabled: true, collegeRounds: [1, 2, 3, 4, 5, 6] },
      }),
    })
    expect(t.league.update).toHaveBeenCalledWith({
      where: { id: 'L' },
      data: { settings: { theme: 'x', startupCollegeDraft: { ...pending.startupCollegeDraft, status: 'open' } } },
    })
  })

  it('does nothing for any other draft, a merged league, an opened plan, or a second call', async () => {
    for (const [settings, session, existing] of [
      [pending, { ...pro, draftModeLabel: null }, 0],
      [pending, { ...pro, draftModeLabel: 'rookie' }, 0],
      [{ startupCollegeDraft: { ...pending.startupCollegeDraft, mode: 'merged' } }, pro, 0],
      [{ startupCollegeDraft: { ...pending.startupCollegeDraft, status: 'open' } }, pro, 0],
      [{}, pro, 0],
      [pending, pro, 1],
      // The commissioner removed every college seat before the pro draft finished.
      [{ startupCollegeDraft: { ...pending.startupCollegeDraft, collegeRounds: 0 } }, pro, 0],
    ] as const) {
      const t = tx(settings, existing)
      expect(await openStartupCollegeDraftInTransaction(t, 'L', session as never)).toBeNull()
      expect(t.draftSession.create).not.toHaveBeenCalled()
    }
  })

  it('an auction pro draft is followed by a snake college draft', async () => {
    const t = tx(pending)
    await openStartupCollegeDraftInTransaction(t, 'L', { ...pro, draftType: 'auction' })
    expect(t.draftSession.create).toHaveBeenCalledWith({ data: expect.objectContaining({ draftType: 'snake' }) })
  })
})

describe('the commissioner switch', () => {
  it('takes its lengths from the saved roster, both ways', () => {
    for (const [plan, seats, last] of [[c2c, C2C_SEATS, range(22, 40)], [devy, DEVY_SEATS, range(23, 28)]] as const) {
      const two = plan(false)
      const one = switchStartupDraftMode(two.state, two.first, 'merged', seats)!
      expect(one).toMatchObject({ state: { mode: 'merged' }, first: { rounds: seats.pro + seats.college, draftModeLabel: null } })
      expect(one.first.devyConfig?.devyRounds ?? one.first.c2cConfig?.collegeRounds).toEqual(last)
      expect(switchStartupDraftMode(one.state, one.first, 'separate', seats)).toEqual(two)
    }
  })

  it("follows the roster even when the draft had drifted from it, as every C2C draft made before 2026-12-24 did", () => {
    const old = { rounds: 13, devyConfig: null, c2cConfig: { enabled: true, collegeRounds: [] } }
    const stored = readStartupCollegeDraft({ startupCollegeDraft: { mode: 'separate', format: 'c2c', collegeRounds: 6, mergedCollegeRounds: 2, status: 'pending' } })!
    expect(switchStartupDraftMode(stored, old, 'merged', C2C_SEATS)).toEqual(c2c(true))
  })

  it("keeps the commissioner's own length when there are no seats to read it from", () => {
    const two = devy(false)
    const one = switchStartupDraftMode(two.state, { ...two.first, rounds: 18 }, 'merged', null)!
    expect(one.first).toMatchObject({ rounds: 24, devyConfig: { devyRounds: range(19, 24) } })
    expect(switchStartupDraftMode(one.state, one.first, 'separate', null)).toMatchObject({ first: { rounds: 18 }, state: { collegeRounds: 6 } })
    // A merged football Devy draft made before 2026-12-24 listed no college rounds: all 21 were its pro roster's.
    expect(switchStartupDraftMode(one.state, { rounds: 21, devyConfig: NFL_DEVY, c2cConfig: null }, 'separate', null)).toMatchObject({ first: { rounds: 21, devyConfig: { devyRounds: [] } }, state: { collegeRounds: 6 } })
  })

  it('the Draft tab shows both choices at the length the switch gives them, whichever is on', () => {
    for (const [plan, both] of [
      [c2c, { separate: { rounds: 21, college: 19 }, merged: { rounds: 40, college: 19 } }],
      [devy, { separate: { rounds: 22, college: 6 }, merged: { rounds: 28, college: 6 } }],
    ] as const) {
      for (const merged of [false, true]) {
        const { state, first } = plan(merged)
        expect(startupDraftChoice(state, first, plan === c2c ? C2C_SEATS : DEVY_SEATS)).toEqual({ mode: merged ? 'merged' : 'separate', ...both })
      }
    }
    // Past 50 rounds the merged draft gives up college rounds, and the screen says so.
    const big = { pro: 30, college: 25 }
    const two = c2c(false, big)
    expect(startupDraftChoice(two.state, two.first, big)).toMatchObject({ separate: { rounds: 30, college: 25 }, merged: { rounds: 50, college: 20 } })
  })

  it('the choice in force is shown as the draft stands, even one its roster no longer matches', () => {
    const old = { rounds: 13, devyConfig: null, c2cConfig: { enabled: true, collegeRounds: [] } }
    const stored = readStartupCollegeDraft({ startupCollegeDraft: { mode: 'separate', format: 'c2c', collegeRounds: 6, status: 'pending' } })!
    expect(startupDraftChoice(stored, old, C2C_SEATS)).toEqual({ mode: 'separate', separate: { rounds: 13, college: 6 }, merged: { rounds: 40, college: 19 } })
    // A length the commissioner set by hand carries over.
    const two = devy(false)
    expect(startupDraftChoice(two.state, { ...two.first, rounds: 18 }, null)).toEqual({ mode: 'separate', separate: { rounds: 18, college: 6 }, merged: { rounds: 24, college: 6 } })
  })

  it('no change when the mode is already the one asked for', () => {
    const { state, first } = devy(false)
    expect(switchStartupDraftMode(state, first, 'separate', DEVY_SEATS)).toBeNull()
  })
})

describe('readStartupCollegeDraft', () => {
  it('reads a stored plan and refuses anything else', () => {
    expect(readStartupCollegeDraft({ startupCollegeDraft: { mode: 'separate', format: 'devy', collegeRounds: 6, status: 'pending' } }))
      .toEqual({ mode: 'separate', format: 'devy', collegeRounds: 6, status: 'pending' })
    // A basketball C2C league drafts 24 college players, and 0 is a roster with no college seats, not a missing count.
    const read = (collegeRounds: unknown) => readStartupCollegeDraft({ startupCollegeDraft: { mode: 'separate', format: 'c2c', collegeRounds } })?.collegeRounds
    expect([24, 40, 0, undefined].map(read)).toEqual([24, 40, 0, 4])
    for (const bad of [null, {}, { startupCollegeDraft: 'x' }, { startupCollegeDraft: { mode: 'both', format: 'devy' } }]) expect(readStartupCollegeDraft(bad)).toBeNull()
  })
})
