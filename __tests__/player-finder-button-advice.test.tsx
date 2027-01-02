/**
 * The button on each league card follows the advice, on the real Player Finder screen, in every sport (2026-12-30).
 *
 * Before: the word came from his roster slot alone. A star on injured reserve sitting on your bench got a filled
 * "Start Barkley", and a healthy star in your lineup got a filled "Bench Jokic", while "Your call, league by
 * league" further down the same page said the opposite.
 */
import React from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/core/players',
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode } & Record<string, unknown>) => (
    <a href={href} {...(rest as Record<string, string>)}>
      {children}
    </a>
  ),
}))
const lang = vi.hoisted(() => ({ language: 'en' as 'en' | 'es' }))
vi.mock('@/components/i18n/LanguageProviderClient', () => ({ useOptionalLanguage: () => ({ language: lang.language }) }))

import PlayerFinder from '@/components/core-app/screens/PlayerFinder'
import type { PlayerDetail } from '@/lib/core-app/playerFinder'
import { leagueCardAdvice, lineupStanding, lineupTone } from '@/lib/core-app/leagueCardAdvice'
import { readiness } from '@/lib/core-app/playerMoves'
import { standingFor } from '@/lib/player-page/standing'
import { buildYourLeagues } from '@/lib/player-page/yourLeagues'

/** Wednesday 2026-12-30, 3:00pm ET: football week 17 has not started, basketball and hockey play tonight. */
const NOW = '2026-12-30T20:00:00.000Z'
/** Baseball is between seasons in December, when there is no lineup to call. */
const nowFor = (sport: string) => (sport === 'MLB' ? '2026-07-15T20:00:00.000Z' : NOW)
const SPORTS = ['NFL', 'NBA', 'NHL', 'MLB', 'NCAAF', 'NCAAB'] as const
type Sport = (typeof SPORTS)[number]

const CLUB: Record<Sport, [mine: string, theirs: string]> = {
  NFL: ['PHI', 'BUF'],
  NBA: ['DENVER NUGGETS', 'MIAMI HEAT'],
  NHL: ['EDMONTON OILERS', 'DALLAS STARS'],
  MLB: ['NEW YORK YANKEES', 'BOSTON RED SOX'],
  NCAAF: ['OHIO STATE', 'TEXAS'],
  NCAAB: ['DUKE', 'KANSAS'],
}
const KICKOFFS = { PHI: '2027-01-03T18:00:00.000Z', BUF: '2027-01-03T18:00:00.000Z' }

type Place = 'STARTER' | 'BENCH' | 'IR SLOT' | 'TAXI'
type Bench = { name: string; delta: number; status?: string }
/** One league: where he sits, and what the numbers say there. */
type League = { place: Place; bench?: Bench[] | 'unread'; over?: { name: string; delta: number; team?: string }; bestBall?: boolean; platform?: string; idle?: 'day' | 'week'; locked?: 'day' | 'week' | 'league' }

function detail(sport: Sport, leagues: League[], over: Partial<PlayerDetail> & { status?: string | null; team?: string | null } = {}): PlayerDetail {
  const { status = null, team = CLUB[sport][0], ...rest } = over
  const [, theirs] = CLUB[sport]
  return {
    player: { externalId: '15', sport, source: 'rolling_insights', sleeperId: '1658', name: 'Sam Example', position: sport === 'NFL' ? 'RB' : 'C', team, imageUrl: null, number: 15, rosteredIn: 0, platforms: [] },
    identityResolved: true,
    bio: { height: null, weight: null, age: 28, college: null },
    injury: { available: true, data: { status, type: null, reportedAt: null, stale: false } },
    seasonStats: { available: false, reason: 'x' },
    leagues: {
      available: true,
      data: leagues.map((l, i) => ({
        leagueId: `L${i}`, leagueName: `League ${i}`, platform: l.platform ?? 'sleeper', format: null, platformLeagueId: `10${i}`, season: 2026, sport,
        teamExternalId: '7', slot: l.place, isYours: true, owner: null, bestBall: l.bestBall,
      })),
    },
    projection: { available: false, reason: 'x' },
    afBaseline: { available: false, reason: 'x' },
    game: { available: false, reason: 'x' },
    ...(sport === 'NFL' ? {} : { nextGames: { available: true, data: { kind: 'daily', games: [], gamesThisWeek: 3, live: null } } }),
    kickoffs: sport === 'NFL' ? KICKOFFS : {},
    scheduleWeek: sport === 'NFL' ? { week: 17, season: 2026 } : null,
    kickoffsUnresolved: sport === 'NFL' ? 30 : 0,
    snapShare: { available: false, reason: 'x' },
    positionRank: { available: false, reason: 'x' },
    impact: {
      available: true,
      data: leagues.map((l, i) => ({
        leagueId: `L${i}`, leagueName: `League ${i}`, platform: l.platform ?? 'sleeper', sport, platformLeagueId: `10${i}`, season: 2026, teamExternalId: '7',
        slot: l.place, exactSlot: null, slotConfirmed: true, isStarting: l.place === 'STARTER',
        afPoints: { available: true, data: { points: l.idle ? 0 : 20, matchedKeys: 1, scoredKeys: 1 } },
        idle: l.idle ?? null,
        locked: l.locked ?? null,
        replacements: l.bench === 'unread'
          ? { available: false, reason: 'x' }
          : { available: true, data: (l.bench ?? []).map((b, n) => ({ playerId: `b${n}`, name: b.name, position: 'RB', team: theirs, afPoints: 20 + b.delta, delta: b.delta, injuryStatus: b.status ?? null, from: 'BENCH' })) },
        startOver: l.over ? { playerId: 'o', name: l.over.name, position: 'RB', team: l.over.team ?? theirs, slot: 'FLEX', afPoints: 20 - l.over.delta, delta: l.over.delta } : null,
      })),
    },
    recommendedMoves: { available: true, data: [] },
    freshness: { label: '12m ago', stale: false },
    rosterCoverage: { unmatched: [] },
    ...rest,
  } as unknown as PlayerDetail
}

