/**
 * What the signed-in player page tells you to do in each of your leagues, and what it leaves to AF Pro.
 */
import { describe, expect, it } from 'vitest'

import type { LeagueImpact, LeagueSlot, PlayerDetail } from '@/lib/core-app/playerFinder'
import type { PageSchedule } from '@/lib/player-page/schedule'
import type { StandingKind } from '@/lib/player-page/standing'
import { buildMoreNumbers, buildYourLeagues, type YourLeagues } from '@/lib/player-page/yourLeagues'

/** A Wednesday in Week 17. */
const NOW = '2026-12-30T15:00:00Z'
const KICKOFF = '2027-01-03T21:25:00Z'

const slot = (over: Partial<LeagueSlot> = {}): LeagueSlot => ({
  leagueId: 'L1',
  leagueName: 'Dynasty Dragons',
  platform: 'sleeper',
  sport: 'NFL',
  format: null,
  platformLeagueId: '123456789012345678',
  season: 2026,
  teamExternalId: '3',
  slot: 'STARTER',
  isYours: true,
  owner: null,
  bestBall: false,
  ...over,
})

const bench = (name: string, delta: number | null, over: Record<string, unknown> = {}) => ({
  playerId: name,
  name,
  position: 'RB',
  team: 'BUF',
  afPoints: delta === null ? null : 12 + delta,
  delta,
  injuryStatus: null,
  from: 'BENCH',
  ...over,
})

const impact = (over: Partial<LeagueImpact> = {}): LeagueImpact => ({
  leagueId: 'L1',
  leagueName: 'Dynasty Dragons',
  platform: 'sleeper',
  sport: 'NFL',
  platformLeagueId: '123456789012345678',
  season: 2026,
  teamExternalId: '3',
  swapRosterId: null,
  slot: 'STARTER',
  exactSlot: 'RB',
  slotConfirmed: true,
  isStarting: true,
  afPoints: { available: true, data: { points: 12, matchedKeys: null, scoredKeys: null } },
  replacements: { available: true, data: [] },
  startOver: null,
  ...over,
})

const over = (delta: number) => ({ playerId: '77', name: 'Tony Pollard', position: 'RB', team: 'TEN', slot: 'RB', afPoints: 9, delta })

function detail(slots: LeagueSlot[], impacts: LeagueImpact[] | null, more: Partial<PlayerDetail> = {}): PlayerDetail {
  return {
    player: { externalId: '4866', sleeperId: '4866', name: 'Saquon Barkley', position: 'RB', team: 'PHI', imageUrl: null, number: 26, rosteredIn: null, platforms: [], sport: 'NFL', source: 'sleeper' },
    identityResolved: true,
    bio: { height: null, weight: null, age: 29, college: null },
    injury: { available: false, reason: '' },
    seasonStats: { available: false, reason: '' },
    leagues: { available: true, data: slots },
    rosterCoverage: { unmatched: [] },
    idpValue: null,
    projection: { available: false, reason: '' },
    game: { available: false, reason: '' },
    kickoffs: { PHI: KICKOFF, BUF: KICKOFF, TEN: KICKOFF },
    scheduleWeek: { season: 2026, week: 17 },
    kickoffsUnresolved: 0,
    snapShare: { available: false, reason: '' },
    positionRank: { available: false, reason: '' },
    impact: impacts ? { available: true, data: impacts } : { available: false, reason: '' },
    recommendedMoves: { available: false, reason: '' },
    freshness: { label: '', stale: false },
    ...more,
  } as PlayerDetail
}

const game = { at: KICKOFF, home: false, opponent: 'San Francisco 49ers', week: 17, timeSet: true, exhibition: false }
const UPCOMING: PageSchedule = { state: 'upcoming', game, next: null, week: 17 }

const facts = (kind: StandingKind, schedule: PageSchedule = UPCOMING, sport = 'NFL', team: string | null = 'Philadelphia Eagles') => ({
  sport,
  team,
  position: 'RB',
  schedule,
  standing: { kind, wording: null, reason: { kind: 'none' as const }, reportedAt: null },
})

