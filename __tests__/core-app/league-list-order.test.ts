import { describe, expect, it } from 'vitest'
import {
  bestNextPick,
  estimatedDraftSlots,
  leagueListHref,
  NO_LEAGUE_RANKS,
  rankLeagueList,
  startedSports,
  titleChance,
  type LeagueStanding,
} from '@/lib/core-app/leagueListRank'
import { FAVORITES_SECTION, NEEDS_SECTION, railSections } from '@/lib/core-app/railArrange'
import { playedLeaguesWithOpen } from '@/lib/core-app/playedLeagues'
import { railAttentionFor } from '@/lib/core-app/railAttention'

/**
 * The league list once a sport's playoffs have started (owner, 2026-12-24): leagues you can still win first, best
 * chance on top; then the place you can still finish; then dynasty leagues by next pick; keepers; redraft last.
 */

const league = (id: string, over: Partial<LeagueStanding> = {}): LeagueStanding => ({
  id, sport: 'NFL', season: 2026, keeps: 'none', stage: 'playoffs', bracketed: true, alive: null, qualified: false,
  titlePct: null, playoffPct: null, winsToTitle: null, field: null, place: null, pick: null, pickSeason: null, ...over,
})
const alive = (id: string, titlePct: number, winsToTitle = 2) => league(id, { alive: true, qualified: true, titlePct, winsToTitle })

const order = (rows: LeagueStanding[], favorites: string[] = [], needs: string[] = []) => {
  const ranks = rankLeagueList(rows)
  return railSections(rows.map((r) => ({ id: r.id, sport: r.sport })), new Set(favorites), new Set(needs), ranks)
    .map((s) => [s.key, s.rows.map((r) => r.id)] as const)
}

describe('the league list in playoff order', () => {
  const rows = [
    league('redraft'),
    league('keeper', { keeps: 'keeper' }),
    league('dynasty-none', { keeps: 'dynasty', pick: 'none', pickSeason: 2027 }),
    league('dynasty-late', { keeps: 'dynasty', pick: { season: 2027, round: 2, slot: 1 } }),
    league('dynasty-early', { keeps: 'dynasty', pick: { season: 2027, round: 1, slot: 3 } }),
    league('fifth', { qualified: true, alive: false, place: { best: 5, worst: 6, final: false } }),
    league('third', { qualified: true, alive: false, place: { best: 3, worst: 4, final: false } }),
    alive('long-shot', 12),
    alive('favorite-to-win', 48),
  ]

  it('puts the leagues you can still win first and redraft last', () => {
    expect(order(rows)).toEqual([
      ['hunt', ['favorite-to-win', 'long-shot']],
      ['place', ['third', 'fifth']],
      ['picks', ['dynasty-early', 'dynasty-late', 'dynasty-none']],
      ['keepers', ['keeper']],
      ['redraft', ['redraft']],
    ])
  })

  it('keeps a league you can still win in the hunt when it needs you, and pulls the others out', () => {
    const sections = order(rows, ['redraft', 'favorite-to-win'], ['long-shot', 'third'])
    expect(sections[0]).toEqual(['hunt', ['favorite-to-win', 'long-shot']])
    expect(sections[1]).toEqual([NEEDS_SECTION, ['third']])
    expect(sections[2]).toEqual([FAVORITES_SECTION, ['redraft']])
  })

  it('says why each league sits where it does', () => {
    const facts = rankLeagueList(rows).byLeague
    expect(facts['favorite-to-win']!.fact).toEqual({ kind: 'title', pct: 48 })
    expect(facts['third']!.fact).toEqual({ kind: 'place', best: 3, worst: 4, final: false })
    expect(facts['dynasty-early']!.fact).toEqual({ kind: 'pick', season: 2027, round: 1, slot: 3 })
    expect(facts['dynasty-none']!.fact).toEqual({ kind: 'no-picks', season: 2027 })
    expect(facts['redraft']!.fact).toEqual({ kind: 'missed' })
  })

  it('says one win away as a win, not as a second percentage beside the matchup', () => {
    expect(rankLeagueList([alive('final', 55, 1)]).byLeague['final']!.fact).toEqual({ kind: 'wins', wins: 1 })
  })

  it('opens a keeper league on the players to keep, and leaves every other row alone', () => {
    const ranks = rankLeagueList(rows)
    expect(leagueListHref('keeper', ranks)).toBe('/core/keepers?league=keeper')
    expect(leagueListHref('redraft', ranks)).toBeNull()
    expect(leagueListHref('keeper', NO_LEAGUE_RANKS)).toBeNull()
  })

  it('leaves a sport that is still in its regular season under its own heading, best playoff chance first', () => {
    const nba = (id: string, playoffPct: number) => league(id, { sport: 'NBA', stage: 'season', alive: null, playoffPct })
    const sections = order([nba('nba-low', 20), nba('nba-high', 80), alive('nfl', 30), league('nfl-out')])
    expect(sections.map(([key]) => key)).toEqual(['hunt', 'NBA', 'redraft'])
    expect(sections[1]![1]).toEqual(['nba-high', 'nba-low'])
  })

  it('changes nothing before any playoffs start', () => {
    const rows = [league('a', { stage: 'season' }), league('b', { stage: 'season' })]
    expect(rankLeagueList(rows)).toBe(NO_LEAGUE_RANKS)
    expect(order(rows, ['b'])).toEqual([[FAVORITES_SECTION, ['b']], ['NFL', ['a']]])
  })

  it('is not started by a league left over from last year', () => {
    expect(startedSports([league('old', { season: 2025, stage: 'over' }), league('now', { stage: 'season' })])).toEqual([])
    expect(startedSports([league('old', { season: 2025, stage: 'over' }), league('now')])).toEqual(['NFL'])
  })

  /* The owner's account, 2026-12-25: a 2027 and a 2028 test league hid the playoffs of 60 others. */
  it('is not held back by a league already made for a later season', () => {
    const later = [league('next-year', { season: 2027, stage: 'before' }), league('devy', { season: 2028, stage: 'before' })]
    expect(startedSports([alive('mine', 40), ...later])).toEqual(['NFL'])
    expect(order([alive('mine', 40), ...later])[0]).toEqual(['hunt', ['mine']])
  })

  /* The owner's account, 2026-12-27: the 2027 test league finished its draft, so it read "in season". */
  it('🛑 is not held back when that league is already drafted, and does not call it a title race', () => {
    const early = league('next-year', { season: 2027, stage: 'season', bracketed: true, alive: true, unplayed: true, keeps: 'dynasty', pick: 'none', pickSeason: 2028 })
    const ranks = rankLeagueList([alive('mine', 40), early])
    expect(ranks.started).toEqual(['NFL'])
    expect(ranks.byLeague['next-year']!.group).toBe('picks')
    // Once a game is played in it, that season is the one being played.
    expect(rankLeagueList([alive('mine', 40), { ...early, unplayed: false }])).toBe(NO_LEAGUE_RANKS)
    // On its own it is simply a league in season.
    expect(rankLeagueList([early])).toBe(NO_LEAGUE_RANKS)
  })

  it('ends once most of a sport has moved on to the next season', () => {
    const done = ['a', 'b', 'c'].map((id) => league(id, { stage: 'over' }))
    const renewed = (n: number) => Array.from({ length: n }, (_, i) => league(`new-${i}`, { season: 2027, stage: 'before' }))
    expect(startedSports([...done, ...renewed(2)])).toEqual(['NFL'])
    expect(startedSports([...done, ...renewed(3)])).toEqual([])
    // A game still to play keeps it, however many leagues have been renewed.
    expect(startedSports([alive('final', 50, 1), ...renewed(3)])).toEqual(['NFL'])
  })
})

