/**
 * King of the Hill, the pure half: who wears the crown after a week, and which players a dethroned
 * King loses (lib/king-of-the-hill/crown.ts), plus the rules reader (lib/king-of-the-hill/rules.ts).
 */
import { describe, expect, it } from 'vitest'
import { decideCrownWeek, kothPositionGroup, selectCrownDrops, topScorer, type KothWeekTeam } from '@/lib/king-of-the-hill/crown'
import {
  KOTH_DEFAULT_RULES,
  isKingOfTheHillLeague,
  isKothCrownBonus,
  kingOfTheHillRuleLines,
  kothBaseFromSetup,
  kothBonusFor,
  kothDropsApply,
  readKingOfTheHillRules,
} from '@/lib/king-of-the-hill/rules'

/** A week of head-to-head games from `[home, homeScore, away, awayScore]` rows (`away` null = bye). */
function week(games: Array<[string, number, string | null, number | null]>, extra: Partial<Record<string, Partial<KothWeekTeam>>> = {}): KothWeekTeam[] {
  const teams: KothWeekTeam[] = []
  for (const [home, homeScore, away, awayScore] of games) {
    teams.push({ rosterId: home, score: homeScore, opponentRosterId: away, opponentScore: awayScore, ...extra[home] })
    if (away != null && awayScore != null) teams.push({ rosterId: away, score: awayScore, opponentRosterId: home, opponentScore: homeScore, ...extra[away] })
  }
  return teams
}

describe('King of the Hill: the first crown', () => {
  it('goes to week 1’s highest scorer, in either mode', () => {
    const teams = week([['a', 101, 'b', 120], ['c', 131.5, 'd', 90]])
    for (const mode of ['matchup', 'top_score'] as const) {
      const d = decideCrownWeek({ mode, king: null, teams })
      expect(d).toMatchObject({ outcome: 'first_crown', kingBefore: null, kingAfter: 'c', topScore: 131.5, topScorer: 'c', tiebreak: false })
    }
  })

  it('counts the team on a bye: its score can take the crown', () => {
    const d = decideCrownWeek({ mode: 'matchup', king: null, teams: week([['a', 101, 'b', 120], ['bye', 140, null, null]]) })
    expect(d.kingAfter).toBe('bye')
  })

  it('settles a tie for the top score by the season so far, then wins, then roster id', () => {
    const tied = week([['a', 120, 'b', 120], ['c', 120, 'd', 90]])
    expect(decideCrownWeek({ mode: 'matchup', king: null, teams: tied })).toMatchObject({ kingAfter: 'a', tiebreak: true })
    const bySeason = week([['a', 120, 'b', 120], ['c', 120, 'd', 90]], { b: { seasonPoints: 500 }, a: { seasonPoints: 400 }, c: { seasonPoints: 450 } })
    expect(decideCrownWeek({ mode: 'matchup', king: null, teams: bySeason }).kingAfter).toBe('b')
    const byWins = week([['a', 120, 'b', 120]], { a: { seasonPoints: 400, wins: 1 }, b: { seasonPoints: 400, wins: 3 } })
    expect(decideCrownWeek({ mode: 'matchup', king: null, teams: byWins }).kingAfter).toBe('b')
  })

  it('makes no decision for a week nobody scored', () => {
    expect(decideCrownWeek({ mode: 'matchup', king: 'a', teams: [] })).toMatchObject({ outcome: 'no_decision', kingAfter: 'a' })
    expect(topScorer([])).toBeNull()
  })
})

