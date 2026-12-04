/**
 * "What you need tonight" (lib/guillotine/tonightNeed.ts): the game-night line for a daily-lineup Guilly league,
 * built on the survival board's own `need` plus tonight's slice of the viewer's outlook.
 */
import { describe, expect, it } from 'vitest'
import { buildTonightNeed, isGameNight, tonightNeedFromSummary, tonightNeedText, type TonightSummary } from '@/lib/guillotine/tonightNeed'
import { periodStarterGames, teamOutlook, type TeamOutlook } from '@/lib/guillotine/survivalOutlook'

const NAMES: Record<string, string> = { a: 'Alpha', me: 'Mine', b: 'Bravo', z: 'Zulu' }

/** A team's outlook with tonight counted: `rem` for the week, `tn` players tonight projected `tp`. */
const o = (rem: number, tn = 0, tp = 0): TeamOutlook => ({
  playersLeft: Math.max(tn, 3),
  starters: 9,
  gamesLeft: 6,
  remainingProjection: rem,
  partial: false,
  playersTonight: tn,
  gamesTonight: tn,
  tonightProjection: tn ? tp : 0,
})

/** Live mid-week: scores in, Zulu lowest (chop zone), the line at 60. */
function summary(scores: Record<string, number>, outlook: Record<string, TeamOutlook>, over: Partial<TonightSummary> = {}): TonightSummary {
  const low = Math.min(...Object.values(scores))
  const lowest = Object.keys(scores).find((id) => scores[id] === low)!
  return {
    weekOrPeriod: 7,
    myRosterId: 'me',
    dangerTiers: Object.entries(scores).map(([rosterId, s]) => ({
      rosterId,
      displayName: NAMES[rosterId],
      tier: rosterId === lowest ? 'chop_zone' : 'safe',
      pointsFromChopZone: Math.round((s - low) * 10) / 10,
    })),
    chopWatch: { week: 7, chopCount: 1, chopLine: low },
    outlook,
    calendarWeek: 7,
    home: { scores },
    config: { eliminationStartWeek: 1, teamsPerChop: 1, dailyLineups: true, dailyGames: true },
    ...over,
  }
}

const scores = { a: 100, me: 80, b: 70, z: 60 }