type Ready = Extract<YourLeagues, { state: 'ready' }>
const build = (d: PlayerDetail | null, f = facts('clear'), over: { leagueCount?: number; locked?: boolean; nowIso?: string } = {}) =>
  buildYourLeagues({ detail: d, facts: f, leagueCount: 3, locked: false, nowIso: NOW, ...over }) as Ready
/** The one league's row, for a player whose status is `kind`. */
const only = (kind: StandingKind, s: LeagueSlot, i: LeagueImpact | null, more: { locked?: boolean; schedule?: PageSchedule; detail?: Partial<PlayerDetail> } = {}) => {
  const view = build(detail([s], i ? [i] : null, more.detail), facts(kind, more.schedule), { locked: more.locked })
  return { ...view.rows[0]!, locked: view.locked }
}

describe('a starter who will not play', () => {
  it('comes out for the best man on that bench, with the button that opens the lineup', () => {
    const row = only('ir', slot(), impact({ replacements: { available: true, data: [bench('Jaylen Warren', 1), bench('Zach Charbonnet', 4)] } }))
    expect(row.advice).toEqual({ kind: 'takeOut', start: 'Zach Charbonnet' })
    expect(row).toMatchObject({ act: true, link: { opens: 'lineup', platform: 'Sleeper', external: true }, points: null })
  })

  it.each(['out', 'suspended', 'doubtful', 'inactive'] as const)('covers %s, which the answer above calls no or probably not', (kind) => {
    expect(only(kind, slot(), impact({ replacements: { available: true, data: [bench('Jaylen Warren', 1)] } })).advice).toEqual({ kind: 'takeOut', start: 'Jaylen Warren' })
  })

  it('covers a bye week, and a player on no team', () => {
    const i = impact({ replacements: { available: true, data: [bench('Jaylen Warren', -3)] } })
    expect(only('clear', slot(), i, { schedule: { state: 'bye', game: null, next: null, week: 10 } }).advice).toEqual({ kind: 'takeOut', start: 'Jaylen Warren' })
    expect(build(detail([slot()], [i]), facts('clear', { state: 'unknown', game: null, next: null, week: null }, 'NFL', null)).rows[0]!.advice).toEqual({ kind: 'takeOut', start: 'Jaylen Warren' })
    // The control: the same bench, and he plays.
    expect(only('clear', slot(), i).advice).toEqual({ kind: 'keep' })
  })

  it('names the free agent to pick up when nobody on the bench can come in', () => {
    const moves = {
      recommendedMoves: {
        available: true as const,
        data: [{ leagueId: 'L1', leagueName: 'Dynasty Dragons', platform: 'sleeper', projectionWeek: 17, affectedProjection: 0, freeAgents: [{ playerId: '9', name: 'Tyjae Spears', position: 'RB', team: 'TEN', projectedPoints: 8.2, delta: 8.2 }], claimTarget: { kind: 'native', url: '/waiver-wire?leagueId=L1' } }],
      },
    } as unknown as Partial<PlayerDetail>
    const row = only('out', slot(), impact(), { detail: moves })
    expect(row.advice).toEqual({ kind: 'pickUp', name: 'Tyjae Spears' })
    expect(row.link).toMatchObject({ opens: 'add', href: '/waiver-wire?leagueId=L1' })
    expect(only('out', slot(), impact()).advice).toEqual({ kind: 'takeOutNobody' })
  })

  it('can be swapped right here where AllFantasy sets the lineup', () => {
    const row = only('out', slot({ platform: 'allfantasy' }), impact({ platform: 'allfantasy', swapRosterId: 'R1', replacements: { available: true, data: [bench('Jaylen Warren', 1)] } }))
    expect(row.swap).toEqual({ rosterId: 'R1', startId: 'Jaylen Warren', benchId: '4866' })
  })
})