describe('King of the Hill: defending in matchup mode', () => {
  it('keeps the crown on a win, even when another team scored more', () => {
    const d = decideCrownWeek({ mode: 'matchup', king: 'a', teams: week([['a', 110, 'b', 100], ['c', 150, 'd', 90]]) })
    expect(d).toMatchObject({ outcome: 'defended', reason: 'won_matchup', kingAfter: 'a', kingScore: 110, topScorer: 'c' })
  })

  it('keeps the crown on a tied matchup: a challenger has to beat the King', () => {
    const d = decideCrownWeek({ mode: 'matchup', king: 'a', teams: week([['a', 110, 'b', 110]]) })
    expect(d).toMatchObject({ outcome: 'defended', reason: 'tied_matchup', kingAfter: 'a' })
  })

  it('keeps the crown on a bye', () => {
    const d = decideCrownWeek({ mode: 'matchup', king: 'a', teams: week([['a', 60, null, null], ['c', 150, 'd', 90]]) })
    expect(d).toMatchObject({ outcome: 'defended', reason: 'bye', kingAfter: 'a' })
  })

  it('loses the crown on a loss, and the week’s highest scorer takes it — not necessarily the team that beat him', () => {
    const d = decideCrownWeek({ mode: 'matchup', king: 'a', teams: week([['a', 110, 'b', 115], ['c', 150, 'd', 90]]) })
    expect(d).toMatchObject({ outcome: 'dethroned', reason: 'lost_matchup', kingBefore: 'a', kingAfter: 'c', beatenBy: 'b', topScore: 150 })
  })

  it('never hands the crown straight back to the King who just lost it', () => {
    // A playoff game the King lost on the tiebreak while scoring the most.
    const teams = week([['a', 120, 'b', 120]], { a: { result: 'loss' }, b: { result: 'win' } })
    const d = decideCrownWeek({ mode: 'matchup', king: 'a', teams })
    expect(d).toMatchObject({ outcome: 'dethroned', kingAfter: 'b', beatenBy: 'b' })
  })

  it('reads a playoff result over the two scores', () => {
    const teams = week([['a', 99, 'b', 99]], { a: { result: 'win' }, b: { result: 'loss' } })
    expect(decideCrownWeek({ mode: 'matchup', king: 'a', teams })).toMatchObject({ outcome: 'defended', reason: 'won_matchup' })
  })
})

describe('King of the Hill: defending in top-score mode', () => {
  it('keeps the crown only as the week’s highest scorer', () => {
    const d = decideCrownWeek({ mode: 'top_score', king: 'a', teams: week([['a', 151, 'b', 100], ['c', 150, 'd', 90]]) })
    expect(d).toMatchObject({ outcome: 'defended', reason: 'top_score', kingAfter: 'a' })
  })

  it('loses the crown when anyone outscores him, even after winning his own matchup', () => {
    const d = decideCrownWeek({ mode: 'top_score', king: 'a', teams: week([['a', 110, 'b', 100], ['c', 150, 'd', 90]]) })
    expect(d).toMatchObject({ outcome: 'dethroned', reason: 'outscored', kingAfter: 'c', beatenBy: 'c' })
  })

  it('keeps the crown on a tie for the top score', () => {
    const d = decideCrownWeek({ mode: 'top_score', king: 'a', teams: week([['a', 150, 'b', 100], ['c', 150, 'd', 90]]) })
    expect(d).toMatchObject({ outcome: 'defended', reason: 'tied_top_score', kingAfter: 'a' })
  })

  it('still has to outscore the league on a bye', () => {
    const d = decideCrownWeek({ mode: 'top_score', king: 'a', teams: week([['a', 60, null, null], ['c', 150, 'd', 90]]) })
    expect(d).toMatchObject({ outcome: 'dethroned', kingAfter: 'c' })
  })
})

describe('King of the Hill: the playoffs', () => {
  it('keeps the crown through a playoff bye', () => {
    const d = decideCrownWeek({ mode: 'top_score', king: 'a', kingIdle: true, teams: week([['c', 150, 'd', 90]]) })
    expect(d).toMatchObject({ outcome: 'defended', reason: 'bye', kingAfter: 'a' })
  })

  it('frees the crown when the King is not playing: the round’s top scorer takes it', () => {
    const d = decideCrownWeek({ mode: 'matchup', king: 'a', teams: week([['c', 150, 'd', 90], ['e', 160, 'f', 155]]) })
    expect(d).toMatchObject({ outcome: 'vacated', reason: 'not_playing', kingBefore: 'a', kingAfter: 'e' })
  })

  it('crowns only a team that advanced: a knocked-out team cannot take the crown on its way out', () => {
    // `c` scored the most but lost a best-of series; `d` and `e` advanced.
    const teams = week([['c', 150, 'd', 149], ['e', 120, 'f', 100]], { c: { result: 'loss' }, d: { result: 'win' }, e: { result: 'win' }, f: { result: 'loss' } })
    const vacant = decideCrownWeek({ mode: 'matchup', king: 'a', teams, successors: ['d', 'e'] })
    expect(vacant).toMatchObject({ outcome: 'vacated', kingAfter: 'd', topScore: 149 })
    const dethroned = decideCrownWeek({ mode: 'matchup', king: 'f', teams, successors: ['d', 'e'] })
    expect(dethroned).toMatchObject({ outcome: 'dethroned', kingAfter: 'd', beatenBy: 'e' })
  })

  it('takes the crown from a King knocked out in top-score mode, even as the round’s top scorer', () => {
    const teams = week([['a', 160, 'b', 150], ['e', 120, 'f', 100]], { a: { result: 'loss' }, b: { result: 'win' }, e: { result: 'win' }, f: { result: 'loss' } })
    const d = decideCrownWeek({ mode: 'top_score', king: 'a', teams, successors: ['b', 'e'] })
    expect(d).toMatchObject({ outcome: 'dethroned', reason: 'lost_matchup', kingAfter: 'b', beatenBy: 'b' })
  })

  it('leaves the champion wearing the crown after the final, in both modes and from every start', () => {
    // The final (`a` beats `b`) and the third-place game (`c` and `d`), which is not on the title path.
    const final = week([['a', 130, 'b', 120]], { a: { result: 'win' }, b: { result: 'loss' } })
    for (const mode of ['matchup', 'top_score'] as const) {
      for (const king of ['a', 'b', 'c', null]) {
        const d = decideCrownWeek({ mode, king, teams: final, successors: ['a'] })
        expect(d.kingAfter, `${mode} / king ${king}`).toBe('a')
      }
    }
  })

  it('keeps the crown where it is when nobody allowed to take it played', () => {
    const d = decideCrownWeek({ mode: 'matchup', king: 'a', teams: week([['c', 150, 'd', 90]]), successors: [] })
    expect(d).toMatchObject({ outcome: 'no_decision', kingAfter: 'a' })
  })
})