const LOCKED = { unlocked: false, live: true, preLaunchFree: false, planName: 'AF Pro', label: 'Player deep dives', upgradePath: '/upgrade?plan=pro' }

function show(d: PlayerDetail, pro = true, extra: Partial<React.ComponentProps<typeof PlayerFinder>> = {}) {
  return render(
    <PlayerFinder query={d.player.name} matches={[d.player]} detail={d} leagueCount={3} nowIso={nowFor(d.player.sport)} depthAccess={(pro ? null : LOCKED) as never} {...extra} />,
  ).container
}

type Card = { button: string | null; filled: boolean; say: string | null }
const cardsOf = (c: HTMLElement): Card[] =>
  [...c.querySelectorAll('.af-pf-lcard')].map((li) => {
    const go = li.querySelector('.af-pf-lcard-go')
    return { button: go?.textContent ?? null, filled: Boolean(go && !go.classList.contains('af-btn--ghost')), say: li.querySelector('.af-pf-lcard-say')?.textContent ?? null }
  })
const only = (d: PlayerDetail, pro = true): Card => {
  const [card] = cardsOf(show(d, pro))
  cleanup()
  return card
}

const LINEUP = 'Set lineup in Sleeper'

/** The same league in the laptop table: what its last column offers, and the line under its name. */
type Row = { action: string; filled: boolean; say: string | null; tone: string | null; chip: string | null }
const tableOf = (c: HTMLElement): Row[] =>
  [...c.querySelectorAll('.af-pf-table tbody tr')].map((tr) => ({
    action: tr.querySelector('.af-pf-table-action')!.textContent ?? '',
    filled: Boolean(tr.querySelector('.af-pf-table-action .af-btn')),
    say: tr.querySelector('.af-pf-row-say')?.textContent ?? null,
    tone: tr.getAttribute('data-tone'),
    chip: tr.querySelector('.af-pf-slot')!.getAttribute('data-tone'),
  }))
const onlyRow = (d: PlayerDetail, pro = true, extra: Partial<React.ComponentProps<typeof PlayerFinder>> = {}): Row => {
  const [row] = tableOf(show(d, pro, extra))
  cleanup()
  return row!
}

afterEach(() => {
  cleanup()
  lang.language = 'en'
})

