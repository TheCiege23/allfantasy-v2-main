import { describe, expect, it } from 'vitest'
import { buildHomeGlance, type GlanceRow } from '@/lib/core-app/homeGlance'
import { buildHomeToday, buildOffseason, gameChance, homeGames, likelyResult, rowLock, type HomeGame } from '@/lib/core-app/homeToday'
import type { LeagueListRanks } from '@/lib/core-app/leagueListRank'
import type { LineupFix } from '@/lib/core-app/lineupFixes'
import type { RailMatchups } from '@/lib/core-app/railMatchups'
import type { Dash34League } from '@/components/core-app/screens/Dashboard34'

/* What the /core home says first, and in what order (owner's approved design, 2026-12-30). */

const NOW = Date.parse('2027-01-03T14:00:00Z')
const league = (id: string, over: Partial<Dash34League> = {}): Dash34League =>
  ({ id, name: `League ${id}`, platform: 'sleeper', sport: 'NFL', href: `/core?league=${id}`, stage: 'season', ...over }) as Dash34League
const fix = (lockAt: string | null, points: number | null = 9): LineupFix => ({
  kind: 'out', slot: 'TE', slide: null, benchEmpty: false, lockAt,
  sit: { name: 'Sit Him', position: 'TE', team: 'LAR', imageUrl: null, status: 'Out' },
  start: points == null ? null : { name: 'Start Him', position: 'TE', team: 'PIT', imageUrl: null, points },
})
const rank = (byLeague: Record<string, unknown>) => ({ byLeague }) as unknown as LeagueListRanks
const build = (leagues: Dash34League[], over: Partial<Parameters<typeof buildHomeToday>[0]> = {}) =>
  buildHomeToday({ glance: buildHomeGlance(leagues, NOW), leagueCount: leagues.length, now: NOW, ...over })
const ids = (rows: readonly GlanceRow[]) => rows.map((r) => r.id)

