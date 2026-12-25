/**
 * 2026-12-25 (owner): Chimmy's automatic posts read in Spanish for a Spanish reader. The rows stay stored in
 * English, so `leaguePostText` reads the English back: these tests make the posts with the writers that make them
 * in production, over every story they can tell, and fail on any English left, any name changed, or any number
 * lost. A sentence reworded in a writer fails here until its Spanish is reworded too.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('server-only', () => ({}))

import { hasEnglish } from '../helpers/englishLeft'
import { playoffStoryInSpanish, seasonRecapInSpanish, weeklyPostInSpanish } from '@/lib/league-chat/chimmyStoryText'
import { leaguePostText } from '@/lib/league-chat/leaguePostText'
import { storylineLines } from '@/lib/league-chat/nativeRecapStorylines'
import { buildNativeWeeklyRecap } from '@/lib/league-chat/nativeWeeklyRecap'
import { weeklyAwardLines } from '@/lib/league-chat/recapAwards'
import { buildRecapShareText } from '@/lib/league-chat/recapShare'
import { buildWeeklyRecap, chimmyCall } from '@/lib/league-chat/weeklyRecapMoment'
import {
  buildLowerBracketStory,
  buildPlayoffStory,
  CHAMPIONSHIP_ANGLE_PRIORITY,
  ROUND_ANGLE_PRIORITY,
  type LowerBracketStoryInput,
  type PlayoffStoryGame,
  type PlayoffStoryInput,
  type PlayoffStoryTeam,
  type PriorSeasonFinish,
} from '@/lib/redraft/playoffStoryBuilder'
import { describeExtraMatchupReason, type ExtraMatchupReason } from '@/lib/redraft/oddTeamExtraMatchupRules'
import { buildWeeklyStoryline, type StoryGame, type StoryStanding } from '@/lib/redraft/weeklyStoryline'
import { seasonRecapChatText } from '@/lib/season-recap/seasonRecapPresentation'

/** Names that catch a careless pattern: a joint inside, a full stop inside, lower case, English words, a number. */
const TEAMS = ['Salt and Pepper', 'St. Louis Blues', 'jordan', 'The Best Team', 'Team 5', 'Mr. T. Rex', 'Cold Feet', 'Los Lobos']
const LEAGUE = 'Sunday St. Night League'
// "Play-in" is what the round is called in Spanish too.
const NAMES = [...TEAMS, LEAGUE, 'Travis Kelce', 'Sam O. Player', 'Play-in']

const numbers = (text: string) => (text.replace(/No\. 1 pick/g, '').match(/\d+(?:\.\d+)?/g) ?? []).sort()
const count = (text: string, name: string) => text.split(name).length - 1

/** Nothing English left, every name as often as before and every number still there, line for line. */
function check(english: string, spanish: string, names: readonly string[] = NAMES) {
  const from = english.split('\n')
  const to = spanish.split('\n')
  expect(to).toHaveLength(from.length)
  from.forEach((line, i) => {
    expect(hasEnglish(to[i]!, names), `${line}\n→ ${to[i]}`).toBe(false)
    expect(numbers(to[i]!), `${line}\n→ ${to[i]}`).toEqual(numbers(line))
    for (const name of names) expect(count(to[i]!, name), `${name}: ${line}\n→ ${to[i]}`).toBe(count(line, name))
  })
}

// ── The playoffs ─────────────────────────────────────────────────────────────────────────────────