describe.each(SPORTS)('%s: the button says what the advice says', (sport) => {
  it('ruled out on your bench: never "Start him", even when his old projection beats a starter', () => {
    expect(only(detail(sport, [{ place: 'BENCH', over: { name: 'Rachaad White', delta: 6.1 } }], { status: 'IR' }))).toEqual({ button: LINEUP, filled: false, say: 'Leave him on your bench.' })
  })

  it('healthy in your lineup with nobody better behind him: never "Bench him"', () => {
    expect(only(detail(sport, [{ place: 'STARTER', bench: [{ name: 'Tank Bigsby', delta: -4 }] }]))).toEqual({ button: LINEUP, filled: false, say: 'Keep him in. Nobody on your bench projects higher.' })
  })

  it('ruled out in your lineup: take him out, and who for', () => {
    expect(only(detail(sport, [{ place: 'STARTER', bench: [{ name: 'Tank Bigsby', delta: -4 }] }], { status: 'Out' }))).toEqual({ button: 'Bench Example in Sleeper', filled: true, say: 'Take him out and start Tank Bigsby.' })
  })

  it('healthy in your lineup with someone better on the bench', () => {
    expect(only(detail(sport, [{ place: 'STARTER', bench: [{ name: 'Tank Bigsby', delta: 2.4, status: 'Questionable' }] }]))).toEqual({
      button: 'Bench Example in Sleeper',
      filled: true,
      say: 'Start Tank Bigsby instead. That is 2.4 more projected points. Tank Bigsby is questionable, so check again before his game.',
    })
  })

  it('on your bench and better than a starter', () => {
    expect(only(detail(sport, [{ place: 'BENCH', over: { name: 'Rachaad White', delta: 6.1 } }]))).toEqual({ button: 'Start Example in Sleeper', filled: true, say: 'Start him over Rachaad White. That is 6.1 more projected points.' })
  })

  it('on your bench and not better than any starter', () => {
    expect(only(detail(sport, [{ place: 'BENCH', over: { name: 'Rachaad White', delta: -1 } }]))).toEqual({ button: LINEUP, filled: false, say: 'Leave him on your bench.' })
  })

  it('questionable in your lineup: keep him, with somebody ready', () => {
    expect(only(detail(sport, [{ place: 'STARTER', bench: [{ name: 'Tank Bigsby', delta: -4 }] }], { status: 'Questionable' }))).toMatchObject({ button: LINEUP, filled: false, say: expect.stringContaining('have Tank Bigsby ready') })
  })

  it('doubtful: he is not expected to play, so never "Start him" and never "Keep him in"', () => {
    const bench = detail(sport, [{ place: 'BENCH', over: { name: 'Rachaad White', delta: 6.1 } }], { status: 'Doubtful' })
    expect(only(bench)).toEqual({ button: LINEUP, filled: false, say: 'Leave him on your bench.' })
    const starter = detail(sport, [{ place: 'STARTER', bench: [{ name: 'Tank Bigsby', delta: -4 }] }], { status: 'Doubtful' })
    expect(only(starter)).toEqual({ button: 'Bench Example in Sleeper', filled: true, say: 'Take him out and start Tank Bigsby.' })
    // Further down the page he is called what the report calls him, not "ruled out".
    const call = show(starter).querySelector('.af-pf-call')!
    expect(call.getAttribute('data-kind')).toBe('sit')
    expect(call.textContent).toContain('He is doubtful. Tank Bigsby is your best bench option here')
    expect(call.textContent).not.toContain('ruled out')
    cleanup()
    expect(only(detail(sport, [{ place: 'IR SLOT' }], { status: 'Doubtful' }))).toEqual({ button: LINEUP, filled: false, say: 'Leave him on IR.' })
    expect(show(detail(sport, [{ place: 'IR SLOT' }], { status: 'Doubtful' })).textContent).not.toMatch(/off IR/)
  })

  it('probable or available: he plays, so no "if he plays"', () => {
    for (const status of ['Probable', 'Available']) {
      const card = only(detail(sport, [{ place: 'BENCH', over: { name: 'Rachaad White', delta: 6.1 } }], { status }))
      expect(card, status).toMatchObject({ button: 'Start Example in Sleeper', filled: true })
      expect(card.say, status).not.toMatch(/^If he plays/)
    }
  })

  it('🛑 every injury word gets the answer /players/<name> gives', () => {
    const now = new Date(nowFor(sport))
    const leagues: League[] = [
      { place: 'STARTER', bench: [{ name: 'Lower', delta: -3 }] },
      { place: 'STARTER', bench: [{ name: 'Higher', delta: 3 }] },
      { place: 'BENCH', over: { name: 'Weaker', delta: 3 } },
      { place: 'BENCH' },
      { place: 'IR SLOT' },
      { place: 'TAXI' },
    ]
    for (const status of ['Active', 'Available', 'Probable', 'Questionable', 'Day-To-Day', 'GTD', 'Doubtful', 'Out', 'IR', '60-day IL', 'PUP', 'NFI', 'Suspension', 'Suspended', 'COV']) {
      const page = standingFor({
        sport, sourceAvailable: true, feedStale: false, ambiguous: false, now,
        fact: { status, type: 'Knee', reportedAt: new Date(now.getTime() - 3_600_000), fetchedAt: now, ageHours: 1, stale: false },
      })
      expect(lineupStanding(status, true), status).toBe(page.kind)
      for (const locked of [false, true]) {
        const d = detail(sport, leagues, { status })
        const theirs = buildYourLeagues({
          detail: d, leagueCount: leagues.length, locked, nowIso: nowFor(sport),
          facts: { sport, team: d.player.team, standing: page, schedule: { state: 'unknown', game: null, next: null, week: null } },
        })
        if (theirs.state !== 'ready') throw new Error(theirs.state)
        const mine = leagueCardAdvice({ detail: d, standing: lineupStanding(status, true), gameState: null, locked, nowIso: nowFor(sport) })
        expect(mine.size).toBe(leagues.length)
        for (const row of theirs.rows) expect(mine.get(row.leagueId), `${status} ${row.leagueId}`).toEqual({ place: row.place, advice: row.advice, act: row.act, doubt: row.doubt, link: row.link, idle: row.idle })
      }
    }
  })

  it('on IR: off it once he can play, left there while he is out', () => {
    expect(only(detail(sport, [{ place: 'IR SLOT' }]))).toMatchObject({ button: 'Move Example off IR in Sleeper', filled: true })
    expect(only(detail(sport, [{ place: 'IR SLOT' }], { status: 'Out' }))).toEqual({ button: LINEUP, filled: false, say: 'Leave him on IR.' })
  })

  it('no injury report and no numbers: no verdict and no made-up button', () => {
    const unknown = { injury: { available: false, reason: 'x' } } as Partial<PlayerDetail>
    expect(only(detail(sport, [{ place: 'STARTER', bench: 'unread' }], unknown))).toMatchObject({ button: LINEUP, filled: false, say: 'We can’t compare your bench in this league yet.' })
    expect(only(detail(sport, [{ place: 'BENCH' }], unknown))).toEqual({ button: LINEUP, filled: false, say: null })
  })

  it('without AF Pro: says he has to come out, or should play, and never names who', () => {
    const cases: Array<[League, string | null, Card]> = [
      [{ place: 'STARTER', bench: [{ name: 'Tank Bigsby', delta: -4 }] }, 'Out', { button: 'Bench Example in Sleeper', filled: true, say: 'Take him out of your lineup.' }],
      [{ place: 'BENCH', over: { name: 'Rachaad White', delta: 6.1 } }, null, { button: 'Start Example in Sleeper', filled: true, say: 'He projects higher than one of your starters.' }],
      // A better man on the bench is what AF Pro finds, so the free card stays quiet rather than hinting at it.
      [{ place: 'STARTER', bench: [{ name: 'Tank Bigsby', delta: 2.4 }] }, null, { button: LINEUP, filled: false, say: null }],
      [{ place: 'BENCH', over: { name: 'Rachaad White', delta: 6.1 } }, 'IR', { button: LINEUP, filled: false, say: 'Leave him on your bench.' }],
    ]
    for (const [league, status, want] of cases) {
      const c = show(detail(sport, [league], { status }), false)
      expect(cardsOf(c)[0]).toEqual(want)
      expect(c.querySelector('.af-pf-lcards, .af-pf-lcard')!.textContent).not.toMatch(/Bigsby|White|6\.1|2\.4/)
      cleanup()
    }
  })

  it('🛑 the cards and "Your call, league by league" never disagree', () => {
    const places: League[] = [
      { place: 'STARTER' },
      { place: 'STARTER', bench: [{ name: 'Lower', delta: -3 }] },
      { place: 'STARTER', bench: [{ name: 'Higher', delta: 3 }] },
      { place: 'STARTER', bench: [{ name: 'Hurt', delta: 5, status: 'Out' }] },
      { place: 'BENCH' },
      { place: 'BENCH', over: { name: 'Weaker', delta: 3 } },
      { place: 'BENCH', over: { name: 'Stronger', delta: -3 } },
    ]
    let compared = 0
    for (const status of [null, 'Questionable', 'Doubtful', 'Out', 'IR', 'Suspended', 'Probable', 'Day-To-Day']) {
      for (const team of [CLUB[sport][0], null]) {
        for (const live of sport === 'NFL' ? [false] : [false, true]) {
          for (const league of places) {
            const game = live ? { nextGames: { available: true, data: { kind: 'daily', games: [], gamesThisWeek: 3, live: { startTime: nowFor(sport), opponent: 'X', home: true } } } } : {}
            const c = show(detail(sport, [league], { status, team, ...game } as never))
            const [card] = cardsOf(c)
            const call = c.querySelector('.af-pf-call')!.getAttribute('data-kind')
            const verb = !card.filled ? 'nothing' : card.button!.startsWith('Start ') ? 'start' : card.button!.startsWith('Bench ') ? 'sit' : card.button
            const where = `${sport} ${JSON.stringify({ status, team, live, league })} -> ${JSON.stringify(card)}`
            expect(verb, where).toBe(call === 'sit' || call === 'start' ? call : 'nothing')
            // The laptop table: the same button for the same change, and never a settled word over one.
            const [row] = tableOf(c)
            if (card.filled) {
              expect(row, where).toEqual({ action: card.button, filled: true, say: card.say, tone: 'bad', chip: 'bad' })
              expect(c.textContent, where).not.toMatch(/Nothing to do|He is in your lineup in all/)
            } else expect(row!.filled, where).toBe(false)
            // The moves box and the table must not send him into a lineup the card keeps him out of.
            if (verb !== 'start' && league.place === 'BENCH') expect(c.textContent, where).not.toMatch(/Swap (Weaker|Stronger) out for Example/)
            compared += 1
            cleanup()
          }
        }
      }
    }
    expect(compared).toBe(sport === 'NFL' ? 112 : 224)
  })
})