describe('buildHomeToday', () => {
  it('counts broken lineups, and puts what locks first on top', () => {
    const t = build([
      league('late', { hurtStarters: 1, fixes: [fix('2027-01-03T21:25:00Z')] }),
      league('fine'),
      league('early', { emptyStarters: 1, fixes: [fix('2027-01-03T18:00:00Z')] }),
      league('maybe', { chips: [{ label: '1 STARTER FLAGGED', tone: 'warn' }] }),
    ])
    expect(t).toMatchObject({ phase: 'fix', count: 2, lockAt: Date.parse('2027-01-03T18:00:00Z') })
    expect(ids(t.todo)).toEqual(['early', 'late'])
    // A questionable starter is not a broken lineup: it waits under the ones that are.
    expect(t.waiting.map((w) => [w.row.id, w.priority.kind])).toEqual([['maybe', 'check']])
    expect(ids(t.fine)).toEqual(['fine'])
  })

  it('at the same lock time a title game comes first, then the swap worth most', () => {
    const at = '2027-01-03T18:00:00Z'
    const list = [
      league('small', { hurtStarters: 1, fixes: [fix(at, 3)] }),
      league('big', { hurtStarters: 1, fixes: [fix(at, 12)] }),
      league('title', { hurtStarters: 1, fixes: [fix(at, 1)] }),
    ]
    expect(ids(build(list, { titleGames: new Set(['title']) }).todo)).toEqual(['title', 'big', 'small'])
  })

  it('a lock that has passed is not a deadline', () => {
    const [row] = build([league('a', { hurtStarters: 1, fixes: [fix('2027-01-03T13:00:00Z'), fix('2027-01-03T18:00:00Z')] })]).todo
    expect(rowLock(row!, NOW)).toBe(Date.parse('2027-01-03T18:00:00Z'))
    expect(rowLock(row!, Date.parse('2027-01-03T19:00:00Z'))).toBeNull()
  })

  it('drops a spot once its starter has kicked off, in a list built before the game', () => {
    const early = { ...fix('2027-01-03T18:00:00Z'), sitAt: '2027-01-03T18:00:00Z' }
    const late = { ...fix('2027-01-03T21:25:00Z'), sitAt: '2027-01-03T21:25:00Z' }
    const list = [league('one', { hurtStarters: 1, fixes: [early] }), league('two', { hurtStarters: 2, fixes: [early, late] })]
    expect(build(list)).toMatchObject({ phase: 'fix', count: 2 })
    const after = build(list, { now: Date.parse('2027-01-03T18:30:00Z') })
    expect(after).toMatchObject({ phase: 'fix', count: 1, lockAt: Date.parse('2027-01-03T21:25:00Z') })
    expect(after.todo[0]).toMatchObject({ id: 'two', reasons: [{ kind: 'out', count: 1 }], fixes: [late] })
    expect(ids(after.fine)).toEqual(['one'])
    expect(build(list, { now: Date.parse('2027-01-03T22:00:00Z') })).toMatchObject({ phase: 'set', count: 0 })
  })

  it('stops naming a bench player who has kicked off, and still asks for someone', () => {
    const swap = { ...fix('2027-01-03T18:00:00Z'), sitAt: '2027-01-05T01:15:00Z' }
    const [row] = build([league('a', { hurtStarters: 1, fixes: [swap] })], { now: Date.parse('2027-01-03T18:30:00Z') }).todo
    expect(row!.fixes).toEqual([{ ...swap, start: null, slide: null, lockAt: swap.sitAt }])
    // An empty spot has no game of its own, so it stays open.
    const empty = { ...fix('2027-01-03T18:00:00Z'), kind: 'empty' as const, sit: null, sitAt: null }
    expect(build([league('b', { emptyStarters: 1, fixes: [empty] })], { now: Date.parse('2027-01-03T18:30:00Z') }))
      .toMatchObject({ phase: 'fix', count: 1, lockAt: null })
  })

  it('only questionable starters: lineups to check, not to fix', () => {
    expect(build([league('q', { chips: [{ label: '2 STARTERS FLAGGED', tone: 'warn' }] }), league('b')])).toMatchObject({ phase: 'check', count: 1 })
  })

  it('nothing to change is All set, with title games first', () => {
    const t = build([league('a'), league('b'), league('t')], { titleGames: new Set(['t']) })
    expect(t).toMatchObject({ phase: 'set', count: 0, todo: [], waiting: [] })
    expect(ids(t.fine)[0]).toBe('t')
  })

  it('a league you are out of, or whose place is settled, is over and never counted as fine', () => {
    const t = build([
      league('chopped', { survival: { guillotine: true, eliminated: true, inSeason: true } }),
      league('done', { stage: 'over' }),
      league('missed'),
      league('alive'),
    ], { ranks: rank({ missed: { group: 'picks', fact: null } }) })
    expect(ids(t.fine)).toEqual(['alive'])
    expect(ids(t.over).sort()).toEqual(['chopped', 'done', 'missed'])
    expect(t.phase).toBe('set')
  })

  it('the off-season is about the sport you mostly play: one NBA league does not hide it', () => {
    const football = ['a', 'b', 'c'].map((id) => league(id, { stage: 'over' }))
    const t = build([...football, league('hoops', { sport: 'NBA' })])
    expect(t.phase).toBe('offseason')
    expect(ids(t.fine)).toEqual(['hoops'])
    // Control: with one football league still going it is not the off-season.
    expect(build([...football.slice(1), league('live'), league('hoops', { sport: 'NBA' })]).phase).toBe('set')
  })

  it('a league that has not started yet is not over', () => {
    const t = build([league('new', { stage: 'before' })])
    expect(t.phase).toBe('set')
    expect(ids(t.fine)).toEqual(['new'])
  })

  it('no league is its own screen', () => {
    expect(build([]).phase).toBe('none')
  })

  it('every league is on the page exactly once', () => {
    const many = Array.from({ length: 98 }, (_, i) => league(`L${i}`, i % 5 === 0 ? { hurtStarters: 1 } : i % 7 === 0 ? { stage: 'over' } : i % 11 === 0 ? { priority: 'draft' } : {}))
    const t = build(many)
    const all = [...ids(t.todo), ...t.waiting.map((w) => w.row.id), ...ids(t.fine), ...ids(t.over)]
    expect(all).toHaveLength(98)
    expect(new Set(all).size).toBe(98)
  })
})

