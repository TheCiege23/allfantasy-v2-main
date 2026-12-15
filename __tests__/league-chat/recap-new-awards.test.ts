/**
 * Four more weekly awards (2026-12-15): Tough-luck loss, Lucky win, Biggest jump, Biggest slide.
 *
 * Three layers, each held here:
 *   1. the calculation (aggregateH2HSeasons / tableMoves) — when an award exists and when it must not;
 *   2. the wording — the line the recap prints and the line the cards read back are the same line;
 *   3. the old four awards are untouched, and a week with none of the new ones prints nothing new.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/league-chat/chimmyMoments', () => ({ chimmyMomentDedupeCacheKey: () => 'k', postChimmyMoment: vi.fn() }))

import { aggregateH2HSeasons, tableMoves, type H2HGame, type H2HSeasonData } from '@/lib/league-history/sleeperH2HService'
import { nativeH2HSeasonData } from '@/lib/league-history/nativeH2HSeason'
import { ordinal, parseRecapAwards, recapMoveAwardLine, recapScoreAwardLine, recapTextWithoutAwards } from '@/lib/league-chat/recapAwards'
import { weeklyAwardLines } from '@/lib/league-chat/weeklyRecapMoment'

type WeekScores = Array<[string, number, string, number]> // [team A, A points, team B, B points]

/** A season from week-by-week results. `topHalf` is "scored above the week's median", as the syncs set it. */
function season(weeks: WeekScores[], extra: Partial<H2HSeasonData> = {}): H2HSeasonData {
  const games: H2HGame[] = []
  const weekly: H2HSeasonData['weekly'] = {}
  const managers: H2HSeasonData['managers'] = {}
  weeks.forEach((rows, i) => {
    const week = i + 1
    const scores = rows.flatMap(([, ap, , bp]) => [ap, bp]).sort((x, y) => x - y)
    const mid = scores.length % 2 === 1 ? scores[(scores.length - 1) / 2]! : (scores[scores.length / 2 - 1]! + scores[scores.length / 2]!) / 2
    for (const [a, ap, b, bp] of rows) {
      games.push({ season: '2026', week, aOwnerId: a, bOwnerId: b, aPoints: ap, bPoints: bp })
      ;(weekly[a] ??= []).push({ week, points: ap, topHalf: ap > mid })
      ;(weekly[b] ??= []).push({ week, points: bp, topHalf: bp > mid })
      managers[a] = { name: a, avatar: null, teamName: null }
      managers[b] = { name: b, avatar: null, teamName: null }
    }
  })
  return { season: '2026', games, weekly, managers, ...extra }
}

const awardsOf = (s: H2HSeasonData) => aggregateH2HSeasons([s]).latestWeekAwards!

describe('Tough-luck loss and Lucky win', () => {
  it('tough luck is the highest-scoring loser; lucky is the lowest-scoring winner', () => {
    // Scores: A 150, B 149 (loses with the 2nd best score), C 80 (wins with the 3rd best), D 70.
    const a = awardsOf(season([[['A', 150, 'B', 149], ['C', 80, 'D', 70]]]))
    expect(a.toughLuckLoss).toEqual({ ownerId: 'B', opponentOwnerId: 'A', points: 149, opponentPoints: 150, season: '2026', week: 1 })
    expect(a.luckyWin).toEqual({ ownerId: 'C', opponentOwnerId: 'D', points: 80, opponentPoints: 70, season: '2026', week: 1 })
  })

  it('🛑 no tough-luck loss when every loser scored in the bottom half: that is losing, not bad luck', () => {
    // Winners 150 and 140, losers 90 and 80. Nobody lost with a good score, nobody won with a poor one.
    const a = awardsOf(season([[['A', 150, 'B', 90], ['C', 140, 'D', 80]]]))
    expect(a.toughLuckLoss).toBeNull()
    expect(a.luckyWin).toBeNull()
  })

  it('picks the unluckiest of several: the best losing score in the top half', () => {
    const a = awardsOf(season([[['A', 160, 'B', 155], ['C', 158, 'D', 157], ['E', 60, 'F', 50]]]))
    expect(a.toughLuckLoss?.ownerId).toBe('D') // 157 beats B's 155
    expect(a.luckyWin?.ownerId).toBe('E') // 60, the only winner outside the top half
  })

  it('a tied game has no winner or loser, so it gives neither award', () => {
    // C wins with the week's best score and D loses with its worst, so the only candidates are the
    // two tied teams. Counting the tie as a win for B would make B (120, not above the median) "lucky".
    const a = awardsOf(season([[['A', 120, 'B', 120], ['C', 130, 'D', 90]]]))
    expect(a.toughLuckLoss).toBeNull()
    expect(a.luckyWin).toBeNull()
  })

  it('is about the newest week only', () => {
    const a = awardsOf(season([
      [['A', 150, 'B', 149], ['C', 80, 'D', 70]],
      [['A', 150, 'B', 90], ['C', 140, 'D', 80]],
    ]))
    expect(a.week).toBe(2)
    expect(a.toughLuckLoss).toBeNull()
  })
})