describe('an injury word nobody has taught the app', () => {
  it('is never read as healthier than the chip beside his name', () => {
    const rank = { good: 0, warn: 1, bad: 2 }
    for (const status of ['I.L.', 'Susp', 'Sidelined', 'Elbow', 'Lower Body', 'Week-To-Week', 'LTIR', 'Undisclosed', 'Illness', 'Unavailable', 'injury reserve']) {
      const chip = readiness(status, true)!.tone
      const said = lineupTone(lineupStanding(status, true))!
      expect(rank[said], `${status}: chip ${chip}, advice ${said}`).toBeGreaterThanOrEqual(rank[chip])
      expect(said, status).not.toBe('good')
    }
    expect(lineupStanding('Out', false)).toBe('unsure')
  })
})

describe('when his game decides it', () => {
  it('football: his game has kicked off, so the card says so and offers no lineup button', () => {
    const d = detail('NFL', [{ place: 'BENCH', over: { name: 'Rachaad White', delta: 6.1 } }], { kickoffs: { ...KICKOFFS, PHI: '2026-12-30T19:00:00.000Z' } } as never)
    expect(only(d)).toEqual({ button: null, filled: false, say: 'His game has started, so this spot is locked.' })
  })

  it('football: the starter he would replace has kicked off', () => {
    const d = detail('NFL', [{ place: 'BENCH', over: { name: 'Rachaad White', delta: 6.1 } }], { kickoffs: { ...KICKOFFS, BUF: '2026-12-30T19:00:00.000Z' } } as never)
    expect(only(d)).toEqual({ button: LINEUP, filled: false, say: 'Rachaad White’s game has started, so you can’t swap them now.' })
    expect(only(d, false)).toEqual({ button: LINEUP, filled: false, say: null })
  })

  it('football: a bye is not a healthy week — take him out, and never start him', () => {
    const teams = 'ARI ATL BAL BUF CAR CHI CIN CLE DAL DEN DET GB HOU IND JAX KC LAC LAR LV MIA MIN NE NO NYG NYJ PIT SEA SF'.split(' ')
    const bye = { kickoffs: Object.fromEntries(teams.map((t) => [t, KICKOFFS.BUF])), scheduleWeek: { week: 9, season: 2026 }, kickoffsUnresolved: 0 } as never
    const c = show(detail('NFL', [{ place: 'STARTER', bench: [{ name: 'Tank Bigsby', delta: -4 }] }], bye))
    expect(cardsOf(c)[0]).toEqual({ button: 'Bench Example in Sleeper', filled: true, say: 'Take him out and start Tank Bigsby.' })
    expect(c.querySelector('.af-pf-call-why')!.textContent).toMatch(/^He has no game this week\. Tank Bigsby is your best bench option here/)
    cleanup()
    expect(only(detail('NFL', [{ place: 'BENCH', over: { name: 'Rachaad White', delta: 6.1 } }], bye))).toEqual({ button: LINEUP, filled: false, say: 'Leave him on your bench.' })
  })

  it('basketball: while he is on the court nothing can move', () => {
    const live = { nextGames: { available: true, data: { kind: 'daily', games: [], gamesThisWeek: 3, live: { startTime: NOW, opponent: 'BOS', home: true } } } } as never
    const c = show(detail('NBA', [{ place: 'STARTER', bench: [{ name: 'Tank Bigsby', delta: 3 }] }], live))
    expect(cardsOf(c)[0]).toEqual({ button: null, filled: false, say: 'His game has started, so this spot is locked.' })
    expect(c.querySelector('.af-pf-call-why')!.textContent).toBe('His game has started — nothing can move now.')
  })
})