describe('the man it says to start may not play either', () => {
  const hurt = (status: string | null, delta = 4) => impact({ replacements: { available: true, data: [bench('CeeDee Lamb', delta, { injuryStatus: status }), bench('Jaylen Warren', delta - 5)] } })

  it.each(['Questionable', 'QUESTIONABLE', 'Q', 'Day-To-Day', 'Game-Time Decision'])('says so for "%s"', (status) => {
    expect(only('ir', slot(), hurt(status))).toMatchObject({ advice: { kind: 'takeOut', start: 'CeeDee Lamb' }, doubt: 'CeeDee Lamb' })
  })

  it('says it wherever the advice names him', () => {
    expect(only('clear', slot(), hurt('Questionable'))).toMatchObject({ advice: { kind: 'startOther', start: 'CeeDee Lamb', gain: '4.0' }, doubt: 'CeeDee Lamb' })
    expect(only('questionable', slot(), hurt('Questionable', -1))).toMatchObject({ advice: { kind: 'keepReady', start: 'CeeDee Lamb' }, doubt: 'CeeDee Lamb' })
  })

  it('says nothing about a healthy man, or about another man on that bench', () => {
    for (const status of [null, 'Active', 'Probable']) expect(only('ir', slot(), hurt(status)).doubt).toBeNull()
    const other = impact({ replacements: { available: true, data: [bench('CeeDee Lamb', 4), bench('Jaylen Warren', 1, { injuryStatus: 'Questionable' })] } })
    expect(only('ir', slot(), other)).toMatchObject({ advice: { start: 'CeeDee Lamb' }, doubt: null })
    // Nobody to start is named here, so there is nobody to doubt.
    expect(only('clear', slot(), hurt('Questionable', -2))).toMatchObject({ advice: { kind: 'keep' }, doubt: null })
  })

  it('is not sent to a viewer without AF Pro, because it is the name they do not get', () => {
    for (const kind of ['ir', 'clear', 'questionable'] as const) {
      const free = only(kind, slot(), hurt('Questionable'), { locked: true })
      expect(free.doubt).toBeNull()
      expect(JSON.stringify(free)).not.toContain('Lamb')
    }
  })
})

describe('a player who can play', () => {
  it('stays in, gives way to a better man on the bench, or replaces a weaker starter', () => {
    expect(only('clear', slot(), impact({ replacements: { available: true, data: [bench('Jaylen Warren', -2)] } })).advice).toEqual({ kind: 'keep' })
    expect(only('clear', slot(), impact({ replacements: { available: true, data: [bench('Jaylen Warren', 2.34)] } })).advice).toEqual({ kind: 'startOther', start: 'Jaylen Warren', gain: '2.3' })
    const benched = impact({ isStarting: false, slot: 'BENCH' })
    expect(only('clear', slot({ slot: 'BENCH' }), { ...benched, startOver: over(3.1) }).advice).toEqual({ kind: 'startHim', over: 'Tony Pollard', gain: '3.1', ifPlays: false })
    // The answer above says "not certain yet", so the advice may not be certain either.
    expect(only('questionable', slot({ slot: 'BENCH' }), { ...benched, startOver: over(3.1) }).advice).toMatchObject({ kind: 'startHim', ifPlays: true })
    expect(only('clear', slot({ slot: 'BENCH' }), { ...benched, startOver: over(-1) })).toMatchObject({ advice: { kind: 'stayBench' }, act: false, link: null })
  })

  it('stays in with a backup ready while he is questionable', () => {
    const row = only('questionable', slot(), impact({ replacements: { available: true, data: [bench('Jaylen Warren', -2)] } }))
    expect(row).toMatchObject({ advice: { kind: 'keepReady', start: 'Jaylen Warren' }, act: false, link: { opens: 'lineup' }, points: '12.0' })
    expect(only('questionable', slot(), impact()).advice).toEqual({ kind: 'keepAlone' })
  })

  it('says it cannot compare a bench it could not price, instead of "nobody projects higher"', () => {
    expect(only('clear', slot(), impact({ replacements: { available: false, reason: '' } })).advice).toEqual({ kind: 'noCompare' })
    expect(only('clear', slot({ slot: 'BENCH' }), impact({ isStarting: false, slot: 'BENCH', afPoints: { available: false, reason: '' } })).advice).toEqual({ kind: 'noCompare' })
  })

  it('comes off IR only when he can play', () => {
    const ir = slot({ slot: 'IR SLOT' })
    const i = impact({ isStarting: false, slot: 'IR SLOT' })
    expect(only('clear', ir, i)).toMatchObject({ place: 'ir', advice: { kind: 'offIr' }, act: true })
    expect(only('ir', ir, i)).toMatchObject({ advice: { kind: 'stayIr' }, act: false })
    expect(only('unsure', ir, i).advice).toBeNull()
  })
})