describe('the chance to win the title', () => {
  const odds = new Map([['me', 20], ['them', 30], ['gone', 50]])
  it('is a share of the teams still in it', () => {
    expect(titleChance(['me', 'them'], 'me', odds)).toBe(40)
    expect(titleChance(['them'], 'me', odds)).toBe(0)
    expect(titleChance(['me'], 'me', odds)).toBe(100)
  })
  it('is not told when a surviving team has no odds', () => {
    expect(titleChance(['me', 'unknown'], 'me', odds)).toBeNull()
  })
})

describe('next year’s pick', () => {
  const team = (id: string, wins: number, pointsFor = 100) => ({ id, wins, losses: 14 - wins, ties: 0, pointsFor })
  it('runs worst to best, with the playoff teams last', () => {
    const slots = estimatedDraftSlots([team('best', 12), team('worst', 2), team('mid', 7), team('lucky', 6)], new Set(['best', 'lucky']))
    expect([...slots]).toEqual([['worst', 1], ['mid', 2], ['lucky', 3], ['best', 4]])
  })
  it('is unknown before anyone has played', () => {
    expect(estimatedDraftSlots([{ id: 'a', wins: 0, losses: 0, ties: 0, pointsFor: 0 }], new Set()).size).toBe(0)
  })
  it('names the earliest pick you own, wherever it came from', () => {
    const slots = new Map([['me', 9], ['them', 2]])
    const picks = [
      { season: 2027, round: 1, ownerTeamId: 'me', originalTeamId: 'me' },
      { season: 2027, round: 1, ownerTeamId: 'me', originalTeamId: 'them' },
      { season: 2028, round: 1, ownerTeamId: 'me', originalTeamId: 'them' },
    ]
    expect(bestNextPick({ picks, season: 2027, teamId: 'me', slots, complete: true })).toEqual({ season: 2027, round: 1, slot: 2 })
    expect(bestNextPick({ picks, season: 2027, teamId: 'them', slots, complete: true })).toBe('none')
    expect(bestNextPick({ picks, season: 2027, teamId: 'them', slots, complete: false })).toBeNull()
  })
})

describe('the list inside a league', () => {
  const row = (id: string, name: string, platformLeagueId = id) => ({ id, name, platform: 'sleeper', platformLeagueId })
  it('is /core’s list, untouched, when the open league is on it', () => {
    const rows = [row('a', 'A'), row('b', 'B'), row('c', 'C')]
    expect(playedLeaguesWithOpen(rows, rows[1]!).map((l) => l.id)).toEqual(['a', 'b', 'c'])
  })
  it('adds the open league when /core leaves it out, in place of its twin', () => {
    const rows = [row('a', 'A'), row('b-theirs', 'B', '99')]
    expect(playedLeaguesWithOpen(rows, row('b-mine', 'B', '99')).map((l) => l.id)).toEqual(['a', 'b-mine'])
    expect(playedLeaguesWithOpen(rows, row('feeder', 'Feeder')).map((l) => l.id)).toEqual(['a', 'b-theirs', 'feeder'])
  })
})

describe('what needs you, in both lists', () => {
  it('flags a lineup and an offer, and only the offer before the draft', () => {
    expect(railAttentionFor({ lineup: true, offer: true }).attention).toEqual(['lineup', 'offer'])
    expect(railAttentionFor({ lineup: true, offer: true, mark: { dot: 'red', reason: null }, pendingDraft: true })).toEqual({ attention: ['offer'], mark: null })
  })
  it('names a draft under way', () => {
    expect(railAttentionFor({ lineup: false, offer: false, mark: { dot: 'cyan', reason: null } })).toEqual({ attention: ['drafting'], mark: 'cyan' })
  })
})