describe('across leagues', () => {
  it('baseball in December: no lineup to set, so no start or sit button', () => {
    const d = detail('MLB', [{ place: 'BENCH', over: { name: 'Weaker', delta: 3 } }])
    expect(cardsOf(show(d, true, { nowIso: NOW }))[0]).toEqual({ button: LINEUP, filled: false, say: null })
  })

  it('his points show on the card only while he can score them', () => {
    const place = (status: string | null) => show(detail('NBA', [{ place: 'STARTER' }], { status })).querySelector('.af-pf-lcard')!.textContent
    expect(place(null)).toContain('20.0 pts')
    cleanup()
    expect(place('Out')).not.toMatch(/pts/)
  })

  it('the league that needs a change comes first', () => {
    const c = show(detail('NBA', [{ place: 'STARTER', bench: [{ name: 'Lower', delta: -3 }] }, { place: 'BENCH', over: { name: 'Weaker', delta: 3 } }]))
    expect(cardsOf(c).map((x) => x.filled)).toEqual([true, false])
  })

  it('best ball and taxi get no start or sit button', () => {
    expect(only(detail('NFL', [{ place: 'BENCH', bestBall: true, over: { name: 'Weaker', delta: 3 } }]))).toEqual({ button: null, filled: false, say: null })
    expect(only(detail('NFL', [{ place: 'TAXI', over: { name: 'Weaker', delta: 3 } }]))).toEqual({ button: LINEUP, filled: false, say: 'Players on a taxi squad do not score.' })
  })

  it('a football team’s defense is "them"', () => {
    const d = detail('NFL', [{ place: 'STARTER', bench: [{ name: 'Tank Bigsby', delta: -4 }] }])
    d.player.position = 'DEF'
    expect(only(d).say).toBe('Keep them in. Nobody on your bench projects higher.')
  })

  it('Spanish: the button and the line change language together', () => {
    lang.language = 'es'
    expect(only(detail('NBA', [{ place: 'STARTER', bench: [{ name: 'Tank Bigsby', delta: -4 }] }], { status: 'Out' }))).toEqual({ button: 'Mandar a Example a la banca en Sleeper', filled: true, say: 'Sácalo y alinea a Tank Bigsby.' })
    const live = { nextGames: { available: true, data: { kind: 'daily', games: [], gamesThisWeek: 3, live: { startTime: NOW, opponent: 'BOS', home: true } } } } as never
    expect(show(detail('NBA', [{ place: 'STARTER' }], live)).querySelector('.af-pf-call-why')!.textContent).toBe('Su partido ya empezó: ya no se puede mover nada.')
  })
})

