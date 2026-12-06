import { describe, expect, it } from 'vitest'
import { readEliminationOverrides } from '@/lib/season-week/eliminationCalendar'
import { buildSurvivorFullSeasonPlan, fitSurvivorEliminations } from '@/lib/survivor/survivorFullSeasonPlan'
import { survivorCreateCastSizes, survivorTribeCountOptions } from '@/lib/league-creation-wizard/sport-team-limits'
import { buildSGSchedule, defaultSGConfig, parseSGLiveConfig } from '@/lib/survivor-guillotine/config'
import { planSGSeason, sgPlannedTribeOptions } from '@/lib/survivor-guillotine/createFit'
import { resolveSGPeriod } from '@/lib/survivor-guillotine/competition'

describe('shared elimination calendar', () => {
  it.each([[18, 3, 1, 0], [20, 4, 3, 2], [22, 2, 5, 4], [24, 4, 7, 6]])(
    'fits an NFL cast of %i managers',
    (castSize, tribeCount, councilDoubles, chopDoubles) => {
      const councils = fitSurvivorEliminations({ startWeek: 1, endWeek: 17, castSize, finalistCount: 3, exileReturnWeek: 10 })
      expect(councils).toHaveLength(castSize - 2)
      expect(councils.length - new Set(councils).size).toBe(councilDoubles)
      const config = { ...defaultSGConfig(), teamCount: castSize, tribeCount, gauntletPeriods: 0,
        eliminationPlan: { firstPeriod: 1, overrides: {} } }
      const schedule = buildSGSchedule(parseSGLiveConfig(config))
      expect(schedule.errors).toEqual([])
      expect(schedule.periods.filter(row => row.chops === 2)).toHaveLength(chopDoubles)
      expect(schedule.periods.at(-1)?.teamsLeaving).toBe(1)
    },
  )

  it('preserves pinned weeks and rejects a return before any elimination', () => {
    const plan = { startWeek: 1, endWeek: 17, castSize: 20, finalistCount: 3 as const, exileReturnWeek: 10 }
    const weeks = fitSurvivorEliminations({ ...plan, eliminationOverrides: { 3: 2, 5: 1 } })
    expect(weeks.filter(week => week === 3)).toHaveLength(2)
    expect(weeks.filter(week => week === 5)).toHaveLength(1)
    expect(() => fitSurvivorEliminations({ ...plan, exileReturnWeek: 3, eliminationOverrides: { 2: 0 } })).toThrow('cannot fit')
    expect(() => readEliminationOverrides({ '02': 2 }, 2, 16)).toThrow('outside')
    expect(() => readEliminationOverrides({ 2: 3 }, 2, 16)).toThrow('zero, one or two')
  })

  it('dates the new rules with verified scoring periods and preserves the legacy final three', () => {
    const { config, calendar } = planSGSeason({ sport: 'NFL', teamCount: 22, tribeCount: 2, overrides: { 4: 2 },
      now: new Date('2026-09-01T12:00:00Z') })
    expect(Object.keys(calendar)).toHaveLength(17)
    expect(buildSGSchedule(config).periods.find(row => row.period === 4)?.chops).toBe(2)
    expect(buildSGSchedule(defaultSGConfig()).periods.at(-1)?.mode).toBe('final_three')
  })

  it.each([
    ['NBA', 2026, 30, '2026-09-01T12:00:00Z'],
    ['NHL', 2026, 32, '2026-09-01T12:00:00Z'],
    ['MLB', 2027, 32, '2027-03-01T12:00:00Z'],
  ] as const)('fits the larger %s cast into its own season', (sport, season, castSize, now) => {
    const plan = buildSurvivorFullSeasonPlan({ sport, season, castSize, now: new Date(now), exileEnabled: true })
    expect(plan.eliminationWeeks).toHaveLength(castSize - 2)
    if (sport === 'NBA') {
      const { config } = planSGSeason({ sport, teamCount: castSize, tribeCount: 6, now: new Date(now) })
      expect(config.championshipPeriod).toBeGreaterThan(17)
      expect(buildSGSchedule(config).periods.at(-1)?.teamsLeaving).toBe(1)
    }
  })

  it('keeps the late Eastern games in their MLB period', () => {
    const { calendar } = planSGSeason({ sport: 'MLB', season: 2026, teamCount: 8, tribeCount: 2, endPeriod: 7,
      now: new Date('2026-03-24T17:00:00Z'), overrides: { 1: 0 } })
    expect(calendar[2].scoringStartsAt).toBe('2026-04-01T04:00:00.000Z')
    expect(calendar[2].scoringEndsAt).toBe('2026-04-08T04:00:00.000Z')
    expect(Date.parse('2026-04-08T02:10:00Z')).toBeLessThan(Date.parse(calendar[2].scoringEndsAt!))
    expect(calendar[3].scoringStartsAt).toBe(calendar[2].scoringEndsAt)
  })

  it('uses only equal tribe options and allows six on supported longer calendars', () => {
    expect(survivorCreateCastSizes('NFL').at(-1)).toBe(24)
    expect(survivorCreateCastSizes('MLB').at(-1)).toBe(32)
    expect(survivorTribeCountOptions(30, 'NBA')).toContain(6)
    expect(sgPlannedTribeOptions('NBA', 30)).toEqual([2, 3, 5, 6])
    expect(sgPlannedTribeOptions('NFL', 19)).toEqual([])
  })

  it('keeps immunity on a double chop and crowns the last manager', () => {
    const { config } = planSGSeason({ sport: 'NFL', teamCount: 22, tribeCount: 2, overrides: { 1: 2 },
      now: new Date('2026-09-01T12:00:00Z') })
    const schedule = buildSGSchedule(config).periods
    const opening = schedule[0]
    const scores = Array.from({ length: 22 }, (_, index) => ({
      id: 'manager-' + index, tribeId: index < 11 ? 'blue' : 'red', points: index, previousPoints: null,
    }))
    const chop = resolveSGPeriod({ config, period: opening, teams: scores, protectedTeamIds: ['manager-0'] })
    expect(chop.immuneTribeId).toBe('red')
    expect(chop.choppedTeamIds).toEqual(['manager-1', 'manager-2'])
    expect(chop.savedTeamIds).toEqual(['manager-0'])
    const finale = schedule.at(-1)!
    const teams = scores.slice(-finale.teamsEntering).map(team => ({ ...team, tribeId: 'merged' }))
    const outcome = resolveSGPeriod({ config, period: finale, teams })
    expect(outcome.choppedTeamIds).toHaveLength(finale.chops)
    expect(outcome.placements).toEqual(['manager-21'])
  })
})