describe("this week's games", () => {
  const spread = (points: number) => ({ all: { points, variance: 300 }, left: { points, variance: 300 } })
  const game = (you: number, them: number, over: Partial<HomeGame> = {}): HomeGame =>
    ({ opponent: 'Rival', scored: false, week: 17, you: { score: 0, spread: spread(you) }, them: { score: 0, spread: spread(them) }, ...over })
  const row = (fixes?: LineupFix[]) => ({ id: 'a', reasons: [], fixes }) as unknown as GlanceRow

  it('says what the swap is worth only when it helps', () => {
    const with9 = gameChance(game(100, 105), row([fix(null, 9)]))
    expect(with9.after!).toBeGreaterThan(with9.now!)
    expect(gameChance(game(100, 105), row([fix(null, null)])).after).toBeNull()
    expect(gameChance(game(100, 105), row()).after).toBeNull()
    expect(gameChance(undefined, row())).toEqual({ now: null, after: null })
  })

  it('leaves out leagues with no opponent to beat', () => {
    const m = (over: object) => ({ opponentTeam: 'Rival', yourScore: 0, opponentScore: 0, scored: false, week: 17, yourProjection: { spread: spread(1) }, opponentProjection: { spread: spread(1) }, ...over })
    const rail = { byLeague: { h2h: m({}), chop: m({ guillotine: {} }), off: m({ noGame: true }), roto: m({ byCategory: true }), alone: m({ unpaired: true }) } } as unknown as RailMatchups
    expect(Object.keys(homeGames(rail))).toEqual(['h2h'])
    expect(homeGames(null)).toEqual({})
  })

  it('counts likely wins over the games with a chance on them', () => {
    const rows = ['a', 'b', 'c'].map((id) => ({ id, reasons: [] }) as unknown as GlanceRow)
    expect(likelyResult(rows, { a: game(100, 100), b: game(100, 100), c: game(100, 100, { you: { score: 0, spread: null } }) })).toEqual({ from: 1, to: 1 })
    expect(likelyResult(rows, {})).toBeNull()
  })
})

describe('buildOffseason', () => {
  const rows = [league('a', { stage: 'over', isCommissioner: true, platform: 'allfantasy' }), league('b', { stage: 'over', isCommissioner: true }), league('c', { stage: 'over' })]
    .map((l) => buildHomeGlance([l], NOW).set[0]!.league)

  it('finds your earliest pick, your titles, and the AllFantasy leagues you can renew', () => {
    const off = buildOffseason(rows, rank({
      a: { group: 'picks', fact: { kind: 'pick', season: 2027, round: 1, slot: 9 } },
      b: { group: 'picks', fact: { kind: 'pick', season: 2027, round: 1, slot: 4 } },
      c: { group: 'place', fact: { kind: 'place', best: 1, final: true } },
    }))
    expect(off.pick).toMatchObject({ row: { id: 'b' }, pick: { round: 1, slot: 4 } })
    expect(off).toMatchObject({ titles: 1, finishes: 1 })
    // A Sleeper league is renewed on Sleeper.
    expect(ids(off.renew)).toEqual(['a'])
  })

  it('claims nothing when nothing is known', () => {
    expect(buildOffseason(rows, null)).toMatchObject({ pick: null, titles: 0, finishes: 0 })
  })
})
