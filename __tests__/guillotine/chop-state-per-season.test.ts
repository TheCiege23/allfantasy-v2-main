// @vitest-environment node
/**
 * Chop state belongs to a SEASON, not to the league (2026-12-15).
 *
 *   - "Has the first chop happened" counted every chop the league ever had. The event log and the elimination rows
 *     are never cleared, so from season two on the answer was yes before a single team had gone, and the first chop
 *     week, the period length, Chop or Wipeout and how the season ends were locked for good.
 *   - The re-entry draft's run record was keyed by week alone, so last season's record read as this season's: the
 *     comeback never ran again and Redemption could not be changed.
 *
 * The fake database below FILTERS its rows by the `where` it is given, so these tests check which records count,
 * not which query was sent.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({ getGuillotineConfig: vi.fn(), upsertGuillotineConfig: vi.fn() }))

import { hasFirstChopHappened, updateGuillotineFirstChopWeek, type FirstChopDeps } from '@/lib/guillotine/guillotineFirstChopWeek'
import { reentrySeasonRef, resolveGuillySeasonScope } from '@/lib/guillotine/guillySeasonScope'
import { reentryRunForSeason, redemptionLocked, type ReentryRun } from '@/lib/guillotine/reentryDraft'

type Row = Record<string, unknown>

/** Prisma's `where`, for the handful of operators these reads use. */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([key, want]) => {
    if (key === 'OR') return (want as Row[]).some((w) => matches(row, w))
    const have = row[key]
    if (want === null) return have == null
    if (want instanceof Date) return have instanceof Date && have.getTime() === want.getTime()
    if (typeof want !== 'object') return have === want
    const op = want as Row
    if ('in' in op) return (op.in as unknown[]).includes(have)
    if ('not' in op) return op.not === null ? have != null : have !== op.not
    if ('gte' in op) return have instanceof Date && have.getTime() >= (op.gte as Date).getTime()
    if ('lt' in op) return have instanceof Date && have.getTime() < (op.lt as Date).getTime()
    throw new Error(`the fake database does not know ${JSON.stringify(want)}`)
  })
}

const at = (iso: string) => new Date(`${iso}T12:00:00.000Z`)

