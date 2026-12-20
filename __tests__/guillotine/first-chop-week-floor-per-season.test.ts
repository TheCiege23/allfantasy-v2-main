/**
 * The draft floor on the first chop week belongs to ONE season (2026-12-15).
 *
 * A league that drafts late has its first chop week raised to the week after the draft, and that is SAVED on the
 * league's config row. Nothing lowered it again, so a league set to chop from week 1 that drafted in week 6 started
 * every later season in week 7. lib/guillotine/firstChopWeekFloor.ts remembers the configured week when the floor
 * raises it, and a later season gets it back.
 *
 * One in-memory league: a config row, League.settings and its season rows. The real config reader and writer
 * (lib/guillotine/GuillotineLeagueConfig.ts) run against it, so "what the pages read" is tested, not a helper.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const { state, db } = vi.hoisted(() => {
  const state = {
    startWeek: 1 as number | null,
    settings: {} as Record<string, unknown> | null,
    seasons: [] as Array<{ id: string; season: number; createdAt: Date }>,
    seasonReadFails: false,
    locks: 0,
    settingsWrites: 0,
    seasonReads: 0,
  }
  const row = () => ({
    leagueId: 'L1', eliminationStartWeek: state.startWeek, eliminationEndWeek: 17, teamsPerChop: 1,
    correctionWindow: 'after_stat_corrections', customCutoffDayOfWeek: null, customCutoffTimeUtc: null, statCorrectionHours: 24,
    tiebreakerOrder: ['bench_points'], dangerMarginPoints: 10, rosterReleaseTiming: 'next_waiver_run', commissionerOverride: true,
  })
  const db = {
    $queryRaw: async () => {
      state.locks += 1
      return []
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>): Promise<unknown> => fn(db),
    league: {
      findUnique: async () => ({
        id: 'L1', sport: 'NFL', platform: 'allfantasy', leagueType: 'guillotine', guillotineMode: true, leagueVariant: 'guillotine',
        settings: state.settings,
      }),
      update: async (a: { data: { settings: Record<string, unknown> } }) => {
        state.settings = a.data.settings
        state.settingsWrites += 1
      },
    },
    guillotineLeagueConfig: {
      findUnique: async () => (state.startWeek == null ? null : row()),
      updateMany: async (a: { where: { eliminationStartWeek: number | { lt: number } }; data: { eliminationStartWeek: number } }) => {
        if (state.startWeek == null) return { count: 0 }
        const want = a.where.eliminationStartWeek
        const hit = typeof want === 'number' ? state.startWeek === want : state.startWeek < want.lt
        if (!hit) return { count: 0 }
        state.startWeek = a.data.eliminationStartWeek
        return { count: 1 }
      },
      upsert: async (a: { create: { eliminationStartWeek: number }; update: { eliminationStartWeek?: number } }) => {
        if (state.startWeek == null) state.startWeek = a.create.eliminationStartWeek
        else if (a.update.eliminationStartWeek !== undefined) state.startWeek = a.update.eliminationStartWeek
      },
    },
    redraftSeason: {
      findFirst: async () => {
        state.seasonReads += 1
        if (state.seasonReadFails) throw new Error('season read failed')
        return [...state.seasons].sort((a, b) => b.season - a.season || b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null
      },
    },
  }
  return { state, db }
})
vi.mock('@/lib/prisma', () => ({ prisma: db }))
const notify = vi.hoisted(() => ({ dispatch: vi.fn(async (_: Record<string, unknown>) => ({})) }))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({ dispatchNotification: notify.dispatch }))
vi.mock('@/lib/guillotine/commissionerTiebreakStore', () => ({ commissionerUserIds: vi.fn(async () => ['owner-1']) }))

import {
  FIRST_CHOP_FLOOR_KEY,
  firstChopWeekInEffect,
  floorIsFromEarlierSeason,
  nextFirstChopFloor,
  raiseFirstChopWeekToDraftFloor,
  readFirstChopFloor,
  restoreConfiguredFirstChopWeek,
} from '@/lib/guillotine/firstChopWeekFloor'
import { getGuillotineConfig, upsertGuillotineConfig } from '@/lib/guillotine/GuillotineLeagueConfig'

const S1 = { id: 's1', season: 2026, createdAt: new Date('2026-08-01T00:00:00.000Z') }
const S2 = { id: 's2', season: 2027, createdAt: new Date('2027-02-01T00:00:00.000Z') }
const startWeek = async () => (await getGuillotineConfig('L1'))?.eliminationStartWeek
/** The weekly driver's step before a season's first chop: put back, then apply this season's draft floor. */
async function beforeFirstChop(season: typeof S1, weekAfterDraft: number | null) {
  let week = (await startWeek())!
  const restored = await restoreConfiguredFirstChopWeek({ leagueId: 'L1', redraftSeasonId: season.id, season: season.season, settings: state.settings })
  if (restored != null) week = restored
  if (weekAfterDraft != null && weekAfterDraft > week) {
    await raiseFirstChopWeekToDraftFloor({ leagueId: 'L1', redraftSeasonId: season.id, season: season.season, from: week, to: weekAfterDraft })
    week = weekAfterDraft
  }
  return week
}

