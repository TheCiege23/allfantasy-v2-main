import { describe, expect, it } from 'vitest'

import {
  buildAdpDeltaByOverall,
  buildAdpLookup,
  buildSurvivalEstimator,
  classifyManagerTendency,
  detectPositionRun,
  formatAdpDelta,
  formatSurvival,
  pickAdpDelta,
  positionTierRemaining,
  recentPickPositions,
  summarizeDraftValue,
  survivalFromRank,
  survivalTone,
  type PulsePick,
  type PulsePoolPlayer,
} from '@/lib/draft-room/draftPulse'

function pick(overall: number, rosterId: string, playerName: string, position: string, playerId: string | null = null): PulsePick {
  return { overall, rosterId, displayName: rosterId.toUpperCase(), playerName, position, playerId }
}

const POOL: PulsePoolPlayer[] = [
  { playerId: 'p1', name: 'Nikola Jokic', position: 'C', adp: 1.2 },
  { playerId: 'p2', name: 'Jalen Brunson', position: 'PG', adp: 11 },
  { playerId: 'p3', name: 'Alperen Sengun', position: 'C', adp: 19 },
  { playerId: null, name: "De'Aaron Fox", position: 'PG', adp: 30 },
  { playerId: 'p5', name: 'Ja Morant', position: 'PG', adp: 31 },
  { playerId: 'p6', name: 'Jamal Murray', position: 'PG', adp: 33 },
  { playerId: 'p7', name: 'No Adp Guy', position: 'SF', adp: null },
]

describe('buildAdpLookup', () => {
  const lookup = buildAdpLookup(POOL)

  it('resolves by player id first', () => {
    expect(lookup({ playerId: 'p2', playerName: 'Wrong Name', position: 'SG' })).toBe(11)
  })

  it('falls back to normalized name + position', () => {
    expect(lookup({ playerId: null, playerName: 'DeAaron Fox', position: 'pg' })).toBe(30)
  })

  it('returns null for players without market ADP — never invents one', () => {
    expect(lookup({ playerId: 'p7', playerName: 'No Adp Guy', position: 'SF' })).toBeNull()
    expect(lookup({ playerId: 'zzz', playerName: 'Unknown', position: 'C' })).toBeNull()
  })
})

describe('pickAdpDelta / buildAdpDeltaByOverall', () => {
  it('is positive when a player is taken after ADP (value)', () => {
    expect(pickAdpDelta(26, 11)).toBe(15)
    expect(pickAdpDelta(11, 19)).toBe(-8)
    expect(pickAdpDelta(5, null)).toBeNull()
  })

  it('only badges picks at or beyond the threshold', () => {
    const lookup = buildAdpLookup(POOL)
    const picks = [
      pick(1, 'a', 'Nikola Jokic', 'C', 'p1'), // -0.2 → no badge
      pick(11, 'b', 'Alperen Sengun', 'C', 'p3'), // -8 → reach
      pick(26, 'c', 'Jalen Brunson', 'PG', 'p2'), // +15 → steal
      { ...pick(27, 'd', 'Ja Morant', 'PG', 'p5'), pickEditorEmpty: true }, // cleared cell
    ]
    expect(buildAdpDeltaByOverall(picks, lookup)).toEqual({ 11: -8, 26: 15 })
  })
})

describe('detectPositionRun', () => {
  it('finds a trailing same-position streak', () => {
    const picks = [pick(1, 'a', 'A', 'C'), pick(2, 'b', 'B', 'PG'), pick(3, 'c', 'C', 'PG'), pick(4, 'd', 'D', 'pg')]
    expect(detectPositionRun(picks)).toEqual({ position: 'PG', length: 3 })
  })

  it('returns null below the minimum and ignores input order', () => {
    const picks = [pick(3, 'c', 'C', 'PG'), pick(1, 'a', 'A', 'PG'), pick(2, 'b', 'B', 'C')]
    expect(detectPositionRun(picks)).toBeNull()
  })

  it('skips cleared cells instead of letting them break the run', () => {
    const picks = [
      pick(1, 'a', 'A', 'SF'),
      pick(2, 'b', 'B', 'SF'),
      { ...pick(3, 'c', '', 'C'), pickEditorEmpty: true },
      pick(4, 'd', 'D', 'SF'),
    ]
    expect(detectPositionRun(picks)).toEqual({ position: 'SF', length: 3 })
  })

  it('reports recent positions oldest first', () => {
    const picks = [pick(2, 'b', 'B', 'PG'), pick(1, 'a', 'A', 'C'), pick(3, 'c', 'C', 'SF')]
    expect(recentPickPositions(picks, 2)).toEqual(['PG', 'SF'])
  })
})

