// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { buildSurvivorFullSeasonPlan, type SurvivorFullSeasonPlan } from '@/lib/survivor/survivorFullSeasonPlan'
import { planWeekWindow } from '@/lib/survivor/survivorPlanCalendar'

/**
 * 🛑 AFTER A VOTE WEEK, SURVIVOR LINEUPS STAYED SHUT UNTIL THE COUNCIL WAS OVER. The season's week waits for the
 * council (Tuesday 8 PM ET by default) and the lineup lock reads the season's week, so every player stayed locked
 * against last week's finished games until after the new week's first games had tipped off on Tuesday night.
 *
 * Drives the REAL lock (`resolveFullLineupLockContext`, `resolveScheduleLockedPlayerIds`); only the database and the
 * two weeks' game lists are stubbed.
 */
const h = vi.hoisted(() => ({
  league: {} as Record<string, unknown>,
  game: null as Record<string, unknown> | null,
  gameReadFails: false,
  seasonWeek: 0,
  gamesByWeek: {} as Record<number, Array<{ homeTeam: string; awayTeam: string; startTime: Date; status: string }>>,
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: async () => h.league },
    roster: { findUnique: async () => ({ redraftRosterId: 'rr-1', platformUserId: 'u1' }) },
    redraftRoster: { findUnique: async () => ({ season: { id: 'S', currentWeek: h.seasonWeek } }) },
    redraftRosterPlayer: { findMany: async () => [{ playerId: 'early', team: 'BOS' }, { playerId: 'late', team: 'MIA' }] },
    survivorCommissionerAction: { findMany: async () => [] },
    survivorGameState: {
      findUnique: async () => {
        if (h.gameReadFails) throw new Error('db down')
        return h.game
      },
    },
  },
}))
vi.mock('@/lib/specialty-league/registry', () => ({ getSpecialtySpecByVariant: () => null }))
vi.mock('@/lib/redraft/weekGames', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/redraft/weekGames')>()),
  readWeekGames: async (_db: unknown, args: { week: number }) => h.gamesByWeek[args.week] ?? [],
}))

import {
  clearLineupLockWeekCache,
  resolveFullLineupLockContext,
  resolveLineupSaveWeek,
  resolveScheduleLockedPlayerIds,
} from '@/lib/roster-lineup-engine/lineupLockService'

const HOUR = 3_600_000
let plan: SurvivorFullSeasonPlan
let week: number

/** Boston plays on the week's first night, Miami not before its third. */
function gamesOf(w: number) {
  const { start } = planWeekWindow('NBA', 2026, w)!
  return [
    { homeTeam: 'BOS', awayTeam: 'ORL', startTime: new Date(start.getTime() + 24 * HOUR), status: 'final' },
    { homeTeam: 'MIA', awayTeam: 'NYK', startTime: new Date(start.getTime() + 72 * HOUR), status: 'scheduled' },
  ]
}
/** 10 AM ET on the second day of week `w`: Boston has played, Miami has not. */
const secondDayOf = (w: number) => new Date(planWeekWindow('NBA', 2026, w)!.start.getTime() + 39 * HOUR)

const lockArgs = (now: Date) => ({
  leagueId: 'L', rosterId: 'R', sport: 'NBA', leagueVariant: 'survivor', settings: h.league.settings,
  // A hosted league's settings carry no week, so every caller passes 1 for "the current week".
  leagueWeek: 1, editingWeek: 1, season: 2026, now,
  playerData: { lineup_sections: { starters: [{ id: 'early', gameTime: '—' }], bench: [{ id: 'late', gameTime: '—' }] } },
})
async function lockedOn(now: Date): Promise<string[]> {
  clearLineupLockWeekCache()
  const ctx = await resolveFullLineupLockContext(lockArgs(now))
  expect(ctx.locked).toBe(false)
  return [...ctx.lockedPlayerIds].sort()
}