/** A league where nobody has him, as the page's free-agent read lists it. */
const FREE = {
  bidsLocked: false,
  rows: [{ leagueId: 'F1', leagueName: 'Open League', platform: 'sleeper', bid: null, room: null, note: null,
    claim: { href: 'https://sleeper.com/leagues/555/players', label: 'Open in Sleeper', platformLabel: 'Sleeper', screen: 'Waivers', external: true } }],
}

describe.each(SPORTS)('%s: his numbers, when he scores none', (sport) => {
  const bench = [{ name: 'Tank Bigsby', delta: -4 }]

  it('out: the projection he had is nowhere on the page, and the man for him is worth all he scores', () => {
    for (const status of ['Out', 'Doubtful']) {
      const c = show(detail(sport, [{ place: 'STARTER', bench }], { status, projection: { available: true, data: { points: 20, week: 17, season: '2026' } } as never }))
      expect(c.textContent, status).not.toContain('20.0')
      expect(c.textContent, status).not.toContain('-4.0')
      // The bench man is green on his own 16 points, though he projected below the man who is out.
      expect(c.querySelector('.af-pf-swap-pts')!.getAttribute('data-better'), status).toBe('true')
      cleanup()
    }
    // Healthy, it is all still there.
    expect(show(detail(sport, [{ place: 'STARTER', bench }])).textContent).toContain('20.0')
  })

  it('out with nobody to come in: a free agent below his old projection is still worth picking up', () => {
    const moves = (delta: number) => ({
      available: true,
      data: [{ leagueId: 'L0', leagueName: 'League 0', platform: 'sleeper', projectionWeek: 17, affectedProjection: 20, sport,
        claimTarget: { kind: 'provider', provider: 'sleeper', url: 'https://sleeper.com/leagues/100/players' },
        freeAgents: [{ playerId: 'fa', name: 'Tyler Allgeier', position: 'RB', team: CLUB[sport][1], projectedPoints: 20 + delta, delta }] }],
    }) as never
    const out = show(detail(sport, [{ place: 'STARTER', bench: [] }], { status: 'Out', recommendedMoves: moves(-8) }))
    expect(cardsOf(out)[0]!.say).toBe('Nobody on your bench can come in. Pick up Tyler Allgeier.')
    cleanup()
    expect(cardsOf(show(detail(sport, [{ place: 'STARTER', bench: [] }], { recommendedMoves: moves(-8) })))[0]!.say).toBe('Keep him in. Nobody on your bench projects higher.')
  })

  it('no game today, or this week: it says so where "0.0" stood', () => {
    for (const [idle, words] of [['day', 'No game today'], ['week', 'No game this week']] as const) {
      const c = show(detail(sport, [{ place: 'STARTER', idle, bench: [] }]))
      expect(c.querySelector('.af-pf-lcard')!.textContent).toContain(words)
      expect(c.textContent).not.toMatch(/(^|[^\d.])0\.0([^\d]|$)/)
      cleanup()
    }
  })

  it('no game today and a bench man who plays: start him, for what he scores', () => {
    const c = show(detail(sport, [{ place: 'STARTER', idle: 'day', bench: [{ name: 'Tank Bigsby', delta: 12 }] }]))
    expect(cardsOf(c)[0]).toMatchObject({ filled: true, say: expect.stringContaining('Start Tank Bigsby instead.') })
    expect(c.querySelector('.af-pf-call-why')!.textContent).toMatch(/^He has no game today\. Tank Bigsby projects /)
  })

  it('locked by AllFantasy: said plainly, and no start or sit button', () => {
    const locked = (l: League['locked'], place: Place = 'STARTER') => {
      const c = show(detail(sport, [{ place, locked: l, platform: 'allfantasy', bench: [], over: { name: 'Weaker', delta: 9 } }]))
      const got = { ...cardsOf(c)[0]!, kind: c.querySelector('.af-pf-call')!.getAttribute('data-kind') }
      cleanup()
      return got
    }
    expect(locked('day')).toEqual({ button: null, filled: false, say: 'His game has started, so this spot is locked.', kind: 'locked' })
    expect(locked('week')).toEqual({ button: null, filled: false, say: 'His first game this week has started, so he is locked until next week.', kind: 'locked' })
    expect(locked('league', 'BENCH')).toEqual({ button: null, filled: false, say: 'Lineups are locked in this league right now.', kind: 'locked' })
  })

  it('free in a league: a filled Add for a man who plays, an outlined one with the reason for a man who will not', () => {
    const add = (status: string | null) => {
      const c = show(detail(sport, [], { status }), true, { freeAgentBids: FREE as never })
      const got = cardsOf(c)[0]!
      cleanup()
      return got
    }
    expect(add(null)).toMatchObject({ filled: true, say: null })
    expect(add('Questionable')).toMatchObject({ filled: true, say: null })
    expect(add('Doubtful')).toMatchObject({ filled: false, say: 'He is doubtful, so he will probably not play.' })
    expect(add('Out')).toMatchObject({ filled: false, say: 'He is ruled out right now.' })
  })

  it('in Spanish, all of it', () => {
    lang.language = 'es'
    const card = (l: League) => {
      const c = show(detail(sport, [l]))
      const text = c.querySelector('.af-pf-lcard')!.textContent! + (c.querySelector('.af-pf-call')?.textContent ?? '')
      cleanup()
      return text
    }
    expect(card({ place: 'STARTER', idle: 'day', bench: [] })).toContain('Hoy no juega')
    expect(card({ place: 'STARTER', idle: 'week', bench: [{ name: 'Tank Bigsby', delta: 12 }] })).toMatch(/No juega esta semana.*Tank Bigsby proyecta/)
    expect(card({ place: 'STARTER', locked: 'week', bench: [] })).not.toMatch(/locked|started/i)
    expect(cardsOf(show(detail(sport, [], { status: 'Doubtful' }), true, { freeAgentBids: FREE as never }))[0]!.say).toBe('Es muy dudoso, así que probablemente no juegue.')
  })
})