beforeEach(() => {
  state.startWeek = 1
  state.settings = { keep: 'me' }
  state.seasons = [S1]
  state.seasonReadFails = false
  state.locks = 0
  state.settingsWrites = 0
  state.seasonReads = 0
})

describe('season one: a league set to chop from week 1 that drafted in week 6', () => {
  it('is saved as week 7, and remembers week 1', async () => {
    expect(await beforeFirstChop(S1, 7)).toBe(7)
    expect(state.startWeek).toBe(7)
    expect(readFirstChopFloor(state.settings)).toEqual({ week: 1, raisedTo: 7, redraftSeasonId: 's1', season: 2026 })
    // Under the league row lock, with the rest of the settings untouched.
    expect(state.locks).toBe(1)
    expect(state.settings).toMatchObject({ keep: 'me' })
  })

  it('🛑 week 7 holds for the rest of that season, on every read and every later run (this season is unchanged)', async () => {
    await beforeFirstChop(S1, 7)
    const settled = JSON.stringify(state.settings)
    for (let tick = 0; tick < 3; tick++) expect(await beforeFirstChop(S1, 7)).toBe(7)
    expect(await startWeek()).toBe(7)
    expect(state.startWeek).toBe(7)
    expect(JSON.stringify(state.settings)).toBe(settled)
    expect(state.settingsWrites).toBe(1)
  })

  it('a draft before the first chop week raises nothing and remembers nothing', async () => {
    expect(await beforeFirstChop(S1, 1)).toBe(1)
    expect(await beforeFirstChop(S1, null)).toBe(1)
    expect(state.settings).toEqual({ keep: 'me' })
    expect(state.locks).toBe(0)
  })

  it('a second, later draft floor in the same season still remembers the week the commissioner configured', async () => {
    await beforeFirstChop(S1, 7)
    expect(await beforeFirstChop(S1, 9)).toBe(9)
    expect(readFirstChopFloor(state.settings)).toEqual({ week: 1, raisedTo: 9, redraftSeasonId: 's1', season: 2026 })
  })

  it('a league with no config row saves no floor and remembers none', async () => {
    state.startWeek = null
    await raiseFirstChopWeekToDraftFloor({ leagueId: 'L1', redraftSeasonId: 's1', season: 2026, from: 1, to: 7 })
    expect(state.startWeek).toBeNull()
    expect(state.settings).toEqual({ keep: 'me' })
  })
})