describe('leagues with nothing to do', () => {
  it('leaves best ball and the taxi squad alone, whatever the numbers say', () => {
    const i = impact({ replacements: { available: true, data: [bench('Jaylen Warren', 9)] } })
    expect(only('out', slot({ bestBall: true }), i)).toMatchObject({ advice: { kind: 'bestBall' }, act: false, link: null })
    expect(only('clear', slot({ slot: 'TAXI' }), { ...i, isStarting: false, slot: 'TAXI' }).advice).toEqual({ kind: 'taxi' })
  })

  it('says a spot is locked once his game has started', () => {
    const live = build(detail([slot()], [impact()]), facts('out'), { nowIso: '2027-01-03T21:30:00Z' })
    expect(live.rows[0]).toMatchObject({ advice: { kind: 'started' }, act: false, link: null, points: null })
  })

  it('gives no advice between seasons or in the football playoffs, when the newest projections are old', () => {
    const i = impact({ replacements: { available: true, data: [bench('Jaylen Warren', 9)] } })
    const baseball = build(detail([slot({ sport: 'MLB' })], [i]), facts('clear', { state: 'none', game: null, next: null, week: null }, 'MLB', 'New York Yankees'), { locked: true })
    expect(baseball).toMatchObject({ quiet: true, locked: false })
    expect(baseball.rows[0]).toMatchObject({ advice: null, act: false, link: null, points: null })
    const playoffs = build(detail([slot()], [i]), facts('clear', { ...UPCOMING, week: null }), { nowIso: '2027-01-14T15:00:00Z' })
    expect(playoffs.quiet).toBe(true)
    // The control: the same league in the season.
    expect(build(detail([slot()], [i]))).toMatchObject({ quiet: false, rows: [{ advice: { kind: 'startOther' } }] })
  })
})