/*
 * The laptop's screen, 2027-01-01. Its league table worked out its own word, and had none for a starter who should
 * come out: a man ruled out in your lineup read "Nothing to do" in green, in every sport, while the phone said to
 * bench him. So did the two boxes beside it.
 */
describe.each(SPORTS)('%s: the laptop table says what the phone card says', (sport) => {
  const bench = [{ name: 'Tank Bigsby', delta: -4 }]

  it('🛑 ruled out in your lineup: take him out, in red, in all leagues and in one', () => {
    const out = detail(sport, [{ place: 'STARTER', bench }], { status: 'Out' })
    const want = { action: 'Bench Example in Sleeper', filled: true, say: 'Take him out and start Tank Bigsby.', tone: 'bad', chip: 'bad' }
    expect(onlyRow(out)).toEqual(want)
    expect(onlyRow(out, true, { selectedLeagueId: 'L0' })).toEqual(want)
  })

  it('🛑 the verdict and the moves box do not call that lineup right', () => {
    const c = show(detail(sport, [{ place: 'STARTER', bench }, { place: 'STARTER', bench: [] }], { status: 'Out' }))
    expect(c.querySelector('.af-pf-verdict-headline')!.textContent).toBe('Your lineup needs a change in 2 of 2 leagues.')
    // Its list of leagues wears the same color as the table, not green for every starter.
    expect([...c.querySelectorAll('.af-pf-verdict-row')].map((r) => r.getAttribute('data-need'))).toEqual(['change', 'change'])
    expect(c.querySelector('.af-pf-moves')).toBeNull()
    expect(c.textContent).not.toMatch(/Nothing to do/)
    cleanup()
    const one = show(detail(sport, [{ place: 'STARTER', bench }], { status: 'Out' }), true, { selectedLeagueId: 'L0' })
    expect(one.querySelector('.af-pf-verdict-headline')!.textContent).toBe('Take him out and start Tank Bigsby.')
  })

  it('healthy and right where he is: still "Nothing to do", in green, with no extra line', () => {
    const c = show(detail(sport, [{ place: 'STARTER', bench }]))
    expect(tableOf(c)[0]).toEqual({ action: 'Nothing to do', filled: false, say: null, tone: 'good', chip: 'good' })
    expect(c.querySelector('.af-pf-moves')!.textContent).toContain('Nothing to do')
    expect(c.querySelector('.af-pf-verdict-headline')!.textContent).toBe('He is in your lineup in all 1 league you roster him.')
  })

  it('questionable: keep him, with somebody ready, in amber', () => {
    expect(onlyRow(detail(sport, [{ place: 'STARTER', bench }], { status: 'Questionable' }))).toMatchObject({ action: LINEUP, filled: false, say: expect.stringContaining('have Tank Bigsby ready'), tone: 'warn', chip: 'warn' })
  })

  it('on IR: off it once he can play, left there while he is out', () => {
    expect(onlyRow(detail(sport, [{ place: 'IR SLOT' }]))).toMatchObject({ action: 'Move Example off IR in Sleeper', filled: true, tone: 'warn' })
    expect(onlyRow(detail(sport, [{ place: 'IR SLOT' }], { status: 'Out' }))).toMatchObject({ action: 'On IR — no report says otherwise', filled: false, say: null })
  })

  it('without AF Pro: he has to come out, and not a word on who for', () => {
    const c = show(detail(sport, [{ place: 'STARTER', bench }], { status: 'Out' }), false)
    expect(tableOf(c)[0]).toMatchObject({ action: 'Bench Example in Sleeper', filled: true, say: 'Take him out of your lineup.' })
    expect(c.querySelector('.af-pf-table')!.textContent).not.toMatch(/Bigsby/)
  })
})

