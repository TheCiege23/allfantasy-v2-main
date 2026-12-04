import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 🛑 THE DYNASTY SEASON-LENGTH FALLBACK WAS 14 FOR EVERY SPORT, AND THE WIZARD DISAGREED WITH THE
 * SEASON SHAPE. `DynastySettingsService` summarised (and, for a new config, stored) 14 regular weeks
 * for an NBA/NHL/MLB league, and the create wizard defaulted those sports to 20/21/21 — while
 * `dailySportSeasonShape.ts`, which the redraft season and the playoff start read, says 22/24/23.
 * Everything now reads that one table; NFL and the sports it does not list keep their defaults.
 */

const m = vi.hoisted(() => ({
  leagueFindUnique: vi.fn(),
  configFindUnique: vi.fn(),
  configUpsert: vi.fn(),
}))

vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: { findUnique: m.leagueFindUnique },
    dynastyLeagueConfig: { findUnique: m.configFindUnique, upsert: m.configUpsert },
  },
}))
vi.mock('@/lib/multi-sport/RosterTemplateService', () => ({ getRosterTemplate: vi.fn(async () => ({ slots: [] })) }))
vi.mock('@/lib/multi-sport/ScoringTemplateResolver', () => ({ getScoringTemplate: vi.fn(async () => ({ name: 'Standard' })) }))

import { dynastyDefaultRegularSeasonWeeksFor } from '@/lib/dynasty-core/constants'
import { getEffectiveDynastySettings, upsertDynastyConfig } from '@/lib/dynasty-core/DynastySettingsService'
import { getDefaultDynastySetup } from '@/lib/create-league-v2/state'
import { DAILY_SPORT_SEASON_SHAPE, regularSeasonWeeksFor } from '@/lib/sportConfig/dailySportSeasonShape'
import { resolveCreatedSeasonWeeks } from '@/lib/redraft/createdSeasonLength'
import { resolveDefaultPlayoffConfig } from '@/lib/sport-defaults/DefaultPlayoffConfigResolver'
import { tryGetSportConfig } from '@/lib/sportConfig'

beforeEach(() => {
  vi.clearAllMocks()
  m.configUpsert.mockImplementation(async ({ create }: { create: Record<string, unknown> }) => create)
})

