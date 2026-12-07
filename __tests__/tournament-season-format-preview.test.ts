import { describe, expect, it } from 'vitest'
import {
  buildSeasonFormatPreview,
  MLB_2027_PLANNED_DATES,
  mlbTournamentPlanningWeeks,
  TOURNAMENT_LEAGUE_SIZE,
  TOURNAMENT_SPORT_FORMATS,
  type TournamentPreviewSport,
} from '../lib/tournament/seasonFormatPreview'

import { buildSeasonBlueprint, playableSeasonDefaults } from '../lib/tournament/seasonBlueprint'
import { seasonFormatPlanSchema } from '../lib/tournament/seasonFormatPlanSchema'

const sports = Object.keys(TOURNAMENT_SPORT_FORMATS) as TournamentPreviewSport[]

describe('12-manager Tournament format preview', () => {
  it.each(sports)('keeps every permitted %s field in full leagues and reserves two draft weeks', sport => {
    for (let leagues = 1; leagues <= TOURNAMENT_SPORT_FORMATS[sport].maxOpeningLeagues; leagues++) {
      const [opening, qualifier, final] = buildSeasonFormatPreview(sport, leagues)
      expect(opening!.managers).toBe(leagues * TOURNAMENT_LEAGUE_SIZE)
      expect(final!.managers).toBe(TOURNAMENT_LEAGUE_SIZE)
      expect(qualifier!.redraftWeek).toBe(opening!.endWeek + 1)
      expect(qualifier!.startWeek).toBe(opening!.endWeek + 2)
      expect(final!.redraftWeek).toBe(qualifier!.endWeek + 1)
      expect(final!.startWeek).toBe(qualifier!.endWeek + 2)
      expect(qualifier!.eliminated + final!.eliminated).toBe(opening!.managers - final!.managers)
      for (const phase of [opening!, qualifier!, final!]) {
        expect(phase.managers).toBe(phase.leagues * TOURNAMENT_LEAGUE_SIZE)
        expect(phase.eliminated).toBeGreaterThanOrEqual(0)
        expect(phase.endWeek).toBeGreaterThanOrEqual(phase.startWeek)
      }
    }
  })

  it.each(sports)('creates playable %s blueprints for every room count and draft type in the picker', sport => {
    for (let openingLeagues = 1; openingLeagues <= TOURNAMENT_SPORT_FORMATS[sport].maxOpeningLeagues; openingLeagues++) {
      const expected = buildSeasonFormatPreview(sport, openingLeagues)
      for (const draftType of ['snake', 'auction', 'offline', 'auto'] as const) {
        const plan = buildSeasonBlueprint({ ...playableSeasonDefaults({ sport, openingLeagues, draftType }), name: sport + ' Tournament' })
        expect(plan.config.draftType).toBe(draftType)
        expect(plan.config.trades).toBe(false)
        expect(plan.stages.map(({ participants, startWeek, endWeek }) => ({ participants, startWeek, endWeek })))
          .toEqual(expected.map(({ managers, startWeek, endWeek }) => ({ participants: managers, startWeek, endWeek })))
        expect(plan.stages.every(stage => stage.sizes.every(size => size === 12))).toBe(true)
      }
    }
  })

  it('saves the optional NFL inspired setup with ten starters, ten bench spots and a league median game', () => {
    const config = buildSeasonBlueprint({
      ...playableSeasonDefaults({ sport: 'NFL', openingLeagues: 3, draftType: 'snake', fishBowl: true }), name: 'NFL roster preset',
    }).config
    expect(config.rosterSize).toBe(20)
    expect(config.rules?.starters.reduce((total, row) => total + row.count, 0)).toBe(10)
    expect(config.rules).toMatchObject({ leagueMedian: true, bench: 10, waivers: { mode: 'faab', budget: 100 } })
  })

  it('carries a shortened MLB calendar into the playable setup as unverified dates', () => {
    const mlbDates = { opensOn: '2027-06-02', endsOn: '2027-09-26' }
    const config = playableSeasonDefaults({ sport: 'MLB', openingLeagues: 3, draftType: 'snake', mlbDates })
    expect(config.finalWeek).toBe(16)
    expect(config.rules?.calendar).toMatchObject({
      regularSeasonStartsAt: '2027-06-02T00:00:00.000Z',
      regularSeasonEndsAt: '2027-09-26T23:59:59.999Z',
      scheduleReviewed: false,
    })
  })

  it('supports the NFL full field and three small-field paths', () => {
    expect(buildSeasonFormatPreview('NFL', 20).map(phase => phase.managers)).toEqual([240, 120, 12])
    expect(buildSeasonFormatPreview('NFL', 3).map(phase => phase.managers)).toEqual([36, 24, 12])
    expect(buildSeasonFormatPreview('NFL', 2).map(phase => phase.managers)).toEqual([24, 24, 12])
    expect(buildSeasonFormatPreview('NFL', 1).map(phase => phase.managers)).toEqual([12, 12, 12])
  })

  it('keeps both MLB redraft weeks on the published 2027 calendar', () => {
    const phases = buildSeasonFormatPreview('MLB', 3, MLB_2027_PLANNED_DATES)
    expect(phases.map(phase => phase.managers)).toEqual([36, 24, 12])
    expect(phases.map(phase => phase.redraftWeek)).toEqual([null, 12, 23])
    expect(phases[0]?.dates?.startsOn).toBe('2027-03-24')
    expect(phases[2]?.dates?.endsOn).toBe('2027-09-14')
  })

  it('compresses a delayed MLB season while retaining both full redraft weeks', () => {
    const dates = { opensOn: '2027-06-02', endsOn: '2027-09-26' }
    const [opening, qualifier, final] = buildSeasonFormatPreview('MLB', 24, dates)
    expect(mlbTournamentPlanningWeeks(dates)).toBe(16)
    expect([opening?.managers, qualifier?.managers, final?.managers]).toEqual([288, 144, 12])
    expect(qualifier?.startWeek).toBe(opening!.endWeek + 2)
    expect(final?.startWeek).toBe(qualifier!.endWeek + 2)
    expect(final?.dates?.endsOn).toBe('2027-09-21')
    const plan = { name: 'MLB tournament', sport: 'MLB', openingLeagues: 24, draftType: 'snake' }
    expect(seasonFormatPlanSchema.safeParse({ ...plan, mlbDates: dates }).success).toBe(true)
    expect(seasonFormatPlanSchema.safeParse({ ...plan, openingLeagues: 1, mlbDates: dates }).success).toBe(true)
    expect(seasonFormatPlanSchema.safeParse({ ...plan, openingLeagues: 2, mlbDates: dates }).success).toBe(true)
    expect(seasonFormatPlanSchema.safeParse({ ...plan, sport: 'NBA', mlbDates: dates }).success).toBe(false)
    expect(seasonFormatPlanSchema.safeParse({ ...plan, mlbDates: { ...dates, opensOn: '2027-09-01' } }).success).toBe(false)
    expect(seasonFormatPlanSchema.safeParse({ ...plan, mlbDates: { ...dates, opensOn: '2027-06-31' } }).success).toBe(false)
  })

  it.each([0, 1.5, 21])('rejects an invalid NFL opening league count of %d', leagues => {
    expect(() => buildSeasonFormatPreview('NFL', leagues)).toThrow(RangeError)
  })
})