const fin = (year: number, over: Partial<PriorSeasonFinish> = {}): PriorSeasonFinish => ({
  year, champion: false, runnerUp: false, madePlayoffs: false, lastPlace: false, wins: 7, losses: 7, ties: 0, ...over,
})
const HISTORIES: Array<Partial<PlayoffStoryTeam>> = [
  {},
  { history: [fin(2025, { runnerUp: true })] },
  { history: [fin(2025, { champion: true })] },
  { history: [fin(2025, { champion: true }), fin(2024, { champion: true })] },
  { history: [fin(2025, { lastPlace: true, wins: 2, losses: 11, ties: 1 })] },
  { history: [fin(2025, { lastPlace: true, wins: null, losses: null })] },
  { history: [fin(2025), fin(2024), fin(2023), fin(2022)] },
  { history: [fin(2025, { madePlayoffs: true }), fin(2024), fin(2023), fin(2021, { champion: true })] },
  { history: [fin(2025)] },
  { lowPoint: { week: 5, rank: 4, teams: 4, wins: 1, losses: 4, ties: 0 } },
]
const team = (i: number, seed: number | null, over: Partial<PlayoffStoryTeam>): PlayoffStoryTeam => ({
  id: `t${i}`, name: TEAMS[i]!, seed, wins: 9, losses: 5, ties: 0, pointsFor: 1660, ...over,
})
const SCORES: Array<[number, number]> = [[150.4, 131.2], [120, 119.4], [140, 80], [101.5, 130]]
const game = (home: number, away: number, [homeScore, awayScore]: [number, number], over: Partial<PlayoffStoryGame> = {}): PlayoffStoryGame => ({
  homeId: `t${home}`, awayId: `t${away}`, homeScore, awayScore, winnerId: homeScore >= awayScore ? `t${home}` : `t${away}`, ...over,
})
const KINDS: Array<Partial<PlayoffStoryGame>> = [{}, { series: { homeWins: 2, awayWins: 1 } }, { decidedBySeed: true }]
const asText = (s: { title: string; summary: string; body: string }) => [s.title, s.summary, s.body].join('\n')

/** Every history on each side, for a four-team field whose names turn around so that each one is every seed. */
function* playoffStories(): Generator<{ text: string; angles: string[] }> {
  let n = 0
  for (const mine of HISTORIES) {
    for (const theirs of HISTORIES) {
      n += 1
      const [a, b, c, d] = [0, 1, 2, 3].map((k) => (n + k) % TEAMS.length) as [number, number, number, number]
      const flip = n % 2 === 0
      const teams = [team(a, flip ? 4 : 1, mine), team(b, flip ? 3 : 2, theirs), team(c, flip ? 2 : 3, {}), team(d, flip ? 1 : 4, {})]
      const kind = KINDS[n % KINDS.length]!
      const score = SCORES[n % SCORES.length]!
      const base = { leagueName: LEAGUE, season: 2026, teams, fieldSize: 4, lastCompletedSeason: n % 5 === 0 ? 2024 : 2025 }
      const semis = { roundNumber: 1, roundName: ['Semifinal', 'Round 1', 'Quarterfinal', 'Play-in'][n % 4]!, games: [game(a, d, score, kind), game(b, c, SCORES[(n + 1) % 4]!)] }
      const rounds: PlayoffStoryInput[] = [
        { ...base, round: semis, isFinal: false, next: { roundName: 'Championship', isFinal: true, pairings: [[`t${a}`, `t${b}`]] } },
        { ...base, round: { ...semis, byes: [`t${c}`] }, isFinal: false, next: { roundName: ['Semifinal', 'Round 2', 'Quarterfinal'][n % 3]!, isFinal: false, pairings: [] } },
        { ...base, round: { ...semis, games: [game(a, d, score, kind)] }, isFinal: false, next: { roundName: 'Semifinal', isFinal: false, pairings: [[`t${a}`, `t${b}`]] } },
        { ...base, round: { roundNumber: 2, roundName: 'Championship', games: [game(a, b, score, kind), game(c, d, [99, 88], { thirdPlace: true })] }, isFinal: true, inauguralSeason: n % 7 === 0,
          earlierRounds: [n % 3 === 0 ? { ...semis, games: [], byes: [`t${a}`, `t${b}`] } : semis] },
      ]
      for (const input of rounds) {
        const s = buildPlayoffStory(input)
        if (s) yield { text: asText(s), angles: s.metadata.angles as string[] }
      }
    }
  }
}