describe('a large league’s opening double chops move with the floor (2026-12-16)', () => {
  // 20 teams in weeks 1-17: creation plans double chops for weeks 1 to 3.
  const CALENDAR = { teamCount: 20, endWeek: 17, baseChops: 1, threshold: 1, finalPeriods: 0, periodWeeks: 1 }
  const PLANNED = { steps: [{ fromWeek: 1, chops: 2 }, { fromWeek: 4, chops: 1 }], overrides: {}, immunity: 'off' as const, faab: { mode: 'unchanged' as const, amount: 0 } }
  const LONGER = { ...PLANNED, steps: [{ fromWeek: 1, chops: 2 }, { fromWeek: 8, chops: 1 }] }
  const raise = (to: number, calendar: typeof CALENDAR | null = CALENDAR) =>
    raiseFirstChopWeekToDraftFloor({ leagueId: 'L1', redraftSeasonId: 's1', season: 2026, from: state.startWeek!, to, calendar })
  const stepsNow = () => (state.settings!.guillotine_advanced as typeof PLANNED).steps

  it('🛑 a league that drafted in week 3 chops two a week from week 4, not from the weeks behind it', async () => {
    state.settings = { keep: 'me', guillotine_advanced: PLANNED }
    await raise(4)
    expect(state.startWeek).toBe(4)
    expect(stepsNow()).toEqual([{ fromWeek: 4, chops: 2 }, { fromWeek: 7, chops: 1 }])
    expect(state.settings).toMatchObject({ keep: 'me' })
    // A later floor the same season moves them again, and still remembers where they began.
    await raise(6)
    expect(stepsNow()[0]).toEqual({ fromWeek: 6, chops: 2 })
    expect(readFirstChopFloor(state.settings)?.opening?.from).toEqual(PLANNED.steps)
  })

  it('the next season gets the week AND its opening chops back', async () => {
    state.settings = { keep: 'me', guillotine_advanced: PLANNED }
    await raise(4)
    state.seasons = [S1, S2]
    expect(await restoreConfiguredFirstChopWeek({ leagueId: 'L1', redraftSeasonId: 's2', season: 2027, settings: state.settings })).toBe(1)
    expect(state.startWeek).toBe(1)
    expect(state.settings).toEqual({ keep: 'me', guillotine_advanced: PLANNED })
  })

  it('a schedule the commissioner changed since is theirs, and is not put back', async () => {
    state.settings = { keep: 'me', guillotine_advanced: PLANNED }
    await raise(4)
    const own = { ...PLANNED, steps: [{ fromWeek: 5, chops: 3 }] }
    state.settings = { ...state.settings, guillotine_advanced: own }
    state.seasons = [S1, S2]
    await restoreConfiguredFirstChopWeek({ leagueId: 'L1', redraftSeasonId: 's2', season: 2027, settings: state.settings })
    expect(stepsNow()).toEqual(own.steps)
  })

  it('[control] a schedule that still finishes, and a league whose calendar is unknown, keep their weeks', async () => {
    // Enough doubles left after week 3 to finish anyway.
    state.settings = { guillotine_advanced: { ...LONGER, steps: [{ fromWeek: 1, chops: 2 }] } }
    await raise(4)
    expect(stepsNow()).toEqual([{ fromWeek: 1, chops: 2 }])
    state.startWeek = 1
    state.settings = { guillotine_advanced: PLANNED }
    await raise(4, null)
    expect(stepsNow()).toEqual(PLANNED.steps)
  })
})

describe('season two', () => {
  beforeEach(async () => {
    await beforeFirstChop(S1, 7)
    state.seasons = [S1, S2]
    state.locks = 0
    state.settingsWrites = 0
    state.seasonReads = 0
  })

  it('🛑 from the day the league is renewed, every reader gets the configured week 1 again', async () => {
    // Nothing has been written yet: the row still says 7. Before, 7 is what the whole next season ran on.
    expect(state.startWeek).toBe(7)
    expect(await startWeek()).toBe(1)
    expect(state.settingsWrites).toBe(0)
  })

  it('🛑 the first run of the new season writes week 1 back and drops the note', async () => {
    expect(await beforeFirstChop(S2, 1)).toBe(1)
    expect(state.startWeek).toBe(1)
    expect(state.settings).toEqual({ keep: 'me' })
    expect(await startWeek()).toBe(1)
    // And it stays there: nothing is left to restore or to read.
    state.seasonReads = 0
    expect(await beforeFirstChop(S2, 1)).toBe(1)
    expect(await startWeek()).toBe(1)
    expect(state.seasonReads).toBe(0)
  })

  it('this season’s own late draft is applied on top of week 1, and remembered for the season after', async () => {
    expect(await beforeFirstChop(S2, 4)).toBe(4)
    expect(state.startWeek).toBe(4)
    expect(readFirstChopFloor(state.settings)).toEqual({ week: 1, raisedTo: 4, redraftSeasonId: 's2', season: 2027 })
    expect(await startWeek()).toBe(4)
    // Season three gets week 1 back again.
    state.seasons = [S1, S2, { id: 's3', season: 2028, createdAt: new Date('2028-02-01T00:00:00.000Z') }]
    expect(await startWeek()).toBe(1)
  })

  it('a first chop week the commissioner saves stands, even the very week the floor had saved', async () => {
    // They look at the rules before the draft, see week 1, and choose week 7 on purpose.
    await upsertGuillotineConfig('L1', { eliminationStartWeek: 7 })
    expect(state.startWeek).toBe(7)
    expect(state.settings).toEqual({ keep: 'me' })
    expect(await startWeek()).toBe(7)
    expect(await beforeFirstChop(S2, 1)).toBe(7)
    expect(state.startWeek).toBe(7)
  })

  it('and any other week they save stands too', async () => {
    await upsertGuillotineConfig('L1', { eliminationStartWeek: 3 })
    expect(await startWeek()).toBe(3)
    expect(state.settings).toEqual({ keep: 'me' })
    expect(await beforeFirstChop(S2, 1)).toBe(3)
  })

  it('a week changed without going through the config writer is left alone, and the old note is dropped', async () => {
    state.startWeek = 5
    expect(await startWeek()).toBe(5)
    expect(await beforeFirstChop(S2, 1)).toBe(5)
    expect(state.startWeek).toBe(5)
    expect(state.settings).toEqual({ keep: 'me' })
  })

  it('if the league’s seasons cannot be read, the saved week stands, as before', async () => {
    state.seasonReadFails = true
    expect(await startWeek()).toBe(7)
  })
})