describe('one source of truth for a daily sport dynasty season', () => {
  it('reads the season shape for NBA/NHL/MLB and keeps 14 for football', () => {
    expect(dynastyDefaultRegularSeasonWeeksFor('NBA')).toBe(22)
    expect(dynastyDefaultRegularSeasonWeeksFor('nhl')).toBe(24)
    expect(dynastyDefaultRegularSeasonWeeksFor('MLB')).toBe(23)
    expect(dynastyDefaultRegularSeasonWeeksFor('NFL')).toBe(14)
    expect(dynastyDefaultRegularSeasonWeeksFor(null)).toBe(14)
    for (const sport of Object.keys(DAILY_SPORT_SEASON_SHAPE) as (keyof typeof DAILY_SPORT_SEASON_SHAPE)[]) {
      expect(dynastyDefaultRegularSeasonWeeksFor(sport)).toBe(regularSeasonWeeksFor(sport))
    }
  })

  // Changed 2026-12-02 (owner delegated the decision): the wizard used to pin NBA 20 and NHL/MLB 21, which
  // ended a wizard-made league's playoffs two or three weeks before the sport's regular season. It now
  // reads the same table the server does.
  it('the create wizard reads the server table for NBA, MLB and NHL, and NFL keeps 14', () => {
    for (const sport of ['NBA', 'MLB', 'NHL'] as const) {
      expect(getDefaultDynastySetup(sport).regularSeasonLength).toBe(dynastyDefaultRegularSeasonWeeksFor(sport))
    }
    expect(getDefaultDynastySetup('NBA').regularSeasonLength).toBe(22)
    expect(getDefaultDynastySetup('MLB').regularSeasonLength).toBe(23)
    expect(getDefaultDynastySetup('NHL').regularSeasonLength).toBe(24)
    expect(getDefaultDynastySetup('NFL').regularSeasonLength).toBe(14)
  })

  /*
   * The season a wizard-made dynasty league is built with (`resolveCreatedSeasonWeeks`: the stored regular
   * weeks plus the bracket, the final as long as the sport's default) must end in the sport's last week,
   * with the playoffs starting the week after the regular season. NFL ends on week 17 of 18 by its own
   * rule (the config's season length is 17).
   */
  it.each([
    ['NFL', 17],
    ['NBA', 25],
    ['MLB', 27],
    ['NHL', 28],
    ['NCAAF', 13],
    ['NCAAB', 18],
    ['SOCCER', 38],
  ] as const)('%s: the wizard default season ends on week %i, the sport\'s last', (sport, lastWeek) => {
    const setup = getDefaultDynastySetup(sport)
    const championshipLength = resolveDefaultPlayoffConfig(sport).championship_length ?? 1
    const weeks = resolveCreatedSeasonWeeks(
      {
        dynastyConfig: { regularSeasonWeeks: setup.regularSeasonLength },
        playoffTeams: setup.playoffTeamCount,
        playoffWeeksPerRound: 1,
        settings: { playoff_structure: { championship_length: championshipLength } },
      },
      tryGetSportConfig(sport)!.defaultSeasonWeeks,
    )
    expect(weeks).toBe(lastWeek)
    expect(weeks).toBe(tryGetSportConfig(sport)!.defaultSeasonWeeks)
    // The playoff start creation stores for a wizard league is the week after its regular season.
    expect(setup.regularSeasonLength + 1).toBeLessThanOrEqual(weeks)
  })

  // A dynasty league created WITHOUT a season length stores the sport's default playoff start; 14 regular
  // weeks left soccer with a 17-week season and a week-36 playoff start, and NCAAB a two-week gap.
  it.each([
    ['SOCCER', 35, 38],
    ['NCAAB', 15, 18],
    ['NBA', 22, 25],
    ['MLB', 23, 27],
    ['NHL', 24, 28],
    ['NFL', 14, 17],
  ] as const)('%s with no season length chosen: %i regular weeks agree with the stored playoff start and end on week %i', (sport, regular, lastWeek) => {
    const playoff = resolveDefaultPlayoffConfig(sport)
    expect(dynastyDefaultRegularSeasonWeeksFor(sport)).toBe(regular)
    expect(playoff.playoff_start_week).toBe(regular + 1)
    const weeks = resolveCreatedSeasonWeeks(
      {
        dynastyConfig: { regularSeasonWeeks: regular },
        playoffTeams: playoff.playoff_team_count,
        playoffWeeksPerRound: 1,
        settings: { playoff_structure: { championship_length: playoff.championship_length ?? 1 } },
      },
      tryGetSportConfig(sport)!.defaultSeasonWeeks,
    )
    expect(weeks).toBe(lastWeek)
    expect(weeks).toBe(tryGetSportConfig(sport)!.defaultSeasonWeeks)
  })

  it('effective settings for an NBA league with no stored length report the shape, not 14', async () => {
    m.leagueFindUnique.mockResolvedValue({ id: 'L1', leagueSize: 12, sport: 'NBA', settings: {}, dynastyConfig: null })
    const effective = await getEffectiveDynastySettings('L1')
    expect(effective?.regularSeasonWeeks).toBe(22)
  })

  it('[control] an NFL league with no stored length still reports 14', async () => {
    m.leagueFindUnique.mockResolvedValue({ id: 'L1', leagueSize: 12, sport: 'NFL', settings: {}, dynastyConfig: null })
    expect((await getEffectiveDynastySettings('L1'))?.regularSeasonWeeks).toBe(14)
  })

  it('a new MLB config with no length supplied stores the shape length', async () => {
    m.configFindUnique.mockResolvedValue(null)
    m.leagueFindUnique.mockResolvedValue({ sport: 'MLB' })
    const saved = await upsertDynastyConfig('L1', {})
    expect(saved.regularSeasonWeeks).toBe(23)
  })

  it('an existing or supplied length is kept without reading the league', async () => {
    m.configFindUnique.mockResolvedValue({ regularSeasonWeeks: 18 })
    expect((await upsertDynastyConfig('L1', {})).regularSeasonWeeks).toBe(18)
    expect((await upsertDynastyConfig('L1', { regularSeasonWeeks: 20 })).regularSeasonWeeks).toBe(20)
    expect(m.leagueFindUnique).not.toHaveBeenCalled()
  })
})