describe('Biggest jump and Biggest slide', () => {
  // Six teams. After week 1: A, C, E won (by points: A 150, C 140, E 130), then B 120, D 110, F 100.
  //   table: 1 A, 2 C, 3 E, 4 B, 5 D, 6 F
  // Week 2: F beats A big, B beats C, D beats E.
  //   1-1: A 150+60=210, C 140+70=210, E 130+80=210, B 120+140=260, D 110+150=260, F 100+200=300
  //   table: 1 F (300), 2 B (260, id before D), 3 D (260), 4 A (210, id), 5 C, 6 E
  const SIX: WeekScores[] = [
    [['A', 150, 'B', 120], ['C', 140, 'D', 110], ['E', 130, 'F', 100]],
    [['F', 200, 'A', 60], ['B', 140, 'C', 70], ['D', 150, 'E', 80]],
  ]

  it('rebuilds the table before and after the week: record first, then points', () => {
    const moves = tableMoves(season(SIX, { recordFromGames: true }), 2)
    const byTeam = Object.fromEntries(moves.map((m) => [m.ownerId, [m.fromRank, m.toRank]]))
    expect(byTeam).toEqual({ F: [6, 1], B: [4, 2], D: [5, 3], A: [1, 4], C: [2, 5], E: [3, 6] })
  })

  it('names the biggest riser and the biggest faller, with where each finished', () => {
    const a = awardsOf(season(SIX, { recordFromGames: true }))
    expect(a.biggestJump).toEqual({ ownerId: 'F', places: 5, fromRank: 6, toRank: 1, season: '2026', week: 2 })
    // A, C and E each fell 3: the slide goes to the one that finished lowest.
    expect(a.biggestSlide).toEqual({ ownerId: 'E', places: 3, fromRank: 3, toRank: 6, season: '2026', week: 2 })
  })

  it('🛑 says nothing for a league whose standings count more than these games (weekly median game)', () => {
    expect(tableMoves(season(SIX, { recordFromGames: false }), 2)).toEqual([])
    const a = awardsOf(season(SIX, { recordFromGames: false }))
    expect(a.biggestJump).toBeNull()
    expect(a.biggestSlide).toBeNull()
  })

  it('🛑 says nothing when the source does not know (an imported league, or a season cached earlier)', () => {
    expect(tableMoves(season(SIX), 2)).toEqual([])
    expect(awardsOf(season(SIX)).biggestJump).toBeNull()
  })

  it('says nothing in week 1: there is no table to have moved from', () => {
    const a = awardsOf(season([SIX[0]!], { recordFromGames: true }))
    expect(a.biggestJump).toBeNull()
    expect(a.biggestSlide).toBeNull()
  })

  it('says nothing from the first playoff week on', () => {
    expect(tableMoves(season(SIX, { recordFromGames: true, playoffWeekStart: 2 }), 2)).toEqual([])
    expect(tableMoves(season(SIX, { recordFromGames: true, playoffWeekStart: 3 }), 2).length).toBe(6)
  })

  it('says nothing for a partial week: a team that sat out would move for not playing', () => {
    const partial: WeekScores[] = [SIX[0]!, [['F', 200, 'A', 60], ['B', 140, 'C', 70]]] // D and E did not play
    expect(tableMoves(season(partial, { recordFromGames: true }), 2)).toEqual([])
  })

  it('a move of one place is not an award', () => {
    // Four teams. After week 1: 1 A, 2 C, 3 B, 4 D. Week 2 swaps the top two and the bottom two.
    const small: WeekScores[] = [
      [['A', 150, 'B', 120], ['C', 140, 'D', 110]],
      [['C', 150, 'B', 100], ['A', 120, 'D', 110]],
    ]
    const s = season(small, { recordFromGames: true })
    expect(tableMoves(s, 2).every((m) => m.places <= 1)).toBe(true)
    expect(awardsOf(s).biggestJump).toBeNull()
    expect(awardsOf(s).biggestSlide).toBeNull()
  })

  it('a native season passes the fact through, and leaves it out when not told', () => {
    const base = {
      season: 2026,
      games: [{ week: 1, homeRosterId: 'r1', awayRosterId: 'r2', homeScore: 100, awayScore: 90, status: 'final' }],
      teams: [
        { id: 'r1', teamName: 'One', ownerName: null },
        { id: 'r2', teamName: 'Two', ownerName: null },
      ],
      throughWeek: 1,
    }
    expect(nativeH2HSeasonData({ ...base, recordFromGames: true }).recordFromGames).toBe(true)
    expect(nativeH2HSeasonData({ ...base, recordFromGames: false }).recordFromGames).toBe(false)
    expect('recordFromGames' in nativeH2HSeasonData(base)).toBe(false)
  })
})