describe('saving the config in the season the floor was raised for', () => {
  beforeEach(async () => {
    await beforeFirstChop(S1, 7)
    state.settingsWrites = 0
  })

  it('🛑 a form that sends the same first chop week back does not make the draft floor the configured week', async () => {
    // Forms send every field. Week 7 here is the floor's, not a choice.
    await upsertGuillotineConfig('L1', { eliminationStartWeek: 7, teamsPerChop: 1 })
    expect(readFirstChopFloor(state.settings)).toEqual({ week: 1, raisedTo: 7, redraftSeasonId: 's1', season: 2026 })
    expect(state.settingsWrites).toBe(0)
    state.seasons = [S1, S2]
    expect(await startWeek()).toBe(1)
  })

  it('a different week is a choice: it becomes the configured week', async () => {
    await upsertGuillotineConfig('L1', { eliminationStartWeek: 9 })
    expect(state.settings).toEqual({ keep: 'me' })
    state.seasons = [S1, S2]
    expect(await startWeek()).toBe(9)
  })

  it('a save that does not touch the first chop week leaves the note alone', async () => {
    await upsertGuillotineConfig('L1', { teamsPerChop: 2 })
    expect(readFirstChopFloor(state.settings)).not.toBeNull()
    expect(state.settingsWrites).toBe(0)
  })
})

describe('a league with no recorded floor', () => {
  it('reads and saves exactly as before, with no season read and no settings write', async () => {
    state.startWeek = 4
    expect(await startWeek()).toBe(4)
    await upsertGuillotineConfig('L1', { eliminationStartWeek: 6 })
    expect(await startWeek()).toBe(6)
    expect(await restoreConfiguredFirstChopWeek({ leagueId: 'L1', redraftSeasonId: 's2', season: 2027, settings: state.settings })).toBeNull()
    expect(state.seasonReads).toBe(0)
    expect(state.settingsWrites).toBe(0)
    expect(state.locks).toBe(0)
    expect(state.settings).toEqual({ keep: 'me' })
  })
})

