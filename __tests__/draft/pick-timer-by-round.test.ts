/**
 * The pick clock by round (step 4b part 3, owner 2026-11-29): "a commish sets the timer to go from 30 minutes to
 * 10 minutes at the start of the 5th round." `timerSeconds` stays the base clock; `timerRules` change it from a round on.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_PICK_TIMER_RULES,
  normalizePickTimerRules,
  pickClockSecondsForOverall,
  pickClockSecondsForRound,
  pickTimerRulesForNewDraft,
} from '@/lib/draft-order/pickTimer'

const THIRTY_MIN = 1800
const TEN_MIN = 600

describe('the clock for a round', () => {
  const rules = [{ fromRound: 5, seconds: TEN_MIN }]
  it('30 minutes through round 4, 10 minutes from round 5 on', () => {
    expect([1, 2, 3, 4].map((r) => pickClockSecondsForRound(THIRTY_MIN, rules, r))).toEqual([THIRTY_MIN, THIRTY_MIN, THIRTY_MIN, THIRTY_MIN])
    expect([5, 6, 15].map((r) => pickClockSecondsForRound(THIRTY_MIN, rules, r))).toEqual([TEN_MIN, TEN_MIN, TEN_MIN])
  })
  it('a later rule takes over from an earlier one, whatever order they were stored in', () => {
    const two = [{ fromRound: 9, seconds: 60 }, { fromRound: 5, seconds: TEN_MIN }]
    expect(pickClockSecondsForRound(THIRTY_MIN, two, 4)).toBe(THIRTY_MIN)
    expect(pickClockSecondsForRound(THIRTY_MIN, two, 8)).toBe(TEN_MIN)
    expect(pickClockSecondsForRound(THIRTY_MIN, two, 9)).toBe(60)
  })
  it('a clock can get longer too', () => {
    expect(pickClockSecondsForRound(60, [{ fromRound: 3, seconds: 300 }], 3)).toBe(300)
  })
  it('no rules = the base clock every round (every draft before this change)', () => {
    expect(pickClockSecondsForRound(90, [], 12)).toBe(90)
    expect(pickClockSecondsForRound(90, null, 12)).toBe(90)
    expect(pickClockSecondsForRound(90, 'garbage', 12)).toBe(90)
  })
  it('an untimed draft stays untimed: a rule changes a clock, it does not start one', () => {
    expect(pickClockSecondsForRound(null, rules, 6)).toBeNull()
    expect(pickClockSecondsForRound(0, rules, 6)).toBe(0)
  })
  it('by overall pick: in a 12-team draft, 4.12 is round 4 and 5.01 (pick 49) is round 5', () => {
    expect(pickClockSecondsForOverall(THIRTY_MIN, rules, 48, 12)).toBe(THIRTY_MIN)
    expect(pickClockSecondsForOverall(THIRTY_MIN, rules, 49, 12)).toBe(TEN_MIN)
  })
})

describe('the stored rules', () => {
  it('keeps whole rounds from 2 and positive clocks, one per round (last wins), sorted', () => {
    expect(
      normalizePickTimerRules([
        { fromRound: 7, seconds: 60 },
        { fromRound: 1, seconds: 30 }, // round 1 is the base clock
        { fromRound: 3.5, seconds: 30 },
        { fromRound: 4, seconds: 0 },
        { fromRound: 5, seconds: 120 },
        { fromRound: 5, seconds: 300 },
        null,
      ]),
    ).toEqual([{ fromRound: 5, seconds: 300 }, { fromRound: 7, seconds: 60 }])
  })
  it('drops a round past the end of the draft when the round count is known', () => {
    expect(normalizePickTimerRules([{ fromRound: 16, seconds: 60 }], 15)).toEqual([])
  })
  it(`at most ${MAX_PICK_TIMER_RULES} rules`, () => {
    const many = Array.from({ length: 9 }, (_, i) => ({ fromRound: i + 2, seconds: 60 }))
    expect(normalizePickTimerRules(many)).toHaveLength(MAX_PICK_TIMER_RULES)
  })
})

describe('the rules a league\'s next draft starts with', () => {
  const saved = [{ fromRound: 5, seconds: TEN_MIN }]
  const lastDraft = [{ fromRound: 3, seconds: 300 }]
  it('the list saved on the league wins over the last draft\'s: an edit after that draft finished reaches only the league', () => {
    expect(pickTimerRulesForNewDraft({ draft_timer_rules: saved }, lastDraft, 15)).toEqual(saved)
  })
  it('a league that cleared its list starts the next draft with none, whatever the last draft ran under', () => {
    expect(pickTimerRulesForNewDraft({ draft_timer_rules: [] }, lastDraft, 15)).toEqual([])
  })
  it('the older nested key is read when the top-level one is absent', () => {
    expect(pickTimerRulesForNewDraft({ draftSettings: { timerRules: saved } }, lastDraft, 15)).toEqual(saved)
    expect(pickTimerRulesForNewDraft({ draft_timer_rules: null, draftSettings: { timerRules: saved } }, null, 15)).toEqual(saved)
  })
  it('with nothing saved on the league, the last draft\'s rules carry over', () => {
    expect(pickTimerRulesForNewDraft({}, lastDraft, 15)).toEqual(lastDraft)
    expect(pickTimerRulesForNewDraft(null, lastDraft, 15)).toEqual(lastDraft)
    expect(pickTimerRulesForNewDraft('garbage', lastDraft)).toEqual(lastDraft)
  })
  it('a rule for a round the new draft does not have is dropped', () => {
    expect(pickTimerRulesForNewDraft({ draft_timer_rules: [{ fromRound: 5, seconds: TEN_MIN }, { fromRound: 12, seconds: 60 }] }, null, 10)).toEqual(saved)
  })
  it('no rules anywhere = none: the base clock every round', () => {
    expect(pickTimerRulesForNewDraft({}, null, 15)).toEqual([])
    expect(pickTimerRulesForNewDraft(undefined, undefined)).toEqual([])
  })
})

// --- the engine: a live clock restart uses the round of the pick now due --------------------------------------------
const hm = vi.hoisted(() => ({
  sessionFindFirst: vi.fn(),
  pickFindMany: vi.fn(),
  lsUpdateMany: vi.fn(),
  updateSessionWithArchive: vi.fn(),
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    draftSession: { findFirst: hm.sessionFindFirst },
    draftPick: { findMany: hm.pickFindMany },
    leagueSettings: { updateMany: hm.lsUpdateMany },
  },
}))
vi.mock('@/lib/draft-archive/events', () => ({ updateSessionWithArchive: hm.updateSessionWithArchive, recordArchiveEvent: vi.fn() }))
vi.mock('@/lib/tournament/seasonDraftRuntime', () => ({ loadSeasonDraftContext: vi.fn(async () => null) }))
vi.mock('@/lib/draft-defaults/DraftUISettingsResolver', () => ({ getDraftUISettingsForLeague: vi.fn(async () => ({ timerMode: 'per_pick' })) }))
vi.mock('@/lib/draft-defaults/DraftVariantSettingsHub', () => ({ updateDraftConfigForLeague: vi.fn() }))

import { setTimerSeconds } from '@/lib/live-draft-engine/DraftSessionService'

const filled = (overall: number) => ({ overall, playerName: `P${overall}`, position: 'RB', pickMetadata: null })

describe('restarting the clock mid-draft', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    // 2 teams x 4 rounds; picks 1-4 made, so pick 5 (round 3) is due. Round 3 on gets 30 seconds.
    hm.sessionFindFirst.mockResolvedValue({
      id: 'ds', leagueId: 'L', status: 'in_progress', draftType: 'snake', auctionState: null,
      teamCount: 2, rounds: 4, timerRules: [{ fromRound: 3, seconds: 30 }],
    })
    hm.pickFindMany.mockResolvedValue([1, 2, 3, 4].map(filled))
  })

  it('a new base clock is stored, but the pick due now — in round 3 — gets round 3\'s clock', async () => {
    const before = Date.now()
    expect(await setTimerSeconds('L', 120, { resetCurrentTimer: true })).toBe(true)
    const data = hm.updateSessionWithArchive.mock.calls[0][1]
    expect(data.timerSeconds).toBe(120)
    const ms = new Date(data.timerEndAt).getTime() - before
    expect(ms).toBeGreaterThanOrEqual(29_000)
    expect(ms).toBeLessThan(31_000)
  })

  it('in round 2 the same restart gets the new base clock', async () => {
    hm.pickFindMany.mockResolvedValue([1, 2].map(filled))
    const before = Date.now()
    await setTimerSeconds('L', 120, { resetCurrentTimer: true })
    const ms = new Date(hm.updateSessionWithArchive.mock.calls[0][1].timerEndAt).getTime() - before
    expect(ms).toBeGreaterThanOrEqual(119_000)
    expect(ms).toBeLessThan(121_000)
  })

  it('a draft with no rules reads no picks at all', async () => {
    hm.sessionFindFirst.mockResolvedValue({ id: 'ds', leagueId: 'L', status: 'in_progress', draftType: 'snake', auctionState: null, teamCount: 2, rounds: 4, timerRules: [] })
    await setTimerSeconds('L', 120, { resetCurrentTimer: true })
    expect(hm.pickFindMany).not.toHaveBeenCalled()
  })

  it('an auction ignores the rules: its clock is a bid timer', async () => {
    hm.sessionFindFirst.mockResolvedValue({ id: 'ds', leagueId: 'L', status: 'in_progress', draftType: 'auction', auctionState: {}, teamCount: 2, rounds: 4, timerRules: [{ fromRound: 3, seconds: 30 }] })
    const before = Date.now()
    await setTimerSeconds('L', 120, { resetCurrentTimer: true })
    const ms = new Date(hm.updateSessionWithArchive.mock.calls[0][1].timerEndAt).getTime() - before
    expect(ms).toBeGreaterThanOrEqual(119_000)
    expect(hm.pickFindMany).not.toHaveBeenCalled()
  })
})

// --- every other place that arms the clock asks the same helper ---------------------------------------------------
const read = (rel: string) => readFileSync(resolve(process.cwd(), rel), 'utf8')

describe('every clock site asks the one helper', () => {
  it('a pick arms the NEXT pick\'s round clock, and archives its own', () => {
    const src = read('lib/live-draft-engine/PickSubmissionService.ts')
    expect(src).toMatch(/const timerSeconds = pickClockSecondsForOverall\(baseTimerSeconds, session\.timerRules, nextOverallForClock, teamCount\)/)
    expect(src).toMatch(/clockAllowanceSeconds:thisPickClockSeconds/)
  })
  it('start, resume, reset and undo use the round of the pick due', () => {
    const src = read('lib/live-draft-engine/DraftSessionService.ts')
    expect(src).toMatch(/pickClockSecondsForRound\(timerSeconds, \(session as \{ timerRules\?: unknown \}\)\.timerRules, 1\)/)
    expect(src).toMatch(/hasUsableRemaining \? Number\(session\.pausedRemainingSeconds\) : \(\(await clockForCurrentPick\(session, effectiveStored\)\)/)
    expect(src).toMatch(/const currentClock = await clockForCurrentPick\(session, timerSeconds\)/)
    expect(src).toMatch(/pickClockSecondsForOverall\(session\.timerSeconds, session\.timerRules, last\.overall, session\.teamCount\)/)
  })
  it('the room and Chimmy read this pick\'s clock from the snapshot', () => {
    const src = read('lib/live-draft-engine/DraftSessionService.ts')
    expect(src).toMatch(/pickClockSecondsForOverall\(session\.timerSeconds, session\.timerRules, currentPick\.overall, teamCount\)/)
    expect(src).toMatch(/baseTimerSeconds: session\.timerSeconds/)
  })
})
