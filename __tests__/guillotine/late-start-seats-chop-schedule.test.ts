import { beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * The Guilly seat count follows the league's own season (2026-12-15).
 *
 * The seat math was "chop weeks left x teams per chop + 1". That is one chop a week, every week. It knew nothing
 * of an opening double chop, of two-week periods, or of Wipeout, so a 20-team NFL league that creation itself
 * had planned to fit was told only 19 could play. These tests pin the count to the calendar walk the engine and
 * both editors share, and pin a plain league to the exact answer it had before.
 *
 * The same seat preparation now also runs when a commissioner starts the draft by hand; the second half covers
 * what that does to the league. Prisma is an in-memory fake; nothing here touches a database.
 */

type Row = Record<string, any>
const db = vi.hoisted(() => ({
  league: null as Row | null,
  settings: null as Row | null,
  rosters: [] as Row[],
  users: new Set<string>(),
  teams: [] as Row[],
  slots: [] as Row[],
  members: [] as Row[],
  session: null as Row | null,
  picks: 0,
  notifications: new Set<string>(),
  config: null as Row | null,
  dispatch: [] as Row[],
  games: [] as Row[],
}))

const fake = vi.hoisted(() => {
  const inIds = (where: Row | undefined, key: string, value: unknown) => {
    const cond = where?.[key]
    if (cond && typeof cond === 'object' && Array.isArray(cond.in)) return cond.in.includes(value)
    return cond === undefined || cond === value
  }
  const p: Row = {
    league: {
      findUnique: async () => (db.league ? { ...db.league } : null),
      update: async ({ data }: Row) => { Object.assign(db.league!, data); return db.league },
    },
    leagueSettings: {
      findUnique: async () => (db.settings ? { ...db.settings } : null),
      update: async ({ data }: Row) => { Object.assign(db.settings!, data); return db.settings },
    },
    roster: {
      findMany: async () => db.rosters.map((r) => ({ ...r })),
      count: async () => db.rosters.length,
      deleteMany: async ({ where }: Row) => {
        const before = db.rosters.length
        db.rosters = db.rosters.filter((r) => !inIds(where, 'id', r.id))
        return { count: before - db.rosters.length }
      },
    },
    appUser: { findMany: async ({ where }: Row) => [...db.users].filter((id) => where.id.in.includes(id)).map((id) => ({ id })) },
    leagueTeam: {
      findMany: async () => db.teams.map((t) => ({ ...t })),
      deleteMany: async ({ where }: Row) => { db.teams = db.teams.filter((t) => !inIds(where, 'externalId', t.externalId)); return { count: 0 } },
    },
    leagueEntrySlot: {
      findMany: async () => db.slots.map((s) => ({ ...s })),
      deleteMany: async ({ where }: Row) => { db.slots = db.slots.filter((s) => !inIds(where, 'rosterId', s.rosterId)); return { count: 0 } },
      update: async ({ where, data }: Row) => { const row = db.slots.find((s) => s.id === where.id)!; Object.assign(row, data); return row },
    },
    redraftLeagueMember: { updateMany: async () => ({ count: 0 }) },
    draftSession: {
      findFirst: async () => (db.session ? { ...db.session } : null),
      update: async ({ data }: Row) => { Object.assign(db.session!, data); return db.session },
    },
    draftPick: { count: async () => db.picks },
    platformNotification: { findUnique: async ({ where }: Row) => (db.notifications.has(where.sourceKey) ? { id: 'n' } : null) },
    sportsGame: { findMany: async () => db.games.map((g) => ({ ...g })) },
  }
  p.$transaction = async (fn: (tx: Row) => unknown) => fn(p)
  return p
})

vi.mock('@/lib/prisma', () => ({ prisma: fake }))
vi.mock('@/lib/guillotine/GuillotineLeagueConfig', () => ({
  getGuillotineConfig: async () => db.config,
  DEFAULT_END_WEEK_BY_SPORT: { NFL: 18, NBA: 24 },
}))
vi.mock('@/lib/notifications/NotificationDispatcher', () => ({
  dispatchNotification: async (args: Row) => {
    db.dispatch.push(args)
    db.notifications.add(`${args.dedupePrefix}:${args.userIds[0]}`)
  },
}))

import { planGuillotineChopSchedule } from '@/lib/guillotine/calendarFit'
import { DEFAULT_ADVANCED, type GuillotineAdvanced } from '@/lib/guillotine/chopSchedule'
import { decideGuillotineSeats, guillotineChopWindow } from '@/lib/guillotine/lateStartSeatMath'
import {
  guillotineFantasyWeekAt,
  loadGuillotineSeatState,
  planGuillotineScheduledDraft,
  prepareGuillotineSeatsForManualStart,
} from '@/lib/guillotine/lateStartSeats'

describe('Redemption takes seats (2026-12-16)', () => {
  it('🛑 two teams coming back leave room for two fewer at the start', () => {
    const base = { eliminationStartWeek: 1, eliminationEndWeek: 18, teamsPerChop: 1, draftWeek: 2, teamCeiling: 24 }
    expect(guillotineChopWindow(base).maxTeams).toBe(17)
    expect(guillotineChopWindow({ ...base, returning: { week: 8, teams: 2 } }).maxTeams).toBe(15)
  })
})

const LEAGUE = 'guilly-schedule-league'
const schedule = (over: Partial<GuillotineAdvanced>): GuillotineAdvanced => ({ ...DEFAULT_ADVANCED, ...over })

/** What creation plans for 20 teams in an 18-week NFL season: two chopped in week 1, then one a week. */
const NFL_20 = planGuillotineChopSchedule({ teamCount: 20, startWeek: 1, endWeek: 18, baseChops: 1, threshold: 1, finalPeriods: 0, periodWeeks: 1 })!

/** The seat count as it was computed before 2026-12-15, kept here so the plain case is pinned to it. */
function closedFormula(input: { start: number; end: number; perChop: number; draftWeek: number; threshold?: number; finalPeriods?: number }) {
  const firstChopWeek = Math.max(input.start, input.draftWeek + 1)
  const chopWeeks = Math.max(0, input.end - (input.finalPeriods ?? 0) - firstChopWeek + 1)
  return { draftWeek: input.draftWeek, firstChopWeek, chopWeeks, maxTeams: chopWeeks * input.perChop + (input.threshold ?? 1) }
}

/** Mon Feb 1 2027, 8pm ET: NBA fantasy week 15 has ended, so a draft now can first chop in week 16. */
const NBA_WEEK_15 = new Date('2027-02-02T01:00:00.000Z')
/** Late August, before any NFL week. */
const NFL_PRESEASON = new Date('2026-08-30T00:00:00.000Z')

function seed(opts: { sport: 'NFL' | 'NBA'; size: number; claimed: number; settings?: Row; draftAt?: Date; flags?: Row }) {
  db.league = {
    id: LEAGUE, name: 'Schedule Guilly', userId: 'commish', sport: opts.sport, season: 2026, leagueSize: opts.size,
    platform: 'manual', guillotineMode: true, leagueVariant: 'guillotine', survivorMode: false, settings: opts.settings ?? {},
    ...(opts.flags ?? {}),
  }
  db.settings = { draftDateUtc: opts.draftAt ?? null, timezone: 'America/New_York', draftOrderSlots: null }
  db.config = opts.sport === 'NFL'
    ? { eliminationStartWeek: 1, eliminationEndWeek: 18, teamsPerChop: 1 }
    : { eliminationStartWeek: 10, eliminationEndWeek: 24, teamsPerChop: 1 }
  db.users = new Set()
  db.rosters = []
  db.teams = []
  db.slots = []
  db.members = []
  for (let n = 1; n <= opts.size; n++) {
    const person = n <= opts.claimed ? (n === 1 ? 'commish' : `user-${n}`) : null
    if (person) db.users.add(person)
    db.rosters.push({ id: `r${n}`, platformUserId: person ?? `open-slot-${LEAGUE}-${n}` })
    db.teams.push({ id: `t${n}`, externalId: `r${n}`, claimedByUserId: person })
    db.slots.push({ id: `s${n}`, slotNumber: n, rosterId: `r${n}` })
  }
  db.session = {
    id: 'sess', status: 'pre_draft', teamCount: opts.size,
    slotOrder: db.rosters.map((r, i) => ({ slot: i + 1, rosterId: r.id, displayName: `Team ${i + 1}` })),
  }
  db.picks = 0
  db.notifications = new Set()
  db.dispatch = []
  // NFL weeks come from the stored schedule: week 1 opens Thu Sep 10 2026.
  db.games = Array.from({ length: 18 }, (_, i) => ({
    week: i + 1, seasonType: 'regular', startTime: new Date(Date.UTC(2026, 8, 10 + i * 7, 0, 20)),
  }))
}

const rosterIds = () => db.rosters.map((r) => r.id)
const claimedIds = () => db.rosters.filter((r) => db.users.has(r.platformUserId)).map((r) => r.id)

beforeEach(() => {
  db.league = null
  db.session = null
})

describe('the seat count follows the chop schedule', () => {
  it('creation plans 20 NFL teams with an opening double chop', () => {
    expect(NFL_20.steps).toEqual([{ fromWeek: 1, chops: 2 }, { fromWeek: 2, chops: 1 }])
  })

  it('🛑 a 20-team NFL league with that schedule keeps all 20 seats, where one chop a week allows 19', () => {
    const base = { eliminationStartWeek: 1, eliminationEndWeek: 18, teamsPerChop: 1, draftWeek: 0 }
    expect(guillotineChopWindow(base).maxTeams).toBe(19)
    expect(guillotineChopWindow({ ...base, advanced: NFL_20, teamCeiling: 20 })).toEqual({ draftWeek: 0, firstChopWeek: 1, chopWeeks: 18, maxTeams: 20 })
    // The schedule cannot play down more than it chops: 21 teams do not fit either way.
    expect(guillotineChopWindow({ ...base, advanced: NFL_20, teamCeiling: 24 }).maxTeams).toBe(20)
    expect(guillotineChopWindow({ ...base, advanced: NFL_20 }).maxTeams).toBe(20)
  })

  // 2026-12-16: it used to lose the double chop with the week (18 teams). The opening double chops now move to the first
  // chop the draft allows (firstChopWeekFloor.ts), so only the week itself is lost.
  it('a draft held after the double-chop week loses the week, not the double chop: 16 singles and a double, 19 teams', () => {
    expect(guillotineChopWindow({ eliminationStartWeek: 1, eliminationEndWeek: 18, teamsPerChop: 1, draftWeek: 1, advanced: NFL_20, teamCeiling: 20 }))
      .toEqual({ draftWeek: 1, firstChopWeek: 2, chopWeeks: 17, maxTeams: 19 })
  })

  it('counts a week with no chop and a week with a triple chop', () => {
    const base = { eliminationStartWeek: 1, eliminationEndWeek: 18, teamsPerChop: 1, draftWeek: 0, teamCeiling: 32 }
    // Week 12 off: 17 chops, 18 teams.
    expect(guillotineChopWindow({ ...base, advanced: schedule({ overrides: { 12: 0 } }) }).maxTeams).toBe(18)
    // Week 5 chops three: 17 single chops + 3, 21 teams.
    expect(guillotineChopWindow({ ...base, advanced: schedule({ overrides: { 5: 3 } }) }).maxTeams).toBe(21)
  })

  it('never answers above the league size, and takes the largest size that fits when a larger one does not', () => {
    const base = { eliminationStartWeek: 1, eliminationEndWeek: 18, teamsPerChop: 1, draftWeek: 0, advanced: NFL_20 }
    expect(guillotineChopWindow({ ...base, teamCeiling: 12 }).maxTeams).toBe(12)
    // No week left to chop in: only the finalists can "play".
    expect(guillotineChopWindow({ ...base, draftWeek: 18, teamCeiling: 12 }).maxTeams).toBe(1)
  })

  it('a schedule the scheduled draft reads from the league row keeps the 20th seat', async () => {
    seed({ sport: 'NFL', size: 20, claimed: 19, settings: { guillotine_advanced: NFL_20 }, draftAt: NFL_PRESEASON })
    expect(await guillotineFantasyWeekAt('NFL', 2026, NFL_PRESEASON)).toBe(0)
    const state = (await loadGuillotineSeatState(LEAGUE))!
    expect(state.advanced?.steps).toEqual(NFL_20.steps)
    // 19 of 20: not full, so it waits a week. Before, 19 was "all the season can hold" and the draft started
    // with the 20th seat deleted.
    expect(await planGuillotineScheduledDraft(state)).toMatchObject({ action: 'roll', seats: 20, claimed: 19 })
    seed({ sport: 'NFL', size: 20, claimed: 20, settings: { guillotine_advanced: NFL_20 }, draftAt: NFL_PRESEASON })
    expect(await planGuillotineScheduledDraft((await loadGuillotineSeatState(LEAGUE))!))
      .toMatchObject({ action: 'start', seats: 20, shrinkTo: null, claimedExceedsSupported: false, supportedSeats: 20 })
  })
})

describe('two-week periods halve the weeks that chop', () => {
  it.each([
    // [draftWeek, firstChop, chop periods, maxTeams] for weeks 1-18, one chop a period
    [0, 1, 9, 10],
    [4, 5, 7, 8],
    [5, 6, 6, 7],
    [16, 17, 1, 2],
    [17, 18, 0, 1],
  ])('draft in week %i -> first chop week %i, %i chop periods, %i teams', (draftWeek, first, periods, max) => {
    expect(guillotineChopWindow({ eliminationStartWeek: 1, eliminationEndWeek: 18, teamsPerChop: 1, draftWeek, periodWeeks: 2, teamCeiling: 32 }))
      .toEqual({ draftWeek, firstChopWeek: first, chopWeeks: periods, maxTeams: max })
  })

  it('is half of what one-week periods hold, and the final still has to fit', () => {
    const base = { eliminationStartWeek: 1, eliminationEndWeek: 18, teamsPerChop: 1, draftWeek: 0, teamCeiling: 32 }
    expect(guillotineChopWindow(base).maxTeams).toBe(19)
    expect(guillotineChopWindow({ ...base, periodWeeks: 2 }).maxTeams).toBe(10)
    // Final Four over 3 two-week periods: chops end week 12 (6 periods), 6 + 4 teams.
    expect(guillotineChopWindow({ ...base, periodWeeks: 2, endgame: { threshold: 4, cumulativePeriods: 3 } }))
      .toMatchObject({ chopWeeks: 6, maxTeams: 10 })
  })

  it('a league row with two-week periods is sized by them', async () => {
    seed({ sport: 'NFL', size: 12, claimed: 12, settings: { guillotine_period_weeks: 2 }, draftAt: NFL_PRESEASON })
    const state = (await loadGuillotineSeatState(LEAGUE))!
    expect(state.periodWeeks).toBe(2)
    expect(await planGuillotineScheduledDraft(state))
      .toMatchObject({ action: 'start', seats: 12, shrinkTo: null, claimedExceedsSupported: true, supportedSeats: 10 })
  })
})

describe('Wipeout never loses a seat to the calendar', () => {
  it('has no team limit however late the draft is', () => {
    const late = { eliminationStartWeek: 10, eliminationEndWeek: 24, teamsPerChop: 1, draftWeek: 22 }
    expect(guillotineChopWindow(late).maxTeams).toBe(3)
    expect(guillotineChopWindow({ ...late, wipeout: true })).toEqual({ draftWeek: 22, firstChopWeek: 23, chopWeeks: 2, maxTeams: Number.POSITIVE_INFINITY })
    expect(decideGuillotineSeats({ configuredSize: 16, claimed: 2, maxTeams: Number.POSITIVE_INFINITY }))
      .toEqual({ supportedSeats: 16, seats: 16, claimedExceedsSupported: false, belowFloor: false })
  })

  it('a full Wipeout league drafting in week 15 starts with every seat and no warning', async () => {
    seed({ sport: 'NBA', size: 16, claimed: 16, settings: { guillotine_mode: 'wipeout' }, draftAt: NBA_WEEK_15 })
    expect(await guillotineFantasyWeekAt('NBA', 2026, NBA_WEEK_15)).toBe(15)
    const state = (await loadGuillotineSeatState(LEAGUE))!
    expect(state.wipeout).toBe(true)
    expect(await planGuillotineScheduledDraft(state))
      .toMatchObject({ action: 'start', seats: 16, shrinkTo: null, claimedExceedsSupported: false, supportedSeats: 16 })
  })

  it('a Wipeout league that is not full still waits a week (the scheduled draft starts only when full), with every seat kept', async () => {
    seed({ sport: 'NBA', size: 16, claimed: 6, settings: { guillotine_mode: 'wipeout' }, draftAt: NBA_WEEK_15 })
    // As a chop league this rolls and shrinks to 9. Wipeout keeps all 16 on the new date.
    expect(await planGuillotineScheduledDraft((await loadGuillotineSeatState(LEAGUE))!))
      .toMatchObject({ action: 'roll', seats: 16, claimed: 6, previousSeats: 16 })
  })

  it('[control] the same league as a chop league is told 10 can play and that 16 is too many', async () => {
    seed({ sport: 'NBA', size: 16, claimed: 16, draftAt: NBA_WEEK_15 })
    expect(await planGuillotineScheduledDraft((await loadGuillotineSeatState(LEAGUE))!))
      .toMatchObject({ action: 'start', seats: 16, shrinkTo: null, claimedExceedsSupported: true, supportedSeats: 10 })
  })

  it('a hand-started Wipeout draft removes no seat and sends no warning', async () => {
    seed({ sport: 'NBA', size: 16, claimed: 6, settings: { guillotine_mode: 'wipeout' } })
    expect(await prepareGuillotineSeatsForManualStart(LEAGUE, NBA_WEEK_15)).toEqual({ removed: 0, seats: 16 })
    expect(db.rosters).toHaveLength(16)
    expect(db.league!.leagueSize).toBe(16)
    expect(db.dispatch).toEqual([])
  })
})

describe('[control] a plain league gets exactly the answer it had', () => {
  const grid: Array<{ start: number; end: number; perChop: number; draftWeek: number; threshold?: number; finalPeriods?: number }> = []
  for (const start of [1, 3, 10]) {
    for (const end of [14, 18, 24]) {
      for (const perChop of [1, 2, 3]) {
        for (const endgame of [null, { threshold: 4, finalPeriods: 3 }, { threshold: 2, finalPeriods: 1 }]) {
          for (let draftWeek = 0; draftWeek <= end + 1; draftWeek++) grid.push({ start, end, perChop, draftWeek, ...(endgame ?? {}) })
        }
      }
    }
  }
  const windowFor = (g: (typeof grid)[number], extra: Row = {}) =>
    guillotineChopWindow({
      eliminationStartWeek: g.start, eliminationEndWeek: g.end, teamsPerChop: g.perChop, draftWeek: g.draftWeek,
      ...(g.threshold != null ? { endgame: { threshold: g.threshold, cumulativePeriods: g.finalPeriods ?? 0 } } : {}),
      ...extra,
    })

  it(`with no schedule, one-week periods and no Wipeout: the old formula, on ${grid.length} seasons`, () => {
    expect(grid.length).toBeGreaterThan(1000)
    for (const g of grid) {
      const before = closedFormula(g)
      expect(windowFor(g), JSON.stringify(g)).toEqual(before)
      // The new inputs at their defaults change nothing, and the league size is not applied here (the decision does that).
      expect(windowFor(g, { advanced: DEFAULT_ADVANCED, periodWeeks: 1, wipeout: false, teamCeiling: 12 }), JSON.stringify(g)).toEqual(before)
      // Settings that are not a chop schedule do not move a league off the formula.
      expect(windowFor(g, { advanced: schedule({ immunity: 'top_scorer' as GuillotineAdvanced['immunity'], topScorerBonus: 25 }) }), JSON.stringify(g)).toEqual(before)
    }
  })

  it('the calendar walk gives the same count when a schedule only restates one chop count every week', () => {
    // This is the walk a scheduled league is sized by, asked the plain question: it must agree with the formula.
    for (const g of grid) {
      const before = closedFormula(g)
      const restated = windowFor(g, { advanced: schedule({ steps: [{ fromWeek: 1, chops: g.perChop }] }) })
      expect(restated, JSON.stringify(g)).toEqual(before)
    }
  })

  it('a plain NBA league row is sized as before', async () => {
    seed({ sport: 'NBA', size: 16, claimed: 2, draftAt: NBA_WEEK_15 })
    const state = (await loadGuillotineSeatState(LEAGUE))!
    // Week 15 has ended: chops 16-24, nine of them, ten teams. Not full, so it rolls and shrinks to the next week's nine.
    expect(await planGuillotineScheduledDraft(state)).toMatchObject({ action: 'roll', seats: 9, claimed: 2, previousSeats: 16 })
  })
})

describe('a draft the commissioner starts by hand prepares the seats', () => {
  it('🛑 removes the open seats the weeks left cannot play down, and only those', async () => {
    seed({ sport: 'NBA', size: 16, claimed: 6 })
    const people = claimedIds()
    expect(await prepareGuillotineSeatsForManualStart(LEAGUE, NBA_WEEK_15)).toEqual({ removed: 6, seats: 10 })
    expect(db.rosters).toHaveLength(10)
    // Every claimed team is still there, and four open seats the season still has room for stay open.
    expect(claimedIds()).toEqual(people)
    expect(rosterIds()).toEqual(['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'r7', 'r8', 'r9', 'r10'])
    expect(db.league!.leagueSize).toBe(10)
    expect(db.session).toMatchObject({ teamCount: 10 })
    expect(db.session!.slotOrder).toHaveLength(10)
    expect(db.dispatch).toEqual([])
  })

  it('never removes a claimed team: with more claimed than can be chopped, it drops the open seats and warns once', async () => {
    seed({ sport: 'NBA', size: 16, claimed: 12 })
    expect(await prepareGuillotineSeatsForManualStart(LEAGUE, NBA_WEEK_15)).toEqual({ removed: 4, seats: 12 })
    expect(db.rosters).toHaveLength(12)
    expect(claimedIds()).toHaveLength(12)
    expect(db.dispatch).toHaveLength(1)
    expect(db.dispatch[0]).toMatchObject({ type: 'guillotine_claimed_exceeds_chops', userIds: ['commish'], leagueId: LEAGUE })
    expect(db.dispatch[0].title).toContain('Guilly')
    expect(db.dispatch[0].body).toMatch(/12 teams are claimed but only 10 can be played down/)
    // A second start attempt (a double click, or the scheduled start that ran first) does not warn again.
    expect(await prepareGuillotineSeatsForManualStart(LEAGUE, NBA_WEEK_15)).toEqual({ removed: 0, seats: 12 })
    expect(db.dispatch).toHaveLength(1)
  })

  it('[control] a draft held before the season removes nothing', async () => {
    seed({ sport: 'NBA', size: 16, claimed: 6 })
    expect(await prepareGuillotineSeatsForManualStart(LEAGUE, new Date('2026-10-19T00:00:00.000Z'))).toEqual({ removed: 0, seats: 16 })
    expect(db.rosters).toHaveLength(16)
    expect(db.dispatch).toEqual([])
  })

  it('does not throw or remove anything when the board already has picks', async () => {
    seed({ sport: 'NBA', size: 16, claimed: 6 })
    db.picks = 3
    expect(await prepareGuillotineSeatsForManualStart(LEAGUE, NBA_WEEK_15)).toEqual({ removed: 0, seats: 16 })
    expect(db.rosters).toHaveLength(16)
  })

  it.each([
    ['a redraft league', { guillotineMode: false, leagueVariant: null }],
    ['a Survivor league built on the same tables', { survivorMode: true }],
    ['an imported Guilly league', { platform: 'sleeper' }],
  ])('[control] does nothing for %s', async (_name, flags) => {
    seed({ sport: 'NBA', size: 16, claimed: 6, flags })
    expect(await prepareGuillotineSeatsForManualStart(LEAGUE, NBA_WEEK_15)).toBeNull()
    expect(db.rosters).toHaveLength(16)
    expect(db.league!.leagueSize).toBe(16)
    expect(db.dispatch).toEqual([])
  })
})