describe('the playoff and championship stories', () => {
  it('every angle, with nothing in English and no name or number changed', () => {
    const angles = new Set<string>()
    let told = 0
    for (const { text, angles: found } of playoffStories()) {
      check(text, playoffStoryInSpanish(text))
      found.forEach((a) => angles.add(a))
      told += 1
    }
    expect(told).toBeGreaterThan(350)
    // Not a sample: a story this file never made is a story nobody has read in Spanish.
    expect([...new Set([...CHAMPIONSHIP_ANGLE_PRIORITY, ...ROUND_ANGLE_PRIORITY])].filter((a) => !angles.has(a))).toEqual([])
  })

  it('reads like a story', () => {
    const s = buildPlayoffStory({
      leagueName: 'Los Domingos', season: 2026, isFinal: true, fieldSize: 4, lastCompletedSeason: 2025,
      teams: [team(6, 1, HISTORIES[1]!), team(7, 2, {}), team(2, 3, {}), team(3, 4, {})],
      round: { roundNumber: 2, roundName: 'Championship', games: [game(6, 7, [150.4, 131.2])] },
      earlierRounds: [{ roundNumber: 1, roundName: 'Semifinal', games: [game(6, 3, [140, 120])] }],
    })!
    expect(playoffStoryInSpanish(asText(s)).split('\n')).toEqual([
      'Redención: Cold Feet gana el título',
      'Cold Feet venció a Los Lobos 150.4-131.2 y ganó el título de Los Domingos en 2026. Cold Feet llegó a la final la temporada pasada y la perdió. Esta vez Cold Feet terminó el trabajo: una historia de redención con título al final. Es el primer título que Cold Feet gana en Los Domingos.',
      'Campeón: Cold Feet (cabeza de serie 1, 9-5)',
      'Final: Cold Feet venció a Los Lobos 150.4-131.2',
      'Subcampeón: Los Lobos (cabeza de serie 2, 9-5)',
      'Camino al título: Semifinales: venció a The Best Team 140.0-120.0; Campeonato: venció a Los Lobos 150.4-131.2',
      'Historia: Cold Feet era el primer cabeza de serie (9-5) y lo confirmó con el título.',
      'Temporada regular: Cold Feet terminó 9-5 con 1660.0 puntos',
    ])
  })

  it('a team called "Salt and Pepper" keeps its "and", alone or in a list', () => {
    const line = (names: string) => playoffStoryInSpanish(`Semifinal: Salt and Pepper beat jordan 101.0-99.0\nSemifinal: Cold Feet beat Los Lobos 101.0-99.0\nStill alive: ${names}`).split('\n')[2]
    expect(line('Salt and Pepper')).toBe('Sigue con vida: Salt and Pepper')
    expect(line('Salt and Pepper and Cold Feet')).toBe('Siguen con vida: Salt and Pepper y Cold Feet')
    expect(line('Cold Feet and Salt and Pepper')).toBe('Siguen con vida: Cold Feet y Salt and Pepper')
  })

  it('stories already in chat that said "back in the final" are read too', () => {
    expect(playoffStoryInSpanish('Cold Feet came in as the 4 seed out of 4 and is back in the final after beating the 1 seed.')).toBe(
      'Cold Feet entró como cabeza de serie 4 de 4 y está en la final tras vencer al cabeza de serie 1.',
    )
  })

  it('the lower bracket: both kinds, every round, with and without the pick', () => {
    const teams = [team(0, 1, {}), team(1, 2, {}), team(2, null, {}), team(3, null, {}), team(4, null, {}), team(5, null, {})]
    const angles = new Set<string>()
    for (const mode of ['consolation', 'toilet_bowl'] as const) {
      for (const roundName of [null, `${mode === 'toilet_bowl' ? 'Toilet Bowl' : 'Consolation'} Final`, `${mode === 'toilet_bowl' ? 'Toilet Bowl' : 'Consolation'} Semifinal`, `${mode === 'toilet_bowl' ? 'Toilet Bowl' : 'Consolation'} Round 1`]) {
        for (const firstPickTo of [null, 'winner', 'loser'] as const) {
          for (const kind of KINDS) {
            const shapes: Array<Partial<LowerBracketStoryInput>> = [
              { games: [game(2, 3, [112.3, 98.7], kind)], isLowerFinal: true, thirdPlace: game(0, 1, [120, 101]) },
              { games: [game(2, 3, [112.3, 98.7], kind), game(4, 5, [88, 70])], isLowerFinal: false },
              { games: [game(0, 3, [112.3, 98.7], kind)], isLowerFinal: false },
              { games: [], isLowerFinal: false, thirdPlace: game(0, 1, [120, 101], kind) },
            ]
            for (const shape of shapes) {
              const s = buildLowerBracketStory({ leagueName: LEAGUE, season: 2026, roundNumber: 2, roundName, mode, games: [], isLowerFinal: false, teams, firstPickTo, ...shape })!
              check(asText(s), playoffStoryInSpanish(asText(s)))
              ;(s.metadata.angles as string[]).forEach((a) => angles.add(a))
            }
          }
        }
      }
    }
    expect([...angles].sort()).toEqual(['consolation_champion', 'last_place', 'lower_round', 'third_place', 'top_seed_fell'])
  })
})