function league(data: {
  guillySeasons?: Row[]
  redraftSeasons?: Row[]
  events?: Row[]
  states?: Row[]
  eliminations?: Row[]
  /** Leave the season tables out, as an older caller's narrow double does. */
  noSeasonTables?: boolean
}) {
  const all = <T extends Row>(rows: T[] | undefined) => (rows ?? []).map((r) => ({ leagueId: 'lg1', ...r }))
  const newestFirst = (rows: Row[]) => [...rows].sort((a, b) => (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime())
  const count = (rows: Row[]) => vi.fn(async ({ where }: { where: Row }) => rows.filter((r) => matches(r, where)).length)
  const db = {
    guillotineEventLog: { count: count(all(data.events)) },
    guillotineRosterState: { count: count(all(data.states)) },
    guillotineElimination: { count: count(all(data.eliminations)) },
    guillotineLeagueConfig: { findUnique: vi.fn(async () => ({ id: 'cfg' })) },
    ...(data.noSeasonTables
      ? {}
      : {
          guillotineSeason: { findFirst: async ({ where }: { where: Row }) => newestFirst(all(data.guillySeasons).filter((r) => matches(r, where)))[0] ?? null },
          redraftSeason: {
            findFirst: async ({ where }: { where: Row }) =>
              [...all(data.redraftSeasons).filter((r) => matches(r, where))].sort(
                (a, b) => (b.season as number) - (a.season as number) || (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime(),
              )[0] ?? null,
          },
        }),
  }
  return db as unknown as FirstChopDeps['db']
}

// Season one: 2026. Three teams were chopped, the last one in May.
const S1 = { id: 'S1', season: 2026, createdAt: at('2026-02-01') }
const G1 = { id: 'G1', season: 2026, redraftSeasonId: 'S1', createdAt: at('2026-03-20'), currentScoringPeriod: 14 }
const SEASON_ONE_EVENTS = [
  { eventType: 'chop', createdAt: at('2026-04-07') },
  { eventType: 'chop', createdAt: at('2026-04-14') },
  { eventType: 'wipeout', createdAt: at('2026-05-05') },
  { eventType: 'danger_warning', createdAt: at('2026-05-06') },
]
const SEASON_ONE_ELIMINATIONS = [
  { seasonId: 'G1', scoringPeriod: 1, eliminatedAt: at('2026-04-07') },
  { seasonId: 'G1', scoringPeriod: 2, eliminatedAt: at('2026-04-14') },
]
// Season two: 2027. Renewed in February, drafted (so its Guilly season exists) on 20 March.
const S2 = { id: 'S2', season: 2027, createdAt: at('2027-02-01') }
const G2 = { id: 'G2', season: 2027, redraftSeasonId: 'S2', createdAt: at('2027-03-20'), currentScoringPeriod: 0 }
// What `ensureGuillotineSeason` leaves of last season's chopped rows: cleared, every team alive again.
const CLEARED_STATES = [{ rosterId: 'a', choppedAt: null, choppedInPeriod: null }, { rosterId: 'b', choppedAt: null, choppedInPeriod: null }]
// What they still look like before the new season's draft: nothing has cleared them yet.
const LAST_SEASON_STATES = [{ rosterId: 'a', choppedAt: at('2026-04-07'), choppedInPeriod: 1 }, { rosterId: 'b', choppedAt: at('2026-04-14'), choppedInPeriod: 2 }]

describe('has the first chop happened — for the current season', () => {
  it('🛑 season two, drafted, nobody chopped yet: no, whatever season one recorded', async () => {
    const db = league({ guillySeasons: [G1, G2], redraftSeasons: [S1, S2], events: SEASON_ONE_EVENTS, eliminations: SEASON_ONE_ELIMINATIONS, states: CLEARED_STATES })
    expect(await hasFirstChopHappened('lg1', db)).toBe(false)
  })

  it('🛑 renewed for season two and not drafted yet: no, so the commissioner can set the new season up', async () => {
    const db = league({ guillySeasons: [G1], redraftSeasons: [S1, S2], events: SEASON_ONE_EVENTS, eliminations: SEASON_ONE_ELIMINATIONS, states: LAST_SEASON_STATES })
    expect(await hasFirstChopHappened('lg1', db)).toBe(false)
  })

  it.each([
    ['a chop event', { events: [...SEASON_ONE_EVENTS, { eventType: 'chop', createdAt: at('2027-04-06') }] }],
    ['a Wipeout period, which removes no team and leaves only its event', { events: [...SEASON_ONE_EVENTS, { eventType: 'wipeout', createdAt: at('2027-04-06') }] }],
    ['an elimination row of this season', { eliminations: [...SEASON_ONE_ELIMINATIONS, { seasonId: 'G2', scoringPeriod: 1, eliminatedAt: at('2027-04-06') }] }],
    ['a team chopped this season', { states: [...CLEARED_STATES, { rosterId: 'c', choppedAt: at('2027-04-06'), choppedInPeriod: 1 }] }],
    ['a chopped team with no date on it, which cannot be placed in a season', { states: [...CLEARED_STATES, { rosterId: 'c', choppedAt: null, choppedInPeriod: 1 }] }],
  ])('season two, once it has %s: yes', async (_what, over) => {
    const db = league({ guillySeasons: [G1, G2], redraftSeasons: [S1, S2], events: SEASON_ONE_EVENTS, eliminations: SEASON_ONE_ELIMINATIONS, states: CLEARED_STATES, ...over })
    expect(await hasFirstChopHappened('lg1', db)).toBe(true)
  })

  it('an event of this season that is not a chop does not count', async () => {
    const db = league({ guillySeasons: [G1, G2], redraftSeasons: [S1, S2], events: [...SEASON_ONE_EVENTS, { eventType: 'danger_warning', createdAt: at('2027-04-06') }], states: CLEARED_STATES })
    expect(await hasFirstChopHappened('lg1', db)).toBe(false)
  })

  describe('a league in its first season answers exactly as before', () => {
    it('no record: no', async () => {
      expect(await hasFirstChopHappened('lg1', league({ guillySeasons: [G1], redraftSeasons: [S1] }))).toBe(false)
    })
    it.each([
      ['a chop event', { events: [{ eventType: 'chop', createdAt: at('2026-04-07') }] }],
      ['a Wipeout event', { events: [{ eventType: 'wipeout', createdAt: at('2026-04-07') }] }],
      ['an elimination row', { eliminations: [{ seasonId: 'G1', scoringPeriod: 1, eliminatedAt: at('2026-04-07') }] }],
      ['a chopped team', { states: [{ rosterId: 'a', choppedAt: at('2026-04-07'), choppedInPeriod: 1 }] }],
      ['a chopped team with no date', { states: [{ rosterId: 'a', choppedAt: null, choppedInPeriod: 1 }] }],
    ])('%s: yes', async (_what, over) => {
      expect(await hasFirstChopHappened('lg1', league({ guillySeasons: [G1], redraftSeasons: [S1], ...over }))).toBe(true)
    })
    it('🛑 chops recorded BEFORE its only Guilly season row existed still count (the row was added mid-season)', async () => {
      // Bounding a first season by its row's date would read "no chop yet" in the middle of a season.
      const late = { ...G1, createdAt: at('2026-06-01') }
      const db = league({ guillySeasons: [late], redraftSeasons: [S1], events: [{ eventType: 'chop', createdAt: at('2026-04-07') }] })
      expect(await hasFirstChopHappened('lg1', db)).toBe(true)
    })
  })

  it('when the season cannot be told, every record counts, as before', async () => {
    expect(await hasFirstChopHappened('lg1', league({ noSeasonTables: true, events: SEASON_ONE_EVENTS }))).toBe(true)
    expect(await hasFirstChopHappened('lg1', league({ noSeasonTables: true }))).toBe(false)
    // No Guilly season row at all (a league that has not drafted its first season).
    expect(await hasFirstChopHappened('lg1', league({ redraftSeasons: [S1], eliminations: SEASON_ONE_ELIMINATIONS }))).toBe(true)
  })
})

describe('the first chop week can be changed again in a new season', () => {
  const config = {
    leagueId: 'lg1', sport: 'NFL' as const, eliminationStartWeek: 1, eliminationEndWeek: 17, teamsPerChop: 1,
    correctionWindow: 'after_stat_corrections' as const, customCutoffDayOfWeek: null, customCutoffTimeUtc: null, statCorrectionHours: 24,
    tiebreakerOrder: ['bench_points' as const], dangerMarginPoints: 10, rosterReleaseTiming: 'next_waiver_run' as const, commissionerOverride: true,
  }
  const deps = (db: FirstChopDeps['db']) => {
    const upsert = vi.fn(async (_id: string, input: { eliminationStartWeek?: number }) => ({ ...config, eliminationStartWeek: input.eliminationStartWeek ?? 1 }))
    return { db, getConfig: async () => config, upsert } as unknown as FirstChopDeps & { upsert: typeof upsert }
  }

  it('🛑 season two before its first chop: saved (it was refused for good after season one)', async () => {
    const d = deps(league({ guillySeasons: [G1, G2], redraftSeasons: [S1, S2], events: SEASON_ONE_EVENTS, eliminations: SEASON_ONE_ELIMINATIONS, states: CLEARED_STATES }))
    expect(await updateGuillotineFirstChopWeek('lg1', 3, d)).toEqual({ ok: true, eliminationStartWeek: 3, eliminationEndWeek: 17 })
    expect(d.upsert).toHaveBeenCalledWith('lg1', { eliminationStartWeek: 3 })
  })

  it('season two after its first chop: still refused, and nothing is written', async () => {
    const d = deps(league({ guillySeasons: [G1, G2], redraftSeasons: [S1, S2], events: [...SEASON_ONE_EVENTS, { eventType: 'chop', createdAt: at('2027-04-06') }], states: CLEARED_STATES }))
    expect(await updateGuillotineFirstChopWeek('lg1', 3, d)).toMatchObject({ ok: false, status: 409 })
    expect(d.upsert).not.toHaveBeenCalled()
  })
})

describe('which season is the current one', () => {
  const scope = (data: Parameters<typeof league>[0]) => resolveGuillySeasonScope('lg1', league(data) as never)

  it('a first season: its Guilly season, with nothing to leave out', async () => {
    expect(await scope({ guillySeasons: [G1], redraftSeasons: [S1] })).toEqual({ seasonId: 'G1', seasonStartedAt: G1.createdAt, currentScoringPeriod: 14, since: null, notStarted: false })
  })
  it('a second season: its own Guilly season, counted from when that season began', async () => {
    expect(await scope({ guillySeasons: [G1, G2], redraftSeasons: [S1, S2] })).toEqual({ seasonId: 'G2', seasonStartedAt: G2.createdAt, currentScoringPeriod: 0, since: G2.createdAt, notStarted: false })
  })
  it('renewed and not drafted: the new season, which has recorded nothing', async () => {
    expect(await scope({ guillySeasons: [G1], redraftSeasons: [S1, S2] })).toEqual({ seasonId: null, seasonStartedAt: null, currentScoringPeriod: 0, since: S2.createdAt, notStarted: true })
  })
  it('no Guilly season, or no way to read one: cannot tell', async () => {
    expect(await scope({ redraftSeasons: [S1] })).toBeNull()
    expect(await scope({ noSeasonTables: true })).toBeNull()
    const broken = { guillotineSeason: { findFirst: async () => { throw new Error('read failed') } } }
    expect(await resolveGuillySeasonScope('lg1', broken)).toBeNull()
  })
})

describe('the re-entry run record belongs to a season', () => {
  const record = (over: Partial<ReentryRun> = {}) => ({ guillotineReentryRun: { week: 6, status: 'opened', draftId: 'D1', rosterIds: ['a'], at: '2026-05-01T00:00:00.000Z', ...over } })
  const thisSeason = { seasonId: 'G2', startedAt: at('2027-03-20') }
  const red = { enabled: true, week: 6, lookbackWeeks: 2, returningTeams: 1, pickSeconds: 120 }

  it('a record that names its season counts for that season only', () => {
    expect(reentryRunForSeason(record({ seasonId: 'G2' }), thisSeason)).toMatchObject({ week: 6, seasonId: 'G2' })
    expect(reentryRunForSeason(record({ seasonId: 'G1' }), thisSeason)).toBeNull()
    // The name decides, not the date.
    expect(reentryRunForSeason(record({ seasonId: 'G1', at: '2027-05-01T00:00:00.000Z' }), thisSeason)).toBeNull()
    expect(reentryRunForSeason(record({ seasonId: 'G2', at: '2026-05-01T00:00:00.000Z' }), thisSeason)).not.toBeNull()
  })

  it('a record written before records named a season is placed by when it was written', () => {
    expect(reentryRunForSeason(record({ at: '2026-05-01T00:00:00.000Z' }), thisSeason)).toBeNull()
    expect(reentryRunForSeason(record({ at: '2027-05-01T00:00:00.000Z' }), thisSeason)).toMatchObject({ week: 6, draftId: 'D1' })
    // Written the very instant the season began: this season's.
    expect(reentryRunForSeason(record({ at: thisSeason.startedAt.toISOString() }), thisSeason)).not.toBeNull()
  })

  it('a date that cannot be read keeps the record, so a damaged record never lets the comeback run twice', () => {
    expect(reentryRunForSeason(record({ at: 'x' }), thisSeason)).not.toBeNull()
    expect(reentryRunForSeason(record({ at: '2026-05-01T00:00:00.000Z' }), { seasonId: 'G2', startedAt: null })).not.toBeNull()
  })

  it('a season that has no Guilly season yet has no record of its own, whatever is stored', () => {
    const notStarted = reentrySeasonRef({ seasonId: null, seasonStartedAt: null, currentScoringPeriod: 0, since: at('2027-02-01'), notStarted: true })
    expect(notStarted).toEqual({ seasonId: null, startedAt: null })
    expect(reentryRunForSeason(record({ seasonId: 'G1' }), notStarted)).toBeNull()
    expect(reentryRunForSeason(record(), notStarted)).toBeNull()
    expect(reentryRunForSeason(record({ at: 'x' }), notStarted)).toBeNull()
  })

  it('when the season is not known the record counts as stored, as before', () => {
    expect(reentrySeasonRef(null)).toBeNull()
    for (const season of [null, undefined]) {
      expect(reentryRunForSeason(record(), season)).toMatchObject({ week: 6 })
      expect(reentryRunForSeason(record({ seasonId: 'G1' }), season)).toMatchObject({ week: 6 })
    }
    expect(reentryRunForSeason({}, thisSeason)).toBeNull()
  })

  it('🛑 last season’s run no longer fixes Redemption; this season’s still does', () => {
    expect(redemptionLocked(record(), red, thisSeason)).toBe(false)
    expect(redemptionLocked(record({ seasonId: 'G1' }), red, thisSeason)).toBe(false)
    expect(redemptionLocked(record({ seasonId: 'G2' }), red, thisSeason)).toBe(true)
    expect(redemptionLocked(record({ at: '2027-05-01T00:00:00.000Z' }), red, thisSeason)).toBe(true)
    // As it was always called: the stored record locks.
    expect(redemptionLocked(record(), red)).toBe(true)
    expect(redemptionLocked(record(), red, null)).toBe(true)
    expect(redemptionLocked({}, red, thisSeason)).toBe(false)
  })
})