describe('positionTierRemaining', () => {
  it('lists available players at the position inside the horizon, by ADP — fallers included', () => {
    const tier = positionTierRemaining(POOL, 'PG', 22, 10)
    expect(tier.map((p) => p.name)).toEqual(['Jalen Brunson', "De'Aaron Fox", 'Ja Morant'])
  })
})

describe('summarizeDraftValue', () => {
  const lookup = buildAdpLookup(POOL)
  const picks = [
    pick(1, 'me', 'Nikola Jokic', 'C', 'p1'),
    pick(11, 'b', 'Alperen Sengun', 'C', 'p3'),
    pick(26, 'c', 'Jalen Brunson', 'PG', 'p2'),
    pick(32, 'me', 'Ja Morant', 'PG', 'p5'),
  ]

  it('totals only the viewer and finds the league extremes', () => {
    const s = summarizeDraftValue(picks, lookup, 'me')
    expect(s.viewerPicksWithAdp).toBe(2)
    expect(s.viewerTotal).toBeCloseTo(-0.2 + 1, 5)
    expect(s.biggestSteal?.playerName).toBe('Jalen Brunson')
    expect(s.biggestReach?.playerName).toBe('Alperen Sengun')
  })

  it('reports null (not zero) when the viewer has no ADP-backed picks', () => {
    expect(summarizeDraftValue(picks, lookup, 'nobody').viewerTotal).toBeNull()
    expect(summarizeDraftValue(picks, lookup, null).viewerTotal).toBeNull()
  })
})

describe('survivalFromRank', () => {
  it('early in the draft the market order nearly decides it', () => {
    const window = { startOverall: 4, picksBefore: 8 }
    expect(survivalFromRank(1, window)!).toBeLessThan(0.02)
    expect(survivalFromRank(30, window)!).toBeGreaterThan(0.98)
  })

  it('🛑 late in the draft the top player left is far from certain to go next', () => {
    expect(survivalFromRank(1, { startOverall: 4, picksBefore: 6 })!).toBeLessThan(0.05)
    expect(survivalFromRank(1, { startOverall: 120, picksBefore: 6 })!).toBeGreaterThan(0.7)
  })

  it('falls as more managers pick first, and rises down the board', () => {
    const at = (rank: number, picksBefore: number) => survivalFromRank(rank, { startOverall: 60, picksBefore })!
    expect(at(5, 4)).toBeGreaterThan(at(5, 12))
    expect(at(20, 12)).toBeGreaterThan(at(5, 12))
  })

  it('is certain when nobody picks first, and never leaves 0 to 1', () => {
    expect(survivalFromRank(1, { startOverall: 60, picksBefore: 0 })).toBe(1)
    for (const startOverall of [1, 2, 30, 300]) {
      for (const rank of [1, 2, 50, 900]) {
        const p = survivalFromRank(rank, { startOverall, picksBefore: 22 })!
        expect(p).toBeGreaterThanOrEqual(0)
        expect(p).toBeLessThanOrEqual(1)
      }
    }
  })

  it('gives no number for a bad rank', () => {
    expect(survivalFromRank(0, { startOverall: 1, picksBefore: 4 })).toBeNull()
    expect(survivalFromRank(Number.NaN, { startOverall: 1, picksBefore: 4 })).toBeNull()
  })
})