describe('King of the Hill: the players a dethroned King loses', () => {
  const roster = [
    { playerId: 'qb1', playerName: 'Quinn', position: 'QB', points: 31, isStarter: true },
    { playerId: 'wr1', playerName: 'Wes', position: 'WR', points: 28, isStarter: true },
    { playerId: 'wr2', playerName: 'Wyatt', position: 'WR', points: 27, isStarter: true },
    { playerId: 'wr3', playerName: 'Walt', position: 'WR', points: 26, isStarter: false },
    { playerId: 'rb1', playerName: 'Ray', position: 'RB', points: 12, isStarter: true },
    { playerId: 'te1', playerName: 'Ted', position: 'TE', points: 4, isStarter: true },
  ]

  it('takes the top scorers, never two from the same position', () => {
    // The plain top three would be QB, WR, WR. The second WR is skipped for the RB.
    expect(selectCrownDrops(roster, 3, 'NFL').map((p) => p.playerId)).toEqual(['qb1', 'wr1', 'rb1'])
  })

  it('counts the bench: a benched player who went off can be one of them', () => {
    const bench = [...roster, { playerId: 'k1', playerName: 'Kit', position: 'K', points: 40, isStarter: false }]
    expect(selectCrownDrops(bench, 3, 'NFL').map((p) => p.playerId)).toEqual(['k1', 'qb1', 'wr1'])
  })

  it('takes fewer players rather than a second from one position', () => {
    const twoPositions = roster.filter((p) => p.position === 'WR' || p.position === 'QB')
    expect(selectCrownDrops(twoPositions, 3, 'NFL').map((p) => p.playerId)).toEqual(['qb1', 'wr1'])
  })

  it('never drops a player who scored nothing', () => {
    const quiet = [
      { playerId: 'qb1', playerName: 'Quinn', position: 'QB', points: 20 },
      { playerId: 'rb1', playerName: 'Ray', position: 'RB', points: 0 },
      { playerId: 'te1', playerName: 'Ted', position: 'TE', points: -2 },
    ]
    expect(selectCrownDrops(quiet, 3, 'NFL').map((p) => p.playerId)).toEqual(['qb1'])
  })

  it('honours the league’s drop count, and 0 turns the penalty off', () => {
    expect(selectCrownDrops(roster, 1, 'NFL').map((p) => p.playerId)).toEqual(['qb1'])
    expect(selectCrownDrops(roster, 2, 'NFL').map((p) => p.playerId)).toEqual(['qb1', 'wr1'])
    expect(selectCrownDrops(roster, 0, 'NFL')).toEqual([])
  })

  it('breaks a tie in points by starter, then name', () => {
    const tied = [
      { playerId: 'b', playerName: 'Bench Guy', position: 'RB', points: 20, isStarter: false },
      { playerId: 's', playerName: 'Starter Guy', position: 'WR', points: 20, isStarter: true },
      { playerId: 'a', playerName: 'Aaron', position: 'TE', points: 20, isStarter: false },
    ]
    expect(selectCrownDrops(tied, 2, 'NFL').map((p) => p.playerId)).toEqual(['s', 'a'])
  })

  it('reads one position per sport however a feed spells it', () => {
    expect(kothPositionGroup('NFL', 'D/ST')).toBe('DEF')
    expect(kothPositionGroup('NFL', 'DST')).toBe('DEF')
    expect(kothPositionGroup('NFL', 'PK')).toBe('K')
    expect(kothPositionGroup('SOCCER', 'DF')).toBe('DEF')
    expect(kothPositionGroup('SOCCER', 'GKP')).toBe('GK')
    expect(kothPositionGroup('SOCCER', 'FW')).toBe('FWD')
    expect(kothPositionGroup('MLB', 'CF')).toBe('OF')
    expect(kothPositionGroup('NBA', 'PG/SG')).toBe('PG')
    expect(kothPositionGroup('NHL', 'lw')).toBe('LW')
    expect(kothPositionGroup('NCAAB', '')).toBe('UNKNOWN')
  })

  it('spreads the drops across positions in every sport', () => {
    const cases: Array<[string, string[]]> = [
      ['NBA', ['PG', 'PG', 'SG', 'SF', 'C']],
      ['NHL', ['C', 'C', 'LW', 'D', 'G']],
      ['MLB', ['SP', 'SP', 'OF', 'LF', '1B']],
      ['NCAAB', ['G', 'G', 'F', 'F', 'C']],
      ['NCAAF', ['QB', 'QB', 'RB', 'WR', 'K']],
      ['SOCCER', ['FWD', 'FW', 'MID', 'DEF', 'GK']],
    ]
    for (const [sport, positions] of cases) {
      const players = positions.map((position, i) => ({ playerId: `p${i}`, playerName: `P${i}`, position, points: 50 - i }))
      const drops = selectCrownDrops(players, 3, sport)
      expect(drops, sport).toHaveLength(3)
      expect(new Set(drops.map((p) => kothPositionGroup(sport, p.position))).size, sport).toBe(3)
      // The top scorer always goes; the second player at his position never does.
      expect(drops[0]!.playerId, sport).toBe('p0')
      expect(drops.map((p) => p.playerId), sport).not.toContain('p1')
    }
  })
})