describe('tonightNeedFromSummary', () => {
  it('🛑 needs points and is on pace: the line is the lowest projected rival, tonight is the viewer\'s own slice', () => {
    // Finishes: Alpha 120, Mine 110, Bravo 95, Zulu 100 → the line is Bravo's 95; Mine needs 15, projected to add 30.
    const n = tonightNeedFromSummary(summary(scores, { a: o(20, 1, 8), me: o(30, 2, 21), b: o(25), z: o(40, 3, 30) }))
    expect(n).toMatchObject({ state: 'on_pace', cutLine: 95, current: 80, required: 15, projectedAdd: 30, margin: 15, playersTonight: 2, tonightProjection: 21 })
    expect(n?.chasing).toEqual({ rosterId: 'b', name: 'Bravo', projectedFinish: 95 })
    const t = tonightNeedText(n!)
    expect(t.headline).toBe('You need 15.0 more — 2 players left tonight (proj 21.0)')
    expect(t.detail).toBe('Projected to clear the line by 15.0. Bravo sets it at 95.0 projected.')
  })

  it('behind: says how far below the projected line and who is being chased', () => {
    const n = tonightNeedFromSummary(summary(scores, { a: o(20), me: o(10, 1, 6), b: o(25, 2, 12), z: o(40) }))
    expect(n?.state).toBe('behind')
    expect(tonightNeedText(n!).detail).toBe('Projected 5.0 below the line — chasing Bravo (proj 95.0).')
    expect(tonightNeedText(n!).headline).toBe('You need 15.0 more — 1 player left tonight (proj 6.0)')
  })

  it('in the chop zone now: the detail leads with the live distance to the line', () => {
    const s = { a: 100, me: 50, b: 70, z: 60 }
    const n = tonightNeedFromSummary(summary(s, { a: o(20), me: o(10, 1, 6), b: o(25, 2, 12), z: o(40) }))
    expect(n?.belowNow).toBe(10)
    expect(tonightNeedText(n!).detail).toMatch(/^10\.0 below the chop line right now\. Projected/)
  })

  it('safe: already past every finish the chop can take, "unless" names the rival at the line', () => {
    const s = { a: 100, me: 130, b: 70, z: 60 }
    const n = tonightNeedFromSummary(summary(s, { a: o(20), me: o(30, 2, 21), b: o(25, 1, 9), z: o(40) }))
    expect(n?.state).toBe('safe')
    expect(n?.margin).toBe(65)
    expect(tonightNeedText(n!).headline).toBe('Safe by 65.0 unless Bravo beats their projection by that much')
    expect(tonightNeedText(n!).detail).toBe('The chop line projects to 95.0; you have 130.0. 2 players left tonight (proj 21.0).')
  })

  it('nobody of mine tonight, games later this week: says so instead of "0 players"', () => {
    const n = tonightNeedFromSummary(summary(scores, { a: o(20, 1, 8), me: o(30, 0), b: o(25), z: o(40) }))
    expect(tonightNeedText(n!).headline).toBe('You need 15.0 more — nobody plays tonight; 3 players left this week (proj 30.0)')
  })

  it('an immune rival never sets the line', () => {
    const base = summary(scores, { a: o(20, 1, 8), me: o(30, 2, 21), b: o(25), z: o(40) })
    base.dangerTiers = base.dangerTiers!.map((t) => (t.rosterId === 'b' ? { ...t, immune: true } : t))
    // Without Bravo the lowest projected rival is Zulu at 100.
    expect(tonightNeedFromSummary(base)?.chasing?.name).toBe('Zulu')
  })

  it('Spanish copy', () => {
    const n = tonightNeedFromSummary(summary(scores, { a: o(20, 1, 8), me: o(30, 2, 21), b: o(25), z: o(40) }))!
    const t = tonightNeedText(n, 'es')
    expect(t.title).toBe('Lo que necesitas esta noche')
    expect(t.headline).toBe('Necesitas 15.0 más — 2 jugadores por jugar esta noche (proy. 21.0)')
  })

  it('says nothing when it cannot be said honestly', () => {
    const outlook = { a: o(20, 1, 8), me: o(30, 2, 21), b: o(25), z: o(40) }
    // A weekly-lineup league.
    expect(tonightNeedFromSummary(summary(scores, outlook, { config: { eliminationStartWeek: 1, dailyLineups: false } }))).toBeNull()
    // No games tonight for anyone.
    expect(tonightNeedFromSummary(summary(scores, { a: o(20), me: o(30), b: o(25), z: o(40) }))).toBeNull()
    // A roto chop.
    expect(tonightNeedFromSummary(summary(scores, outlook, { config: { eliminationStartWeek: 1, dailyLineups: true, chopScoring: 'roto' } }))).toBeNull()
    // A no-chop week.
    expect(tonightNeedFromSummary(summary(scores, outlook, { chopWatch: { week: 7, chopCount: 0, chopLine: null } }))).toBeNull()
    // A team with no projection: the line cannot be drawn.
    expect(tonightNeedFromSummary(summary(scores, { ...outlook, b: { ...o(25), remainingProjection: null } }))).toBeNull()
    // A viewer with no team.
    expect(tonightNeedFromSummary(summary(scores, outlook, { myRosterId: null }))).toBeNull()
    // An outlook loaded without tonight (no tonight fields on the viewer).
    const plain = { ...outlook, me: { playersLeft: 3, starters: 9, gamesLeft: 6, remainingProjection: 30, partial: false } }
    expect(tonightNeedFromSummary(summary(scores, plain))).toBeNull()
  })

  it('buildTonightNeed is null without a board', () => {
    expect(buildTonightNeed(null, o(1, 1, 1), { gameDay: true })).toBeNull()
    expect(isGameNight(null)).toBe(false)
    expect(isGameNight({ x: o(1, 1, 1) })).toBe(true)
  })
})

describe('survivalOutlook: tonight', () => {
  it('counts starters and games tonight and prorates their projection per game', () => {
    const out = teamOutlook([
      // 4 games this week projected 40 (10 a game): 3 left, 1 tonight.
      { weekProjection: 40, gamesThisWeek: 4, gamesLeft: 3, gamesLeftToday: 1 },
      // A doubleheader tonight: 2 of 2 left, projected 12 for 6 games.
      { weekProjection: 12, gamesThisWeek: 6, gamesLeft: 2, gamesLeftToday: 2 },
      // Done for the week.
      { weekProjection: 30, gamesThisWeek: 3, gamesLeft: 0, gamesLeftToday: 0 },
      // Plays later in the week only.
      { weekProjection: 20, gamesThisWeek: 2, gamesLeft: 2, gamesLeftToday: 0 },
    ])
    expect(out).toMatchObject({ playersLeft: 3, playersTonight: 2, gamesTonight: 3, tonightProjection: 14 })
  })

  it('an unprojected starter tonight leaves tonight unknown only when nobody else is projected', () => {
    expect(teamOutlook([{ weekProjection: null, gamesThisWeek: 3, gamesLeft: 2, gamesLeftToday: 1 }]).tonightProjection).toBeNull()
  })

  it('without tonight counted, the shape is exactly the old one', () => {
    const out = teamOutlook([{ weekProjection: 40, gamesThisWeek: 4, gamesLeft: 3 }])
    expect(out).toEqual({ playersLeft: 1, starters: 1, gamesLeft: 3, remainingProjection: 30, partial: false })
  })

  it('periodStarterGames carries tonight across the period, and only when counted', () => {
    expect(periodStarterGames([{ projection: 30, games: 3, left: 1, leftToday: 1 }, { projection: null, games: 3, left: 3, leftToday: 0 }])).toEqual({
      weekProjection: 60,
      gamesThisWeek: 6,
      gamesLeft: 4,
      gamesLeftToday: 1,
    })
    expect(periodStarterGames([{ projection: 30, games: 3, left: 1 }])).not.toHaveProperty('gamesLeftToday')
  })
})