// ── The week ─────────────────────────────────────────────────────────────────────────────────────

const AWARDS = {
  season: '2026', week: 7,
  topScore: { ownerId: '2', points: 168.14 }, lowScore: { ownerId: '6', points: 61 },
  narrowEscape: { winnerOwnerId: '0', loserOwnerId: '1', margin: 0.4 }, biggestBlowout: { winnerOwnerId: '2', loserOwnerId: '6', margin: 90 },
  toughLuckLoss: { ownerId: '1', points: 141.9 }, luckyWin: { ownerId: '5', points: 70.2 },
  biggestJump: { ownerId: '3', places: 3, toRank: 2 }, biggestSlide: { ownerId: '7', places: 1, toRank: 11 },
} as unknown as Parameters<typeof weeklyAwardLines>[0]
const nameOf = (id: string | null | undefined) => TEAMS[Number(id)]!

describe('the weekly recap', () => {
  it('an imported league’s: results, table, awards, records and the footer', () => {
    const managers = TEAMS.map((name, i) => ({ ownerId: String(i), name }))
    const at = { season: '2026', week: 7 }
    const text = buildWeeklyRecap({
      leagueName: LEAGUE, sleeperLeagueId: 's1', awards: AWARDS as never,
      h2h: { managers, records: {
        highestWeek: { ownerId: '2', points: 168.14, ...at }, biggestBlowout: { winnerOwnerId: '2', loserOwnerId: '6', margin: 90, ...at },
        closestGame: { winnerOwnerId: '0', loserOwnerId: '1', margin: 0.4, ...at }, longestWinStreak: { ownerId: '3', length: 7, active: true, toSeason: '2026', toWeek: 7 },
      } } as never,
      users: TEAMS.map((name, i) => ({ user_id: String(i), display_name: name })) as never,
      rosters: TEAMS.map((_, i) => ({ roster_id: i + 1, owner_id: String(i), settings: { wins: 7 - i, losses: i, fpts: 900 } })) as never,
      matchups: [[1, 1, 120.4], [2, 1, 120], [3, 2, 168.1], [7, 2, 78.1], [4, 3, 99], [5, 3, 99]].map(([roster_id, matchup_id, points]) => ({ roster_id, matchup_id, points })) as never,
    })
    expect(text).toContain('📜 Records broken')
    const spanish = weeklyPostInSpanish(text)
    check(text, spanish.replace(/\.º/g, ''))
    expect(spanish).toContain('  Salt and Pepper 120.4 venció a St. Louis Blues 120.0')
    expect(spanish).toContain('  🔨 Paliza de la semana: jordan venció a Cold Feet por 90.0')
    expect(spanish).toContain('  📈 Mayor subida: The Best Team, sube 3 puestos al 2.º')
    expect(spanish).toContain('  📉 Mayor caída: Los Lobos, baja 1 puesto al 11.º')
  })

  it('every one of Chimmy’s calls', () => {
    const calls = new Set<string>()
    const shapes = [AWARDS, { ...AWARDS, biggestBlowout: null }, { ...AWARDS, biggestBlowout: null, narrowEscape: null }, { ...AWARDS, biggestBlowout: null, narrowEscape: null, lowScore: null }]
    for (let i = 0; i < 60; i += 1) for (const a of shapes) chimmyCall(`league-${i}`, a as never, nameOf).forEach((c) => calls.add(c))
    // 3 for a blowout, 3 for an escape, 3 for the low score, 2 for the top one.
    expect(calls.size).toBe(11)
    for (const c of calls) check(c, weeklyPostInSpanish(c))
  })

  it('an AllFantasy league’s: every sport, extra matchup and storyline', () => {
    const reasons = (['top_scorer', 'median', 'projected', 'seeded_draw'] as ExtraMatchupReason[]).map(describeExtraMatchupReason)
    for (const sport of ['NFL', 'NBA', 'MLB', 'NHL', 'SOCCER', 'NCAAB']) {
      for (const extraReason of [undefined, 'extra matchup', ...reasons]) {
        const text = buildNativeWeeklyRecap({
          leagueName: LEAGUE, season: 2026, week: 7, sport,
          games: [{ home: TEAMS[0], away: TEAMS[1], homeScore: 101.2, awayScore: 99, extraReason }, { home: TEAMS[2], away: TEAMS[3], homeScore: 99, awayScore: 99 }],
          leaders: [{ name: TEAMS[0], wins: 5, losses: 1, ties: 1 }, { name: TEAMS[4], wins: 4, losses: 2, ties: 0 }],
          awardLines: weeklyAwardLines(AWARDS, nameOf),
          storylines: storylineLines({
            rivalryWeek: true,
            rivalries: [{ aId: '0', bId: '1', winnerId: '0' }, { aId: '2', bId: '3', winnerId: null }],
            trades: [{ aId: '0', bId: '3' }],
            pickups: [{ playerName: 'Travis Kelce', rosterId: '0', points: 22.4 }],
          }, nameOf),
        })
        expect(text).toContain('🔥 It was rivalry week.')
        expect(text).toContain('🏆 Weekly awards')
        check(text, weeklyPostInSpanish(text).replace(/\.º/g, ''))
      }
    }
  })

  it('the storyline of a week with no recap: every headline and line', () => {
    const [a, b, c, d] = TEAMS as [string, string, string, string]
    const standings: StoryStanding[] = [
      { team: a, wins: 5, losses: 1, ties: 0, pointsFor: 900, streak: 'W4' }, { team: b, wins: 1, losses: 5, ties: 0, pointsFor: 600, streak: 'L5' },
      { team: c, wins: 2, losses: 4, ties: 0, pointsFor: 700, streak: 'W1' }, { team: d, wins: 4, losses: 2, ties: 0, pointsFor: 820, streak: 'L1' },
    ]
    const weeks: Array<{ games: StoryGame[]; rankBy?: 'points' }> = [
      { games: [{ home: c, away: d, homeScore: 120.4, awayScore: 101.2, homeWinsBefore: 1, awayWinsBefore: 4 }, { home: a, away: b, homeScore: 160, awayScore: 99.5 }] },
      { games: [{ home: a, away: b, homeScore: 70, awayScore: 50, homeWinPct: 0.3, awayWinPct: 0.7 }, { home: c, away: d, homeScore: 44, awayScore: 44 }] },
      { games: [{ home: a, away: b, homeScore: 140, awayScore: 90 }] },
      { games: [{ home: a, away: b, homeScore: 100, awayScore: 95, playoff: true }] },
      { games: [{ home: a, away: b, homeScore: 100, awayScore: 95 }], rankBy: 'points' },
    ]
    for (const week of weeks) {
      const s = buildWeeklyStoryline({ leagueName: LEAGUE, week: 6, standings, ...week } as never)!
      const text = `${s.title}\n${s.body}`
      check(text, weeklyPostInSpanish(text))
    }
  })

  it('a line the commissioner rewrote is theirs, and the lines around it still read in Spanish', () => {
    const edited = '📺 Week 7 recap — Los Lobos (2026)\n\nCongrats to Sam, who won the week with a kicker!\n\n🎙 My call'
    expect(weeklyPostInSpanish(edited)).toBe('📺 Resumen de la semana 7: Los Lobos (2026)\n\nCongrats to Sam, who won the week with a kicker!\n\n🎙 Mi opinión')
  })

  it('shared out of the app, it goes in the language of whoever shares it', () => {
    const recap = '📺 Week 7 recap — Los Lobos (2026)\n\nEvery number here comes from your real matchups. The full records book is in the Legacy tab.'
    expect(buildRecapShareText(recap, 'https://allfantasy.ai/join?code=A', 'es')).toBe(
      '📺 Resumen de la semana 7: Los Lobos (2026)\n\n— Chimmy, en AllFantasy. Entra al chat de nuestra liga y recibe el resumen de la próxima semana: https://allfantasy.ai/join?code=A',
    )
    expect(buildRecapShareText(recap, null, 'es')).toBe('📺 Resumen de la semana 7: Los Lobos (2026)\n\n— Chimmy, en AllFantasy')
    expect(buildRecapShareText(recap, null, 'en')).toBe(buildRecapShareText(recap, null))
  })
})