describe('the note itself', () => {
  const note = { week: 1, raisedTo: 7, redraftSeasonId: 's1', season: 2026 }

  it('a malformed note is never acted on', () => {
    for (const bad of [null, 'x', [], {}, { ...note, week: 0 }, { ...note, week: 7 }, { ...note, raisedTo: 1 }, { ...note, redraftSeasonId: '' }, { ...note, week: 1.5 }]) {
      expect(readFirstChopFloor({ [FIRST_CHOP_FLOOR_KEY]: bad }), JSON.stringify(bad)).toBeNull()
    }
    expect(readFirstChopFloor(null)).toBeNull()
    expect(readFirstChopFloor({ [FIRST_CHOP_FLOOR_KEY]: note })).toEqual(note)
  })

  it('counts only for a LATER season: not its own, and not a season row re-made in the same year', () => {
    expect(floorIsFromEarlierSeason(note, { id: 's1', season: 2026 })).toBe(false)
    expect(floorIsFromEarlierSeason(note, { id: 's1-again', season: 2026 })).toBe(false)
    expect(floorIsFromEarlierSeason(note, { id: 's2', season: 2027 })).toBe(true)
    // A year that is not known cannot rule it out: another season row is then a later season.
    expect(floorIsFromEarlierSeason({ ...note, season: null }, { id: 's2', season: 2027 })).toBe(true)
    expect(floorIsFromEarlierSeason(note, { id: 's2', season: null })).toBe(true)
  })

  it('a raise from a week the note does not describe starts over from that week', () => {
    expect(nextFirstChopFloor({ [FIRST_CHOP_FLOOR_KEY]: note }, { redraftSeasonId: 's1', season: 2026, from: 3, to: 9 })).toEqual({ week: 3, raisedTo: 9, redraftSeasonId: 's1', season: 2026 })
    expect(nextFirstChopFloor({}, { redraftSeasonId: 's1', season: 2026, from: 2, to: 5 })).toEqual({ week: 2, raisedTo: 5, redraftSeasonId: 's1', season: 2026 })
  })

  it('the week in effect is the saved one whenever the row no longer holds the floor', async () => {
    state.seasons = [S1, S2]
    expect(await firstChopWeekInEffect('L1', 7, { [FIRST_CHOP_FLOOR_KEY]: note })).toBe(1)
    expect(await firstChopWeekInEffect('L1', 5, { [FIRST_CHOP_FLOOR_KEY]: note })).toBe(5)
    state.seasons = [S1]
    expect(await firstChopWeekInEffect('L1', 7, { [FIRST_CHOP_FLOOR_KEY]: note })).toBe(7)
  })
})

describe('a draft that ended late leaves too few weeks for one chop a week', () => {
  // 12 teams in weeks 1-17 fit with a chop a week. First chop in week 9: weeks 9-17 are nine chops, and eleven are needed.
  const CALENDAR = { teamCount: 12, endWeek: 17, baseChops: 1, threshold: 1, finalPeriods: 0, periodWeeks: 1 }
  const raise = (to: number) =>
    raiseFirstChopWeekToDraftFloor({ leagueId: 'L1', redraftSeasonId: 's1', season: 2026, from: state.startWeek!, to, calendar: CALENDAR })
  const advancedNow = () => state.settings!.guillotine_advanced as { steps: Array<{ fromWeek: number; chops: number }> } | undefined
  beforeEach(() => notify.dispatch.mockClear())

  it('🛑 a schedule nobody touched is re-planned: opening double chops from the new first week, and nobody needs telling', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    state.settings = { keep: 'me' }
    await raise(9)
    expect(state.startWeek).toBe(9)
    expect(advancedNow()?.steps).toEqual([{ fromWeek: 9, chops: 2 }, { fromWeek: 11, chops: 1 }])
    expect(notify.dispatch).not.toHaveBeenCalled()
    // The next season gets its one-a-week schedule back with its first chop week.
    state.seasons = [S1, S2]
    await restoreConfiguredFirstChopWeek({ leagueId: 'L1', redraftSeasonId: 's2', season: 2027, settings: state.settings })
    expect(advancedNow()?.steps).toEqual([])
  })

  it('🛑 a schedule the commissioner wrote is left alone, and they are told once that the season cannot finish', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const own = { steps: [], overrides: { 12: 0 }, immunity: 'off', faab: { mode: 'unchanged', amount: 0 } }
    state.settings = { guillotine_advanced: own }
    await raise(9)
    expect(state.settings!.guillotine_advanced).toEqual(own)
    expect(notify.dispatch).toHaveBeenCalledTimes(1)
    expect(notify.dispatch.mock.calls[0]![0]).toMatchObject({
      userIds: ['owner-1'],
      type: 'guillotine_season_short_after_draft',
      dedupePrefix: 'guillotine-season-short:L1:w9',
    })
    expect(String(notify.dispatch.mock.calls[0]![0].body)).toContain('4 teams still standing after week 17')
  })

  it('[control] a draft that still leaves enough weeks changes nothing and tells nobody', async () => {
    state.settings = { keep: 'me' }
    await raise(7)
    expect(advancedNow()).toBeUndefined()
    expect(notify.dispatch).not.toHaveBeenCalled()
  })
})