describe('the laptop table, across leagues', () => {
  it('the league that needs a change is the first row', () => {
    const c = show(detail('NBA', [{ place: 'STARTER', bench: [{ name: 'Lower', delta: -3 }] }, { place: 'STARTER', bench: [{ name: 'Higher', delta: 3 }] }]))
    expect(tableOf(c).map((r) => r.tone)).toEqual(['bad', 'good'])
    expect(c.querySelector('.af-pf-verdict-headline')!.textContent).toBe('Your lineup needs a change in 1 of 2 leagues.')
  })

  it('best ball has no lineup to set, and a game that has started locks him', () => {
    expect(onlyRow(detail('NFL', [{ place: 'STARTER', bestBall: true }], { status: 'Out' }))).toMatchObject({ action: 'Nothing to do', filled: false, say: null })
    const live = { nextGames: { available: true, data: { kind: 'daily', games: [], gamesThisWeek: 3, live: { startTime: NOW, opponent: 'BOS', home: true } } } } as never
    expect(onlyRow(detail('NBA', [{ place: 'STARTER' }], live))).toMatchObject({ action: 'Nothing to do', say: 'His game has started, so this spot is locked.' })
  })

  it('Spanish, and no other manager gets advice about his own lineup', () => {
    lang.language = 'es'
    const d = detail('NHL', [{ place: 'STARTER', bench: [{ name: 'Tank Bigsby', delta: -4 }] }, { place: 'STARTER' }], { status: 'Out' })
    if (d.leagues.available) d.leagues.data[1] = { ...d.leagues.data[1]!, isYours: false }
    if (d.impact.available) d.impact.data.pop()
    const c = show(d)
    expect(tableOf(c)[0]).toMatchObject({ action: 'Mandar a Example a la banca en Sleeper', say: 'Sácalo y alinea a Tank Bigsby.', tone: 'bad' })
    expect(tableOf(c)[1]).toMatchObject({ say: null, tone: 'other' })
    expect(c.querySelector('.af-pf-verdict-headline')!.textContent).toBe('Tu alineación necesita un cambio en 1 de 1 liga.')
  })
})
