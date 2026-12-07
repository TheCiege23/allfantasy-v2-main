import { describe, expect, it } from 'vitest'
import { buildSeasonBlueprint, defaultKbiSeasonBlueprint, defaultSeasonBlueprint, distributeSeeds } from '@/lib/tournament/seasonBlueprint'
import { defaultSeasonRules } from '@/lib/tournament/seasonRules'
import { KBI_FIELD_SIZES, kbiQualifierCut } from '@/lib/tournament/seasonKbi'
import { computeSeasonTournamentStandings } from '@/lib/tournament/seasonTournamentStandings'

describe('native KBI redraft', () => {
  it.each(KBI_FIELD_SIZES)('uses only full rooms and two draft byes for %i managers', participants => {
    const plan = buildSeasonBlueprint({ ...defaultKbiSeasonBlueprint(participants), name: 'KBI pilot' })
    expect(plan.stages.map(stage => [stage.startWeek, stage.endWeek])).toEqual([[1, 9], [11, 14], [16, 17]])
    expect(plan.stages.every(stage => stage.sizes.every(size => size === 12))).toBe(true)
    expect(plan.stages[2]?.name).toBe('Points final')
    expect(plan.stages[2]?.participants).toBe(12)
  })

  it.each([12, 24])('keeps the %i-manager opening field and seeds the second draft', participants => {
    const plan = buildSeasonBlueprint({ ...defaultKbiSeasonBlueprint(participants), name: 'Small tournament' })
    const entrants = Array.from({ length: participants }, (_, index) => ({
      id: 'manager-' + index, displayName: 'Manager ' + index, leagueId: 'room-' + Math.floor(index / 12), previousSeed: null,
    }))
    const board = computeSeasonTournamentStandings({
      stageId: 'stage', entrants, periods: [1], tiebreakers: plan.config.tiebreakers,
      results: entrants.map((entrant, index) => ({
        stageId: 'stage', leagueId: entrant.leagueId, entrantId: entrant.id, period: 1, revision: 1,
        status: 'final', points: 50 + index, wins: 1,
      })),
    })
    const { cut, bubble } = kbiQualifierCut(board, 1, participants, new Map(), false)
    expect(cut.ok).toBe(true)
    if (!cut.ok) throw new Error(cut.reason)
    expect(cut.eliminated).toEqual([])
    expect(cut.advancing.map(row => row.seed)).toEqual(Array.from({ length: participants }, (_, index) => index + 1))
    expect(bubble.size).toBe(0)
  })

  it.each([36, 240, 288])('uses the basketball calendar and full rooms for %i NBA managers', participants => {
    const plan = buildSeasonBlueprint({ ...defaultKbiSeasonBlueprint(participants, 'NBA'), name: 'NBA pilot' })
    expect(plan.stages.map(stage => [stage.startWeek, stage.endWeek])).toEqual([[1, 11], [13, 20], [22, 24]])
    expect(plan.stages[0]?.sizes).toEqual(Array(participants / 12).fill(12))
    expect(plan.stages[2]?.participants).toBe(12)
    expect(plan.config.divisions).toEqual([])
  })

  it.each([36, 144])('keeps the college football card in 12-manager rooms for %i managers', participants => {
    const config = defaultKbiSeasonBlueprint(participants, 'NCAAF')
    const rules = defaultSeasonRules('NCAAF', config.scoring)
    const plan = buildSeasonBlueprint({ ...config, name: 'College football rehearsal', rules })
    expect(plan.stages.map(stage => [stage.startWeek, stage.endWeek])).toEqual([[1, 7], [9, 10], [12, 13]])
    expect(plan.stages[0]?.sizes).toEqual(Array(participants / 12).fill(12))
    expect(plan.config.rosterSize).toBe(16)
    expect(rules.starters.reduce((total, slot) => total + slot.count, 0)).toBe(8)
    expect(rules.starters.map(slot => slot.position)).not.toContain('DST')
    expect(rules.weights).toContainEqual({ statKey: 'receptions', points: 1 })
    expect(() => buildSeasonBlueprint({ ...plan.config, participants: 156 })).toThrow()
  })

  it('freezes the soccer competition, 15-player roster and two draft weeks', () => {
    const config = defaultKbiSeasonBlueprint(36, 'SOCCER')
    const rules = defaultSeasonRules('SOCCER', config.scoring)
    const { stages } = buildSeasonBlueprint({ ...config, name: 'Soccer rehearsal', rules })
    expect(stages.map(stage => [stage.startWeek, stage.endWeek])).toEqual([[1, 11], [13, 20], [22, 26]])
    expect(stages.map(stage => stage.participants)).toEqual([36, 24, 12])
    expect(config.rosterSize).toBe(15)
    expect(rules).toMatchObject({ soccerCompetition: 'EPL', bench: 4, lineupLock: 'period_start' })
    expect(rules.starters.find(slot => slot.position === 'DEF')?.count).toBe(3)
    expect(rules.weights.map(weight => weight.statKey)).not.toContain('goal_allowed')
  })

  it('retains bracket timing and limits for old blueprints', () => {
    const legacy = defaultSeasonBlueprint('NFL')
    expect(buildSeasonBlueprint({ ...legacy, name: 'Original' }).stages.map(stage => stage.startWeek)).toEqual([1, 7, 14])
    expect(() => buildSeasonBlueprint({ ...legacy, name: 'Invalid', participants: 36 })).toThrow()
    expect(() => buildSeasonBlueprint({ ...defaultKbiSeasonBlueprint(), name: 'Invalid', trades: true })).toThrow()
  })

  it('runs both full-field cuts and starts adjudicating the final from zero points', () => {
    const plan = buildSeasonBlueprint({ ...defaultKbiSeasonBlueprint(240), name: 'Full KBI' })
    let members = Array.from({ length: 240 }, (_, index) => ({
      id: 'manager-' + index, displayName: 'Manager ' + index, leagueId: 'opening-' + Math.floor(index / 12),
      previousSeed: null as number | null,
    }))
    const division = new Map(members.map((member, index) => [member.id, index < 120 ? 'Black' : 'Gold']))
    for (const stage of plan.stages) {
      const weeks = Array.from({ length: stage.endWeek - stage.startWeek + 1 }, (_, index) => stage.startWeek + index)
      const board = computeSeasonTournamentStandings({
        stageId: String(stage.number), entrants: members, periods: weeks, compareWinRate: true,
        rankByRecord: stage.number < 3, tiebreakers: plan.config.tiebreakers, finalTieOrder: members.map(member => member.id),
        results: members.flatMap((member, index) => weeks.map(week => ({ stageId: String(stage.number),
          entrantId: member.id, leagueId: member.leagueId, period: week, revision: 1, status: 'final' as const,
          points: 90 + index % 30, against: 70 + index % 20, wins: index % 2 === 0 ? 1 as const : 0 as const,
        }))),
      })
      if (!stage.qualification) {
        expect(board.rows).toHaveLength(12)
        expect(board.rows[0]?.pointsFor).toBe(202)
        expect(board.rows[0]?.tied).toBe(false)
        break
      }
      const { cut, bubble } = kbiQualifierCut(board, stage.number, stage.qualification.advance, new Map(), true, division)
      expect(cut.ok).toBe(true)
      if (!cut.ok) throw new Error(cut.reason)
      const advancing = cut.advancing.map(entrant => entrant.entrantId)
      expect(advancing.filter(id => division.get(id) === 'Black')).toHaveLength(stage.qualification.advance / 2)
      expect(advancing.filter(id => division.get(id) === 'Gold')).toHaveLength(stage.qualification.advance / 2)
      if (stage.number === 1) {
        expect([...bubble.values()].filter(status => status.startsWith('Inside'))).toHaveLength(12)
        expect([...bubble.values()].filter(status => status.startsWith('Outside'))).toHaveLength(12)
      }
      const byId = new Map(members.map(member => [member.id, member]))
      const seed = new Map(cut.advancing.map(entrant => [entrant.entrantId, entrant.seed]))
      const next = plan.stages[stage.number]!
      const rooms = distributeSeeds(advancing, next.leagueCount)
      expect(rooms.every(room => room.length === 12)).toBe(true)
      expect(rooms.map(room => seed.get(room[0]!))).toEqual(rooms.map((_, index) => index + 1))
      members = rooms.flatMap((room, index) => room.map(id => ({ ...byId.get(id)!, leagueId: 'next-' + index, previousSeed: seed.get(id)! })))
    }
  })

  it('ranks a qualifier by record first and an equal-points final by record and points against', () => {
    const entrants = ['a', 'b', 'c'].map(id => ({ id, displayName: id, leagueId: 'room', previousSeed: null }))
    const setup = { stageId: 'stage', entrants, periods: [1], tiebreakers: ['wins', 'points_against'] as ('wins' | 'points_against')[], compareWinRate: true }
    const results = [
      { entrantId: 'a', points: 95, against: 94, wins: 1 as const },
      { entrantId: 'b', points: 100, against: 110, wins: 0 as const },
      { entrantId: 'c', points: 100, against: 103, wins: 0 as const },
    ].map(row => ({ ...row, stageId: 'stage', leagueId: 'room', period: 1, revision: 1, status: 'final' as const }))
    expect(computeSeasonTournamentStandings({ ...setup, results, rankByRecord: true }).rows.map(row => row.id)).toEqual(['a', 'b', 'c'])
    expect(computeSeasonTournamentStandings({ ...setup, results }).rows.map(row => row.id)).toEqual(['b', 'c', 'a'])
  })
})
