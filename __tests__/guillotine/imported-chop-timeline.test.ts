/**
 * Who an imported Guilly league has chopped, from its scores (lib/guillotine/importedChopTimeline.ts), and who won a
 * finished one (lib/guillotine/lastTeamStanding.ts).
 *
 * The shapes are the ones real Sleeper leagues sent on 2026-12-24. Checked that day against Sleeper's own chops: the
 * old rule (lowest score out, every week, for good) agreed in 35 of 59 leagues and showed 33 live teams as chopped;
 * this one agreed in 57 and showed one, for the newest week only.
 */
import { describe, expect, it } from 'vitest'
import { chopTimeline, type ChopScoreRow } from '@/lib/guillotine/importedChopTimeline'
import { lastTeamStanding } from '@/lib/guillotine/lastTeamStanding'
import { choppedBefore } from '@/lib/core-app/railMatchups'
import { buildImportedGuillyView } from '@/lib/guillotine/importedGuillyView'

/** One line per week: each team's score, in team order. */
const season = (...weeks: number[][]): ChopScoreRow[] =>
  weeks.flatMap((points, w) => points.map((pointsFor, i) => ({ week: w + 1, rosterId: String(i + 1), pointsFor })))
const outOf = (rows: ChopScoreRow[], currentWeek: number) => Object.fromEntries([...chopTimeline(rows, currentWeek).out].sort())

describe('who is out', () => {
  it('🛑 a team that kept playing was never chopped, even when our scores had it lowest', () => {
    // Week 1: a stat correction put team 3 below team 4 after Sleeper had already chopped team 4.
    const rows = season([110, 100, 79, 80, 95], [105, 90, 88, 0, 70], [100, 95, 60, 0, 0], [0, 0, 0, 0, 0])
    expect(outOf(rows, 4)).toEqual({ '3': 3, '4': 1, '5': 2 })
    expect([...choppedBefore(rows, 4)].sort()).toEqual(['3', '4', '5'])
    // While week 3 is being played, team 3 is alive: it lost its lineup alerts for good before.
    expect([...choppedBefore(rows, 3)].sort()).toEqual(['4', '5'])
  })

  it('a week the league did not chop chops nobody', () => {
    const rows = season([110, 100, 90, 80], [70, 100, 90, 80], [100, 90, 50, 0])
    // Team 1 was lowest in week 2 and plays on; team 4 is the one that went.
    expect(outOf(rows, 3)).toEqual({})
    expect(outOf(rows, 4)).toEqual({ '3': 3, '4': 2 })
  })

  it('two teams that went in one week are both dated to it', () => {
    expect(outOf(season([110, 100, 90, 80, 70], [100, 90, 80, 0, 0]), 3)).toEqual({ '3': 2, '4': 1, '5': 1 })
  })

  it('the newest finished week: the lowest is out, unless it already has points this week', () => {
    const rows = season([110, 100, 90, 80], [100, 90, 80, 0], [0, 12, 0, 0])
    expect(outOf(rows, 3)).toEqual({ '3': 2, '4': 1 })
    const kept = season([110, 100, 90, 80], [100, 90, 80, 0], [0, 12, 9, 0])
    expect(outOf(kept, 3)).toEqual({ '4': 1 })
    // Chopped teams scoring this week too means the week says nothing.
    const everyone = season([110, 100, 90, 80], [100, 90, 80, 0], [0, 12, 9, 30])
    expect(outOf(everyone, 3)).toEqual({ '3': 2, '4': 1 })
  })

  it('a tie at the bottom marks nobody until the next week settles it', () => {
    const rows = season([110, 100, 80, 80], [100, 90, 85, 0])
    expect(chopTimeline(rows, 2)).toMatchObject({ chops: [], ties: [{ week: 1, rosterIds: ['3', '4'] }] })
    expect(chopTimeline(rows, 3)).toMatchObject({ chops: [{ week: 1, rosterIds: ['4'] }, { week: 2, rosterIds: ['3'] }], ties: [] })
  })

  it('chopped teams scoring in one mid-season week do not come back, and that week still chops one', () => {
    const rows = season([110, 100, 90, 80, 70, 60], [110, 100, 90, 80, 70, 0], [110, 100, 90, 60, 75, 40], [110, 100, 90, 0, 0, 0])
    expect(outOf(rows, 5)).toEqual({ '3': 4, '4': 3, '5': 2, '6': 1 })
  })

  it('a league that starts late: teams at 0 before the first full week are not out', () => {
    const rows = season([0, 0, 0, 0], [50, 40, 0, 0], [110, 100, 90, 80], [110, 100, 90, 0])
    expect(outOf(rows, 5)).toEqual({ '3': 4, '4': 3 })
  })

  it('🛑 the last team is never chopped, however many weeks are scored after the season is won', () => {
    // Sleeper scores the whole league again once it is over.
    const rows = season([110, 100, 90, 80], [100, 90, 80, 0], [100, 90, 0, 0], [70, 100, 90, 80], [60, 100, 90, 80])
    expect(outOf(rows, 6)).toEqual({ '2': 3, '3': 2, '4': 1 })
    // The Guilly tab stays on the week that decided it, with the winner on it.
    const view = buildImportedGuillyView({
      rows: rows.map((r) => ({ ...r, rosterId: String(r.rosterId), matchupId: null })),
      teams: ['1', '2', '3', '4'].map((rosterId) => ({ rosterId, name: `T${rosterId}` })),
      currentWeek: 6,
    })
    expect(view).toMatchObject({ week: 3, teamsAlive: 1, standings: [{ rosterId: '1', points: 100 }] })
  })

  it('the first week the last two are alone decides it, when nobody cleared the loser’s roster', () => {
    const rows = season([110, 100, 90, 80], [100, 90, 80, 0], [90, 100, 0, 0], [120, 100, 0, 0])
    expect(outOf(rows, 4)).toEqual({ '1': 3, '3': 2, '4': 1 })
    expect(outOf(rows, 5)).toEqual({ '1': 3, '3': 2, '4': 1 })
  })
})