describe('what a viewer without AF Pro gets', () => {
  const better = impact({ replacements: { available: true, data: [bench('Jaylen Warren', 2)] } })

  it('is told he is out and where to fix it, never who to start', () => {
    const row = only('out', slot(), better, { locked: true })
    expect(row).toMatchObject({ advice: { kind: 'takeOut', start: null }, link: { opens: 'lineup' }, swap: null, locked: true })
    const bench = only('clear', slot({ slot: 'BENCH' }), impact({ isStarting: false, slot: 'BENCH', startOver: over(3) }), { locked: true })
    expect(bench).toMatchObject({ advice: { kind: 'startHim', over: null, gain: null, ifPlays: false }, locked: true })
  })

  it('never receives the name, the gain or the swap in anything the page is sent', () => {
    for (const kind of ['out', 'questionable', 'clear'] as const) {
      const view = build(detail([slot({ platform: 'allfantasy' })], [{ ...better, platform: 'allfantasy', swapRosterId: 'R1' }]), facts(kind), { locked: true })
      expect(JSON.stringify(view)).not.toMatch(/Warren|R1|"gain":"/)
      // The control: with the plan, the name is there.
      expect(JSON.stringify(build(detail([slot({ platform: 'allfantasy' })], [{ ...better, platform: 'allfantasy', swapRosterId: 'R1' }]), facts(kind)))).toContain('Warren')
    }
  })

  it('never receives the swap for a man on the bench either, where AllFantasy could make it on the page', () => {
    const native = { platform: 'allfantasy' as const }
    const benched = impact({ ...native, isStarting: false, slot: 'BENCH', swapRosterId: 'R1', startOver: over(3) })
    const free = only('clear', slot({ ...native, slot: 'BENCH' }), benched, { locked: true })
    expect(free).toMatchObject({ advice: { kind: 'startHim', over: null }, swap: null })
    expect(JSON.stringify(free)).not.toMatch(/Pollard|R1/)
    // The control: with the plan, the page can make the swap.
    expect(only('clear', slot({ ...native, slot: 'BENCH' }), benched).swap).toEqual({ rosterId: 'R1', startId: '4866', benchId: '77' })
  })

  it('is not sold a plan that would add nothing', () => {
    expect(only('clear', slot({ slot: 'BENCH' }), impact({ isStarting: false, slot: 'BENCH', startOver: over(-3) }), { locked: true }).locked).toBe(false)
    expect(only('out', slot(), null, { locked: true }).locked).toBe(false)
    expect(build(detail([slot({ isYours: false, slot: 'NOT YOURS' })], []), facts('clear'), { locked: true }).locked).toBe(false)
  })
})

describe('the list', () => {
  it('puts what needs doing first', () => {
    const a = slot({ leagueId: 'A', leagueName: 'A Best Ball', bestBall: true })
    const b = slot({ leagueId: 'B', leagueName: 'B Keep' })
    const c = slot({ leagueId: 'C', leagueName: 'C Wrong' })
    const view = build(detail([a, b, c], [impact({ leagueId: 'A' }), impact({ leagueId: 'B' }), impact({ leagueId: 'C', replacements: { available: true, data: [bench('Jaylen Warren', 5)] } })]))
    expect(view.rows.map((r) => r.leagueId)).toEqual(['C', 'B', 'A'])
  })

  it('keeps other managers’ leagues apart, and names the leagues it could not read', () => {
    const theirs = slot({ leagueId: 'T', leagueName: 'Work League', isYours: false, slot: 'NOT YOURS', owner: { teamName: 'Gridiron', ownerName: 'tasha', avatarUrl: null, externalId: '9' } })
    const view = build(detail([theirs], [], { rosterCoverage: { unmatched: [{ leagueId: 'U', leagueName: 'Home League', platform: 'fantrax' }] } }))
    expect(view.rows).toEqual([])
    expect(view.others).toEqual([{ leagueId: 'T', leagueName: 'Work League', owner: '@tasha', href: '/core/trades?league=T' }])
    expect(view.unread).toEqual(['Home League'])
    expect(view.maybeFree).toBe(true)
    // Every league accounted for: there is nowhere left to claim him.
    expect(build(detail([theirs], [], { rosterCoverage: { unmatched: [{ leagueId: 'U', leagueName: 'Home League', platform: 'fantrax' }] } }), facts('clear'), { leagueCount: 2 }).maybeFree).toBe(false)
  })

  it('never turns a failed read into "he is not on your team"', () => {
    expect(build(null).state).toBe('unread')
    expect(build(detail([], [], { leagues: { available: false, reason: '' } })).state).toBe('noMatch')
    expect(build(detail([], []), facts('clear'), { leagueCount: 0 }).state).toBe('none')
  })
})

describe('more numbers', () => {
  const numbers = {
    positionRank: { available: true, data: { rank: 4, outOf: 96, position: 'RB' } },
    afProjection: { available: true, data: { points: 15.12, season: '2026', week: 17 } },
    snapShare: { available: true, data: { share: 0.617, snaps: 1, teamSnaps: 2, games: 4, basis: 'offense' } },
    seasonStats: { available: true, data: [{ season: '2024', stats: { games_played: 16, rushing_yards: 2005 } }, { season: '2026', stats: { games_played: 14, rushing_yards: 1021 } }, { season: '2025', stats: { games_played: 16, rushing_yards: 1140 } }] },
  } as unknown as Partial<PlayerDetail>

  it('keeps his rank, projection, plays, age and past seasons, without the season already on the page', () => {
    const more = buildMoreNumbers(detail([], [], numbers), facts('clear'), '2026')!
    expect(more).toMatchObject({ rank: { rank: 4, outOf: 96 }, projection: '15.1', plays: 62, age: 29 })
    expect(more.seasons.map((s) => s.name)).toEqual(['2025', '2024'])
  })

  it('drops this week’s rank and projection when he is not playing in it', () => {
    expect(buildMoreNumbers(detail([], [], numbers), facts('ir'), '2026')).toMatchObject({ rank: null, projection: null, plays: 62 })
  })

  it('is left off the page when there is nothing in it', () => {
    expect(buildMoreNumbers(detail([], [], { bio: { height: null, weight: null, age: null, college: null } }), facts('clear'), null)).toBeNull()
  })
})