beforeEach(() => {
  plan = buildSurvivorFullSeasonPlan({ sport: 'NBA', season: 2026, castSize: 16, now: new Date('2026-11-18T12:00:00Z') })
  week = plan.eliminationWeeks[1]!
  h.league = { platform: 'manual', survivorMode: true, settings: { survivor_full_season_plan: plan } }
  h.game = { currentWeek: week, weekScoringFinalAt: new Date(), pausedSnapshot: null, activeCouncilId: 'council-1' }
  h.gameReadFails = false
  h.seasonWeek = week
  h.gamesByWeek = Object.fromEntries([week, week + 1, week + 2].map((w) => [w, gamesOf(w)]))
})

describe('Survivor lineups open for the new week once last week is scored', () => {
  it('locks only players whose game this week has started, while last week is still being voted on', async () => {
    expect(await lockedOn(secondDayOf(week + 1))).toEqual(['early'])
  })

  it('opens every spot on the day the new week begins, before its first game', async () => {
    // Midday Tuesday, the usual case: last week is scored, tonight's games and tonight's vote are still to come.
    const { start } = planWeekWindow('NBA', 2026, week + 1)!
    expect(await lockedOn(new Date(start.getTime() + 17 * HOUR))).toEqual([])
  })

  it('locks the same players for a drop', async () => {
    clearLineupLockWeekCache()
    const { editingWeek: _editing, playerData: _data, ...input } = lockArgs(secondDayOf(week + 1))
    expect(await resolveScheduleLockedPlayerIds(input)).toEqual(['early'])
  })

  it('saves for the week the lock is on, and keeps a week that was named', async () => {
    const save = { leagueId: 'L', rosterId: 'R', settings: h.league.settings, leagueWeek: 1 }
    clearLineupLockWeekCache()
    expect(await resolveLineupSaveWeek({ ...save, week: 1, now: secondDayOf(week + 1) })).toBe(week + 1)
    clearLineupLockWeekCache()
    expect(await resolveLineupSaveWeek({ ...save, week: 1, now: secondDayOf(week) })).toBe(week)
    expect(await resolveLineupSaveWeek({ ...save, week: week + 3, now: secondDayOf(week) })).toBe(week + 3)
  })

  it('keeps last week locked until its scores are final, because a change now would still count', async () => {
    h.game!.weekScoringFinalAt = null
    expect(await lockedOn(secondDayOf(week + 1))).toEqual(['early', 'late'])
  })

  it('never opens a week that has already been played in a league that is behind', async () => {
    // The game is on `week` and the calendar two weeks on, so `week + 1` is over and still unscored.
    expect(await lockedOn(secondDayOf(week + 2))).toEqual(['early', 'late'])
  })

  it('stays shut while the season is paused', async () => {
    h.game!.pausedSnapshot = { needsTribalLock: true }
    expect(await lockedOn(secondDayOf(week + 1))).toEqual(['early', 'late'])
  })

  it('changes nothing during the week itself or once the game has moved on', async () => {
    h.game!.weekScoringFinalAt = null
    expect(await lockedOn(secondDayOf(week))).toEqual(['early'])

    h.game!.currentWeek = week + 1
    h.seasonWeek = week + 1
    expect(await lockedOn(secondDayOf(week + 1))).toEqual(['early'])
  })

  it('leaves a league without a season plan on its stored week', async () => {
    h.league.settings = {}
    expect(await lockedOn(secondDayOf(week + 1))).toEqual(['early', 'late'])
  })

  it('keeps the season week when the game cannot be read', async () => {
    h.gameReadFails = true
    expect(await lockedOn(secondDayOf(week + 1))).toEqual(['early', 'late'])
  })

  it('does not open a week past the finale', async () => {
    h.seasonWeek = plan.endWeek
    h.game!.currentWeek = plan.endWeek
    h.gamesByWeek = { [plan.endWeek]: gamesOf(plan.endWeek) }
    const { end } = planWeekWindow('NBA', 2026, plan.endWeek)!
    expect(await lockedOn(new Date(end.getTime() + 39 * HOUR))).toEqual(['early', 'late'])
  })
})