describe('King of the Hill: the rules a league plays by', () => {
  it('defaults to +10, the 1v1 matchup, three drops, and no drops in the playoffs', () => {
    expect(readKingOfTheHillRules(null)).toEqual(KOTH_DEFAULT_RULES)
    expect(KOTH_DEFAULT_RULES).toMatchObject({ crownBonus: 10, crownMode: 'matchup', dropCount: 3, playoffDrops: false, playoffBonus: true, baseFormat: 'redraft', bestBall: false })
  })

  it('reads creation’s copy with the commissioner’s edits on top', () => {
    const settings = {
      conceptSetup: { kingOfTheHill: { baseFormat: 'keeper', crownBonus: 10, crownMode: 'matchup' } },
      conceptRules: { extensions: { kingOfTheHill: { crownBonus: 7.5, crownMode: 'top_score', playoffDrops: true, dropCount: 2 } } },
    }
    expect(readKingOfTheHillRules(settings)).toEqual({
      baseFormat: 'keeper', crownBonus: 7.5, crownMode: 'top_score', dropCount: 2, playoffBonus: true, playoffDrops: true, bestBall: false,
    })
  })

  it('never lets a later edit move the base format', () => {
    const settings = {
      conceptSetup: { kingOfTheHill: { baseFormat: 'keeper' } },
      conceptRules: { extensions: { kingOfTheHill: { baseFormat: 'redraft' } } },
    }
    expect(readKingOfTheHillRules(settings).baseFormat).toBe('keeper')
  })

  it('clamps anything out of range instead of trusting it', () => {
    const read = (kingOfTheHill: Record<string, unknown>) => readKingOfTheHillRules({ conceptSetup: { kingOfTheHill } })
    expect(read({ crownBonus: 9999 }).crownBonus).toBe(100)
    expect(read({ crownBonus: -4 }).crownBonus).toBe(0)
    expect(read({ crownBonus: 'abc' }).crownBonus).toBe(10)
    expect(read({ crownBonus: '12.5' }).crownBonus).toBe(12.5)
    expect(read({ dropCount: 9 }).dropCount).toBe(3)
    expect(read({ dropCount: -1 }).dropCount).toBe(0)
    expect(read({ crownMode: 'coin_flip' }).crownMode).toBe('matchup')
    expect(read({ baseFormat: 'dynasty' }).baseFormat).toBe('redraft')
    expect(isKothCrownBonus(10)).toBe(true)
    expect(isKothCrownBonus(10.555)).toBe(false)
    expect(isKothCrownBonus(100)).toBe(true)
    expect(isKothCrownBonus(101)).toBe(false)
  })

  it('knows a King of the Hill league by its variant, its type or its confirmed concept', () => {
    expect(isKingOfTheHillLeague({ leagueType: 'redraft', leagueVariant: 'king_of_the_hill' })).toBe(true)
    expect(isKingOfTheHillLeague({ leagueType: 'keeper', leagueVariant: 'KING_OF_THE_HILL' })).toBe(true)
    expect(isKingOfTheHillLeague({ leagueType: 'redraft', leagueVariant: 'koth' })).toBe(true)
    expect(isKingOfTheHillLeague({ leagueType: 'king_of_the_hill', leagueVariant: null })).toBe(true)
    expect(isKingOfTheHillLeague({ leagueType: 'redraft', settings: { conceptRules: { concept: 'king_of_the_hill' } } })).toBe(true)
    expect(isKingOfTheHillLeague({ leagueType: 'redraft', leagueVariant: null })).toBe(false)
    expect(isKingOfTheHillLeague({ leagueType: 'redraft', leagueVariant: 'pirate' })).toBe(false)
    expect(isKingOfTheHillLeague(null)).toBe(false)
  })

  it('does not enrol an old alias-only redraft league that has no rules saved', () => {
    const aliasOnly = { leagueType: 'redraft', leagueVariant: null, settings: { conceptRules: { concept: 'redraft', aliasTags: ['king_of_the_hill'] } } }
    expect(isKingOfTheHillLeague(aliasOnly)).toBe(false)
    const withRules = { ...aliasOnly, settings: { ...aliasOnly.settings, conceptSetup: { kingOfTheHill: { baseFormat: 'redraft' } } } }
    expect(isKingOfTheHillLeague(withRules)).toBe(true)
  })

  it('reads the base format a create request asks for', () => {
    expect(kothBaseFromSetup({ kingOfTheHill: { baseFormat: 'keeper' } })).toBe('keeper')
    expect(kothBaseFromSetup({ kingOfTheHill: { baseFormat: 'best_ball' } })).toBe('redraft')
    expect(kothBaseFromSetup(null)).toBe('redraft')
  })

  it('stops the drops in the playoffs unless the commissioner turns them on', () => {
    expect(kothDropsApply(false, KOTH_DEFAULT_RULES)).toBe(true)
    expect(kothDropsApply(true, KOTH_DEFAULT_RULES)).toBe(false)
    expect(kothDropsApply(true, { ...KOTH_DEFAULT_RULES, playoffDrops: true })).toBe(true)
    expect(kothDropsApply(false, { ...KOTH_DEFAULT_RULES, dropCount: 0 })).toBe(false)
    expect(kothBonusFor(false, KOTH_DEFAULT_RULES)).toBe(10)
    expect(kothBonusFor(true, KOTH_DEFAULT_RULES)).toBe(10)
    expect(kothBonusFor(true, { ...KOTH_DEFAULT_RULES, playoffBonus: false })).toBe(0)
  })

  it('says the whole season in plain words, through to the champion', () => {
    const lines = kingOfTheHillRuleLines()
    expect(lines.join(' ')).toMatch(/highest-scoring team of the league’s first week is the first King/)
    expect(lines.join(' ')).toMatch(/\+10 points every week/)
    expect(lines.join(' ')).toMatch(/win their head-to-head matchup/)
    expect(lines.join(' ')).toMatch(/top 3 scorers.*never two from the same position/)
    expect(lines.join(' ')).toMatch(/nobody loses players there/)
    expect(lines.join(' ')).toMatch(/any manager can bid FAAB on them, the old King included/)
    expect(lines.at(-2)).toMatch(/playoff champion is crowned King of the Hill/)
    // The season does not end the league: the last line says what comes after the champion.
    expect(lines.at(-1)).toMatch(/start next season with the same rules/)
    const keeper = kingOfTheHillRuleLines({ ...KOTH_DEFAULT_RULES, baseFormat: 'keeper', crownMode: 'top_score', playoffDrops: true, playoffBonus: false })
    expect(keeper[0]).toMatch(/Keeper league/)
    expect(keeper.join(' ')).toMatch(/highest-scoring team in the league that week/)
    expect(keeper.join(' ')).toMatch(/still loses players/)
    expect(keeper.join(' ')).toMatch(/bonus stops when the playoffs start/)
  })
})