// ── The season ───────────────────────────────────────────────────────────────────────────────────

describe('the season recap', () => {
  const full = {
    season: 2026, champion: { name: 'Salt and Pepper' }, runnerUp: { name: 'Los Lobos (East)' }, mostPointsFor: { name: 'jordan', points: 1812.44 },
    highestScoringPlayer: { playerName: 'Sam O. Player', points: 301.5 }, playerOfTheYear: { playerName: 'Travis Kelce', weeksLed: 5 },
    managerOfTheYear: { managerName: 'jordan', basis: 'points' }, worstToFirst: { name: 'Team 5', basis: 'regular' }, mostImproved: { name: 'Cold Feet' }, bestPickup: { playerName: 'Travis Kelce' },
  }
  it('every award, both ways each can be worded, and a season with none', () => {
    for (const recap of [
      full,
      { ...full, managerOfTheYear: { managerName: 'jordan', basis: 'record' }, worstToFirst: { name: 'Team 5', basis: 'final' } },
      { ...full, worstToFirst: null },
      { season: 2026 },
    ]) {
      const text = seasonRecapChatText(recap as never)
      check(text, seasonRecapInSpanish(text))
    }
    expect(seasonRecapInSpanish(seasonRecapChatText(full as never)).split('\n').slice(0, 4)).toEqual([
      '🏆 **Resumen de la temporada 2026**',
      '- **Campeón** · Salt and Pepper',
      '- **Subcampeón** · Los Lobos (East)',
      '- **Equipo con más puntos** · jordan (1,812.44 pts)',
    ])
  })
})

describe('which posts are translated', () => {
  const row = (kind: string) => ({ chimmy: true, chimmyMoment: { v: 1, kind } })
  it('Chimmy’s, by what the server wrote on the row; never a member’s copy of one', () => {
    expect(leaguePostText('Top score: jordan, 101.0', row('weekly_awards'), 'es')).toBe('Mejor puntaje: jordan, 101.0')
    expect(leaguePostText('🏆 **2026 season recap**', row('season_recap'), 'es')).toBe('🏆 **Resumen de la temporada 2026**')
    expect(leaguePostText('Eliminated: jordan', row('playoff_story'), 'es')).toBe('Eliminado: jordan')
    expect(leaguePostText('Top score: jordan, 101.0', row('weekly_awards'), 'en')).toBe('Top score: jordan, 101.0')
    expect(leaguePostText('Top score: jordan, 101.0', {}, 'es')).toBe('Top score: jordan, 101.0')
  })
})