describe('who won', () => {
  const teams = (...choppedAfter: Array<number | null>) => choppedAfter.map((week, i) => ({ rosterId: String(i + 1), choppedAfter: week }))

  it('Sleeper’s own chops: the one team never chopped, and the last one out is second', () => {
    expect(lastTeamStanding({ teams: teams(3, null, 1, 2), rows: [] })).toEqual({ champion: '2', runnerUp: '1' })
    // Two went in the last week: nobody is second.
    expect(lastTeamStanding({ teams: teams(2, null, 1, 2), rows: [] })).toEqual({ champion: '2', runnerUp: null })
  })

  it('a season that ended with two teams left takes Sleeper’s winner, and only if it is one of them', () => {
    expect(lastTeamStanding({ teams: teams(1, null, 2, null), rows: [], platformWinner: '4' })).toEqual({ champion: '4', runnerUp: null })
    expect(lastTeamStanding({ teams: teams(1, null, 2, null), rows: [], platformWinner: '1' })).toBeNull()
    expect(lastTeamStanding({ teams: teams(1, null, 2, null), rows: [] })).toBeNull()
  })

  it('a league chopped by hand: the scores say it', () => {
    const rows = season([110, 100, 90, 80], [100, 90, 80, 0], [90, 100, 0, 0], [120, 100, 0, 0])
    // Sleeper's winner field still names last season's, so it is not asked.
    expect(lastTeamStanding({ teams: teams(null, null, null, null), rows, platformWinner: '3' })).toEqual({ champion: '2', runnerUp: '1' })
  })

  it('a head-to-head league has no last team standing', () => {
    const rows = season([110, 100, 90, 80], [100, 90, 80, 70], [90, 100, 70, 60], [120, 100, 50, 90])
    expect(lastTeamStanding({ teams: teams(null, null, null, null), rows, platformWinner: '2' })).toBeNull()
    expect(lastTeamStanding({ teams: teams(null, null, null, null), rows: [] })).toBeNull()
  })
})