describe('buildSurvivalEstimator', () => {
  const board = (adps: (number | null)[]) => adps.map((adp) => ({ adp }))

  it('🛑 a player the room let slide is judged by who is left, not by his preseason ADP', () => {
    // Pick 100, ADP 60: by ADP alone he was "gone" 46 picks ago (under 1%). He is right there.
    const survival = buildSurvivalEstimator(board([60, 95, 101, 104, 110, 115, 120]), { startOverall: 100, picksBefore: 6 })
    expect(survival(60)!).toBeGreaterThan(0.6)
    expect(survival(60)!).toBeLessThan(survival(120)!)
  })

  it('🛑 a rookie-only draft ranks rookies against rookies', () => {
    // Overall ADPs of 40 to 200 in a draft that starts at pick 1: the first rookie will not last 11 picks.
    const survival = buildSurvivalEstimator(board([40, 62, 88, 120, 150, 171, 188, 200]), { startOverall: 1, picksBefore: 11 })
    expect(survival(40)!).toBeLessThan(0.02)
  })

  it('gives players with the same ADP the same chance, and ignores the board order', () => {
    const window = { startOverall: 30, picksBefore: 8 }
    const a = buildSurvivalEstimator(board([31, 33, 33, 40]), window)
    const b = buildSurvivalEstimator(board([40, 33, 31, 33]), window)
    expect(a(33)).toBe(b(33))
  })

  it('returns null without ADP, and unranked players do not move anyone', () => {
    const window = { startOverall: 30, picksBefore: 8 }
    const withGaps = buildSurvivalEstimator(board([null, 31, 0, 33, Number.NaN]), window)
    expect(withGaps(null)).toBeNull()
    expect(withGaps(0)).toBeNull()
    expect(withGaps(33)).toBe(buildSurvivalEstimator(board([31, 33]), window)(33))
  })
})

describe('classifyManagerTendency', () => {
  const lookup = buildAdpLookup(POOL)

  it('needs a minimum sample', () => {
    const t = classifyManagerTendency([pick(11, 'b', 'Alperen Sengun', 'C', 'p3')], 'b', lookup)
    expect(t).toEqual({ kind: 'unknown', averageDelta: null, sample: 1 })
  })

  it('separates reachers, value hunters and ADP-loyal managers', () => {
    const reacher = [pick(11, 'b', 'Alperen Sengun', 'C', 'p3'), pick(25, 'b', 'Ja Morant', 'PG', 'p5')]
    expect(classifyManagerTendency(reacher, 'b', lookup).kind).toBe('reacher')

    const hunter = [pick(26, 'c', 'Jalen Brunson', 'PG', 'p2'), pick(36, 'c', 'Jamal Murray', 'PG', 'p6')]
    expect(classifyManagerTendency(hunter, 'c', lookup).kind).toBe('value_hunter')

    const loyal = [pick(1, 'a', 'Nikola Jokic', 'C', 'p1'), pick(31, 'a', 'Ja Morant', 'PG', 'p5')]
    expect(classifyManagerTendency(loyal, 'a', lookup).kind).toBe('adp_loyal')
  })
})

describe('formatAdpDelta', () => {
  it('signs values with a typographic minus', () => {
    expect(formatAdpDelta(4.54)).toBe('+4.5')
    expect(formatAdpDelta(-3)).toBe('−3.0')
    expect(formatAdpDelta(0)).toBe('0.0')
  })
})

describe('survivalTone / formatSurvival', () => {
  it('bands an estimate into likely / coin flip / unlikely', () => {
    expect(survivalTone(0.6)).toBe('likely')
    expect(survivalTone(0.59)).toBe('coin_flip')
    expect(survivalTone(0.3)).toBe('coin_flip')
    expect(survivalTone(0.29)).toBe('unlikely')
  })

  it('never prints an estimate as a certainty', () => {
    expect(formatSurvival(0.634)).toBe('63%')
    expect(formatSurvival(0.9999)).toBe('99%')
    expect(formatSurvival(0.0001)).toBe('1%')
  })
})