describe('the lines the recap prints for them', () => {
  it('are worded exactly like this', () => {
    expect(recapScoreAwardLine('toughLuck', 'Bench Mob', 149.26)).toBe('  💔 Tough-luck loss: Bench Mob, 149.3')
    expect(recapScoreAwardLine('luckyWin', 'Taco Tuesday', 80)).toBe('  🍀 Lucky win: Taco Tuesday, 80.0')
    expect(recapMoveAwardLine('jump', 'Bench Mob', 5, 1)).toBe('  📈 Biggest jump: Bench Mob, up 5 places to 1st')
    expect(recapMoveAwardLine('slide', 'Taco Tuesday', 3, 12)).toBe('  📉 Biggest slide: Taco Tuesday, down 3 places to 12th')
    expect(recapMoveAwardLine('jump', 'Solo', 1, 2)).toBe('  📈 Biggest jump: Solo, up 1 place to 2nd')
  })

  it('ordinals: 1st 2nd 3rd 4th 11th 12th 13th 21st 22nd 23rd', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map(ordinal)).toEqual([
      '1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th',
    ])
  })

  it('🛑 round-trip: all eight awards, written by weeklyAwardLines and read back by parseRecapAwards', () => {
    const names: Record<string, string> = { a: 'Bench Mob', b: 'Taco Tuesday', c: 'Wizards', d: 'Ghosts' }
    const lines = weeklyAwardLines(
      {
        season: '2026',
        week: 8,
        topScore: { ownerId: 'c', points: 168.12, season: '2026', week: 8 },
        lowScore: { ownerId: 'd', points: 59.3, season: '2026', week: 8 },
        narrowEscape: { winnerOwnerId: 'a', loserOwnerId: 'b', margin: 0.4, season: '2026', week: 8 },
        biggestBlowout: { winnerOwnerId: 'c', loserOwnerId: 'd', margin: 108.8, season: '2026', week: 8 },
        toughLuckLoss: { ownerId: 'b', opponentOwnerId: 'a', points: 141.9, opponentPoints: 142.3, season: '2026', week: 8 },
        luckyWin: { ownerId: 'a', opponentOwnerId: 'b', points: 88.1, opponentPoints: 80, season: '2026', week: 8 },
        biggestJump: { ownerId: 'a', places: 3, fromRank: 5, toRank: 2, season: '2026', week: 8 },
        biggestSlide: { ownerId: 'd', places: 4, fromRank: 7, toRank: 11, season: '2026', week: 8 },
      },
      (id) => names[String(id)] ?? 'Manager',
    )
    expect(lines.slice(6)).toEqual([
      '  💔 Tough-luck loss: Taco Tuesday, 141.9',
      '  🍀 Lucky win: Bench Mob, 88.1',
      '  📈 Biggest jump: Bench Mob, up 3 places to 2nd',
      '  📉 Biggest slide: Ghosts, down 4 places to 11th',
    ])
    const read = parseRecapAwards(lines.join('\n'))
    expect(read.map((a) => a.kind)).toEqual(['boom', 'bust', 'escape', 'hammer', 'toughLuck', 'luckyWin', 'jump', 'slide'])
    expect(read.slice(4)).toEqual([
      { kind: 'toughLuck', emoji: '💔', label: 'Tough-luck loss', name: 'Taco Tuesday', opponent: null, value: 141.9, unit: 'pts' },
      { kind: 'luckyWin', emoji: '🍀', label: 'Lucky win', name: 'Bench Mob', opponent: null, value: 88.1, unit: 'pts' },
      { kind: 'jump', emoji: '📈', label: 'Biggest jump', name: 'Bench Mob', opponent: null, value: 3, unit: 'places', toRank: 2 },
      { kind: 'slide', emoji: '📉', label: 'Biggest slide', name: 'Ghosts', opponent: null, value: 4, unit: 'places', toRank: 11 },
    ])
  })

  it('🛑 a week with none of the new awards prints exactly the old four lines', () => {
    const lines = weeklyAwardLines(
      {
        season: '2026',
        week: 8,
        topScore: { ownerId: 'c', points: 168.12, season: '2026', week: 8 },
        lowScore: { ownerId: 'd', points: 59.3, season: '2026', week: 8 },
        narrowEscape: { winnerOwnerId: 'a', loserOwnerId: 'b', margin: 0.4, season: '2026', week: 8 },
        biggestBlowout: { winnerOwnerId: 'c', loserOwnerId: 'd', margin: 108.8, season: '2026', week: 8 },
        toughLuckLoss: null,
        luckyWin: null,
        biggestJump: null,
      },
      (id) => String(id),
    )
    expect(lines).toEqual([
      '',
      '🏆 Weekly awards',
      '  🚀 Boom of the week: c, 168.1',
      '  🥀 Bust of the week: d, 59.3',
      '  😅 Narrow escape: a over b by 0.4',
      '  🔨 Hammer of the week: c over d by 108.8',
    ])
  })

  it('a team name with a comma in it still reads back whole', () => {
    const [award] = parseRecapAwards(recapMoveAwardLine('jump', 'Run, Forrest, Run', 2, 3))
    expect(award).toMatchObject({ name: 'Run, Forrest, Run', value: 2, toRank: 3 })
  })

  it('🛑 a reworded move line is not read as an award: nothing is guessed', () => {
    expect(parseRecapAwards('  📈 Biggest jump: Bench Mob, down 3 places to 2nd')).toEqual([]) // a jump cannot go down
    expect(parseRecapAwards('  📉 Biggest slide: Bench Mob, up 3 places to 2nd')).toEqual([])
    expect(parseRecapAwards('  📈 Biggest jump: Bench Mob, up a lot')).toEqual([])
    expect(parseRecapAwards('  📈 Biggest jump: Bench Mob, up 0 places to 2nd')).toEqual([])
    expect(parseRecapAwards('  💔 Tough-luck loss: Bench Mob')).toEqual([])
  })

  it('the text under the cards drops the new lines too, and keeps one it could not read', () => {
    const recap = [
      '📺 Week 8 recap',
      '',
      '🏆 Weekly awards',
      '  💔 Tough-luck loss: Taco Tuesday, 141.9',
      '  📈 Biggest jump: Bench Mob, up 3 places to 2nd',
      '  📉 Biggest slide: Ghosts fell a long way',
      '',
      '🎙 My call',
    ].join('\n')
    const out = recapTextWithoutAwards(recap)
    expect(out).not.toContain('Tough-luck loss')
    expect(out).not.toContain('Biggest jump')
    expect(out).toContain('  📉 Biggest slide: Ghosts fell a long way')
    expect(out).toContain('🏆 Weekly awards')
  })
})
