import { describe, expect, it } from 'vitest'
import { readPlayoffFormat } from '@/lib/core-app/outlookFormat'

/*
 * 🛑 THE OLD READER LOOKED FOR `settings.playoff.playoffTeams`, WHICH NO IMPORT WRITES. Every shape
 * below is copied from a real league on the production copy (2026-09-17), and each one used to fall
 * through to the six-team default.
 */
describe('readPlayoffFormat', () => {
  it('reads the Sleeper flat key — an eight-team field in a sixteen-team league', () => {
    const f = readPlayoffFormat({ playoff_teams: 8, playoffSettings: { playoffTeams: 8, playoffStartWeek: 15 } }, 16)
    expect(f).toMatchObject({ playoffTeams: 8, playoffTeamsSource: 'league', byeTeams: 0, byeSource: 'standard', regularSeasonEndWeek: 14 })
  })

  it('reads a native league: explicit byes and the regular-season end', () => {
    const f = readPlayoffFormat(
      {
        playoffSettings: { playoffTeams: 6, first_round_byes: 2, regularSeasonEndWeek: 14, playoffStartWeek: 15 },
        playoff_team_count: 6,
      },
      12,
    )
    expect(f).toMatchObject({ playoffTeams: 6, byeTeams: 2, byeSource: 'league', regularSeasonEndWeek: 14 })
  })

  it('gives a six-team Sleeper field its two standard byes', () => {
    expect(readPlayoffFormat({ playoff_teams: 6 }, 12)).toMatchObject({ byeTeams: 2, byeSource: 'standard' })
  })

  it('a stated bye count can lower the standard gap but never exceed it, as the playoff runtime does', () => {
    expect(readPlayoffFormat({ playoffSettings: { playoffTeams: 6, first_round_byes: 0 } }, 12)).toMatchObject({
      byeTeams: 0,
      byeSource: 'league',
    })
    // A 4-team field has no room for byes, whatever the settings say.
    expect(readPlayoffFormat({ playoffSettings: { playoffTeams: 4, first_round_byes: 2 } }, 8).byeTeams).toBe(0)
  })

  it('🛑 reads the settings block first — the same order as the standings board', () => {
    // The two manual 8-team leagues on production: flat 6 beside a block of 4, and the league's own
    // playoff runtime plays 4.
    const f = readPlayoffFormat(
      { playoff_team_count: 6, playoffSettings: { playoffTeams: 4, topSeedByes: false, first_round_byes: 2 } },
      8,
    )
    expect(f).toMatchObject({ playoffTeams: 4, byeTeams: 0 })
  })

  it('falls back to six, and says so, when nothing is stated — never to a field larger than the league', () => {
    expect(readPlayoffFormat({}, 12)).toMatchObject({ playoffTeams: 6, playoffTeamsSource: 'default' })
    expect(readPlayoffFormat(null, 4)).toMatchObject({ playoffTeams: 4, playoffTeamsSource: 'default' })
    expect(readPlayoffFormat({ playoff_teams: 20 }, 12)).toMatchObject({ playoffTeams: 6, playoffTeamsSource: 'default' })
  })

  it('🛑 a league that states zero playoff teams has no regular-season cutoff, whatever its other blocks say', () => {
    // The native NBA guillotine league on production (2026-12-22): cleared block, a stale twin beside it.
    const guillotine = {
      playoffSettings: { playoffTeams: 0, playoff_team_count: 0, playoffStartWeek: null },
      playoff_settings: { enabled: true, playoffTeams: 4, playoffStartWeek: 23, regularSeasonEndWeek: 22 },
      playoff_structure: { playoff_team_count: 0, playoff_start_week: 15 },
      playoff_start_week: 15,
      regular_season_length: 14,
    }
    expect(readPlayoffFormat(guillotine, 4).regularSeasonEndWeek).toBeNull()
    // The field size is unchanged by this rule: still the default, and still marked as a default.
    expect(readPlayoffFormat(guillotine, 12)).toMatchObject({ playoffTeams: 6, playoffTeamsSource: 'default' })
    // Control: one playoff team more than zero and the same blocks cut the season at week 22 again.
    expect(readPlayoffFormat({ ...guillotine, playoffSettings: { playoffTeams: 4 } }, 8).regularSeasonEndWeek).toBe(22)
  })

  it('derives the last regular week from the playoff start when only that is stated', () => {
    expect(readPlayoffFormat({ playoff_week_start: 15 }, 12).regularSeasonEndWeek).toBe(14)
    expect(readPlayoffFormat({}, 12).regularSeasonEndWeek).toBeNull()
    // 43 Sleeper leagues store a start week of 0, which means unset.
    expect(readPlayoffFormat({ playoff_start_week: 0, playoffSettings: { playoffStartWeek: 0 } }, 12).regularSeasonEndWeek).toBeNull()
    // ESPN states only its regular-season length; it is the last resort, never ahead of a start week.
    expect(readPlayoffFormat({ regular_season_length: 13 }, 10).regularSeasonEndWeek).toBe(13)
    expect(readPlayoffFormat({ regular_season_length: 14, playoff_week_start: 14 }, 10).regularSeasonEndWeek).toBe(13)
    expect(readPlayoffFormat({ regular_season_length: 0 }, 10).regularSeasonEndWeek).toBeNull()
    // ...and a zero does not hide a real week stated under another key.
    expect(readPlayoffFormat({ playoff_week_start: 15, playoffSettings: { playoffStartWeek: 0 } }, 12).regularSeasonEndWeek).toBe(14)
  })
})
