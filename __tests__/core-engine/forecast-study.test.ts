import { describe, expect, it } from 'vitest'
import { buildHistory } from '@/lib/core/forecast/history'
import { compareHistory, pooledHistory } from '@/lib/core/forecast/calibration'
import { studyPlayerWeek, type StudyPlayer } from '@/lib/core/forecast/playerStudy'
import { scoringReview } from '@/lib/core-app/commissioner/scoringReview'

const settings = {
  starter_slots: { WR: 1 },
  scoringSettings: { rules: { ppr: 1, interceptionThrown: -2 } },
  nfl_scoring_config: { rules: { reception: 0.5, interception_thrown: -1 } },
}
const row = { id: 'a/b', platform: 'manual', sport: 'NFL', leagueType: 'redraft', leagueVariant: null, settings, season: 2026 }
const sample = (id: string): StudyPlayer => ({
  id, rosterId: id, verified: true, unavailable: false, position: 'WR',
  projection: { rec: 4, rec_yd: 90, pts_ppr: 300 },
  finals: [1, 2, 3].map(week => ({ week, stats: { rec: 4, rec_yds: week * 10 } })),
})
const clean = { ...settings, scoringSettings: { rules: { ppr: 0.5, interceptionThrown: -1 } } }
const input = { rosterIds: ['a', 'b'], week: 4, season: 2026, settings: clean, players: [sample('a'), sample('b')] }

describe('private player forecasts', () => {
  it('uses actual scoring including zero, not generic projected points', () => {
    const out = studyPlayerWeek(input)!
    expect(out.teams?.[0]).toEqual({ id: 'a', mean: 11, sd: 1 })
    expect(studyPlayerWeek({ ...input, settings: { starter_slots: { WR: 1 }, sportConfig: { categoryPoints: { rec: 0 } } } })
      ?.teams?.[0].mean).toBe(9)
  })
  it('withholds all team values for conflicting scoring rules and lists both values', () => {
    const out = studyPlayerWeek({ ...input, settings })!
    expect(out.teams).toBeNull()
    expect(out.conflicts).toEqual([
      { field: 'ppr', stored: 1, effective: 0.5 },
      { field: 'interceptionThrown', stored: -2, effective: -1 },
    ])
  })
  it('excludes provider markers, duplicate weeks and current or future outcomes', () => {
    const a = sample('a')
    a.finals[2].stats = { provider_stat_row: 1 }
    a.finals.push(a.finals[1], { week: 4, stats: { rec: 9 } }, { week: 5, stats: { rec: 15 } })
    const out = studyPlayerWeek({ ...input, players: [a, sample('b')] })!
    expect(out.counts.history).toBe(1)
    expect(out.teams).toBeNull()
    expect(out.missing).toEqual(['WR'])
  })
  it('refuses duplicate identities, unknown starter slots, generic-only lines and provisional matches', () => {
    expect(studyPlayerWeek({ ...input, players: [sample('a'), sample('a')] })).toBeNull()
    expect(studyPlayerWeek({ ...input, settings: { ...clean, starter_slots: { UNKNOWN: 1 } } })).toBeNull()
    expect(studyPlayerWeek({ ...input, settings: { starter_slots: { WR: 1 } } })).toBeNull()
    const out = studyPlayerWeek({ ...input, players: [{ ...sample('a'), verified: false },
      { ...sample('b'), projection: { pts_ppr: 10 } }] })!
    expect(out.counts).toMatchObject({ identity: 1, unpriced: 1, rated: 0 })
    expect(out.teams).toBeNull()
  })
  it('maps native superflex and flex separately, omitting unavailable candidates', () => {
    expect(studyPlayerWeek({ ...input, settings: { ...clean, starter_slots: { SF: 1, FLX: 1 } },
      players: input.players.map(p => ({ ...p, unavailable: true })) })?.missing.sort()).toEqual(['FLEX', 'FLEX', 'SFLEX', 'SFLEX'])
  })
})

describe('commissioner scoring review', () => {
  it('offers one localized review action and does not change settings', () => {
    const before = JSON.stringify(row)
    const [item] = scoringReview(row, true, 'My league', 'es')
    expect(item.meta).toContain('0.5 por recepción')
    expect(item.action).toMatchObject({ external: false, href: '/core/league-settings?league=a%2Fb' })
    expect(JSON.stringify(row)).toBe(before)
    expect(scoringReview(row, true, 'My league')).toHaveLength(1)
  })
  it('excludes imported, unsupported and matching leagues and honors canonical overrides', () => {
    expect(scoringReview(row, false, 'L')).toEqual([])
    expect(scoringReview({ ...row, leagueVariant: 'survivor_guillotine' }, true, 'L')).toEqual([])
    expect(scoringReview({ ...row, sport: 'NBA' }, true, 'L')).toEqual([])
    expect(scoringReview({ ...row, settings: clean }, true, 'L')).toEqual([])
    expect(scoringReview({ ...row, settings: { ...settings, sportConfig: { categoryPoints: { rec: 1, pass_int: -2 } } } }, true, 'L')).toEqual([])
  })
})

describe('weekly calibration', () => {
  const history = { currentWeek: 4, playoffStartWeek: 5, totalWeeks: 5, medianGame: false,
    rosters: input.rosterIds.map(id => ({ id })), schedule: [1, 2, 3, 4].map(week => ({
      week, homeRosterId: 'a', awayRosterId: 'b', homeScore: week + 7, awayScore: week + 5, status: 'final',
    })) }
  const rules = { playoffTeams: 2, roundLength: 1, reseed: false }
  it('holds out the target outcome before fitting both models and excludes ties from Brier scores', () => {
    const out = compareHistory(history, rules, 401)!
    const tie = compareHistory({ ...history, schedule: history.schedule.map(g => g.week === 4 ? { ...g, homeScore: g.awayScore } : g) }, rules, 401)!
    expect(tie.current[0].probability).toBe(out.current[0].probability)
    expect(tie.pooled[0].probability).toBe(out.pooled[0].probability)
    expect(tie.pooled[0].brier).toBeNull()
    expect(out.pooled[0].probability).toBeLessThan(out.current[0].probability)
  })
  it('does not mutate raw history and refuses to grade live games', () => {
    const masked = { ...history, schedule: history.schedule.map(g => g.week === 4 ?
      { ...g, status: 'active' } : g) }
    expect(compareHistory(masked, rules, 42)).toBeNull()
    const model = buildHistory(masked, rules)!
    expect(pooledHistory(model).teams[0].weekly[0].mean).toBeCloseTo(8.2)
    expect(model.season.teams[0].weekly[0].mean).toBe(9)
  })
})
