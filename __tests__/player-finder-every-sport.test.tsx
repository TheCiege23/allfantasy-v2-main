/**
 * Player Finder for a basketball, hockey, baseball or college player (2026-12-30), in English and Spanish.
 *
 * Before: "no game on the schedule for DENVER NUGGETS in week 0", an empty snap-share tile, an empty
 * position-rank tile, a season card asking for weekly projections, and raw stat keys. After: his next games by
 * date, the season line his public page shows, projections in plain words, and no football-only box.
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
import { seasonName } from '@/components/core-app/player-finder/PlayerSeasonLine'
import { NO_DATED_GAME_REASON } from '@/lib/core-app/finderNextGames'
import type { PlayerDepth } from '@/lib/core-app/playerDepth'
import type { PlayerDetail } from '@/lib/core-app/playerFinder'

/** Wednesday 2026-12-30, 3:00pm ET. */
const NOW = '2026-12-30T20:00:00.000Z'
const BOS = { startTime: '2027-01-01T00:30:00.000Z', opponent: 'BOS', home: false }
const MIA = { startTime: '2027-01-03T02:00:00.000Z', opponent: 'MIA', home: true }
const PHX = { startTime: '2027-01-05T02:00:00.000Z', opponent: 'PHX', home: true }

const slot = (leagueId: string, leagueName: string, s: string) => ({
  leagueId, leagueName, platform: 'sleeper', format: null, platformLeagueId: '1', season: 2026, slot: s, isYours: true, owner: null,
})

function detail(over: Partial<PlayerDetail> = {}, player: Partial<PlayerDetail['player']> = {}): PlayerDetail {
  return {
    player: {
      externalId: '15', sport: 'NBA', source: 'rolling_insights', sleeperId: '1658', name: 'Nikola Jokic', position: 'C', team: 'DENVER NUGGETS',
      imageUrl: null, number: 15, rosteredIn: 0, platforms: [], ...player,
    },
    identityResolved: true,
    bio: { height: null, weight: null, age: 31, college: null },
    injury: { available: false, reason: 'no injury designation on file — which is not the same as healthy' },
    seasonStats: {
      available: true,
      data: [{ season: '2026', stats: { games_played: '31', points: '730', total_rebounds: '390', assists: '310' } }],
    },
    leagues: { available: true, data: [] },
    projection: { available: false, reason: 'this week’s projection feed does not carry this player' },
    afBaseline: { available: true, data: { pointsPerGame: 58.24, season: 2026 } },
    game: { available: true, data: { kickoff: BOS.startTime, opponent: 'BOS', home: false, week: 0, season: 2026, preseason: false } },
    nextGames: { available: true, data: { kind: 'daily', games: [BOS, MIA, PHX], gamesThisWeek: 3, live: null } },
    kickoffs: {},
    scheduleWeek: null,
    kickoffsUnresolved: 0,
    snapShare: { available: false, reason: 'no games on file' },
    positionRank: { available: false, reason: 'a rank needs this player to appear in the projection set, and he does not' },
    impact: { available: true, data: [] },
    recommendedMoves: { available: true, data: [] },
    freshness: { label: '12m ago', stale: false },
    rosterCoverage: { unmatched: [] },
    ...over,
  } as unknown as PlayerDetail
}

const DEPTH: PlayerDepth = {
  season: { available: false, reason: 'No weekly projections or stat lines on file for this player.' },
  nextGame: { available: false, reason: 'x' },
  upcoming: { available: false, reason: 'x' },
  news: { available: false, reason: 'No recent item mentions this player.' },
  leagueValues: null,
  restOfSeason: { available: true, data: { points: 2795, games: 48 } },
}

function show(d: PlayerDetail, extra: Partial<React.ComponentProps<typeof PlayerFinder>> = {}) {
  return render(<PlayerFinder query={d.player.name} matches={[d.player]} detail={d} leagueCount={3} nowIso={NOW} depth={DEPTH} {...extra} />).container
}
const tiles = (c: HTMLElement) => [...c.querySelectorAll('.af-pf-tile')].map((t) => t.textContent ?? '')
const next = (c: HTMLElement) => c.querySelector('.af-pf-next')?.textContent ?? ''

afterEach(() => {
  cleanup()
  lang.language = 'en'
})

describe('his next games', () => {
  it('leads with the next one by date and clock, then the ones after it, then this week’s count', () => {
    const c = show(detail())
    expect(c.querySelector('.af-pf-next-game')?.textContent).toBe('@ BOS · Thu 12/31 · 7:30p ET')
    expect([...c.querySelectorAll('.af-pf-next-dates li')].map((li) => [...li.children].map((x) => x.textContent))).toEqual([
      ['Sat 1/2', 'vs MIA', '9:00p ET'],
      ['Mon 1/4', 'vs PHX', '9:00p ET'],
    ])
    expect(c.querySelector('.af-pf-next-count')?.textContent).toBe('3 games this week')
    expect(c.textContent).not.toMatch(/week 0|no game on the schedule/i)
  })

  it('says he is playing now, and keeps the next game below it', () => {
    const c = show(detail({ nextGames: { available: true, data: { kind: 'daily', games: [MIA], gamesThisWeek: 3, live: BOS } } }), { nowIso: '2027-01-01T01:30:00.000Z' })
    expect(c.querySelector('.af-pf-next h3')?.textContent).toBe('Playing now')
    expect(c.querySelector('.af-pf-next-game')?.textContent).toBe('@ BOS · started 7:30p ET')
    expect(c.querySelectorAll('.af-pf-next-dates li')).toHaveLength(1)
  })

  it('says why when there is none, in the reader’s language', () => {
    const none = detail({ nextGames: { available: false, reason: NO_DATED_GAME_REASON }, game: { available: false, reason: NO_DATED_GAME_REASON } })
    expect(next(show(none))).toContain('no upcoming game is on file for his club')
    cleanup()
    lang.language = 'es'
    expect(next(show(none))).toContain('no hay ningún próximo partido registrado para su equipo')
  })
})

describe('his season and his projections', () => {
  it('shows the four numbers his position is judged on, under the season’s own name', () => {
    const c = show(detail())
    const card = c.querySelector('[data-testid="pf-season-line"]')!
    expect(card.querySelector('h3')?.textContent).toBe('2026-27 season')
    const line = [...card.querySelector('.af-pf-season-stats-row')!.children].map((d) => d.textContent)
    expect(line).toHaveLength(4)
    expect(line[0]).toMatch(/31$/)
    expect(line[1]).toMatch(/23\.5$/)
  })

  it('names a season the way each sport does', () => {
    expect([seasonName('NBA', '2026'), seasonName('NHL', '2099'), seasonName('MLB', '2026'), seasonName('NBA', '2025-26')]).toEqual(['2026-27', '2099-00', '2026', '2025-26'])
  })

  it('projects a game and the rest of the season in plain words, with the real games left', () => {
    const t = tiles(show(detail()))
    expect(t.some((x) => x.includes('58.2') && x.includes('Projected fantasy points') && x.includes('2026-27 season'))).toBe(true)
    expect(t.some((x) => x.includes('2,795') && x.includes('Rest of season') && x.includes('48 games left'))).toBe(true)
  })

  it('draws no football-only box: no snap share, no empty position rank, no weekly season card', () => {
    const c = show(detail())
    expect(tiles(c).join(' ')).not.toMatch(/snap|pos rank|week 0/i)
    expect(c.textContent).not.toContain('No weekly projections or stat lines on file for this player.')
    expect(c.textContent).not.toMatch(/total_rebounds|games_played/)
  })

  it('a college player with no season stats still gets his projections, and no empty stat grid', () => {
    const c = show(detail({ seasonStats: { available: false, reason: 'no season statistics ingested for this player' } }, { sport: 'NCAAB', team: 'Creighton University' }))
    const card = c.querySelector('[data-testid="pf-season-line"]')!
    // Phones only: a computer shows the same numbers as tiles.
    expect(card.className).toContain('af-pf-m-only')
    expect(card.querySelector('h3')?.textContent).toMatch(/^Projected fantasy points/)
    expect([...card.querySelectorAll('.af-pf-season-stats-row > div')].map((d) => d.textContent)).toEqual(['Per game58.2', 'Rest of season2,79548 games left'])
  })

  it('draws no card at all when there is nothing to put in it', () => {
    const empty = detail({
      seasonStats: { available: false, reason: 'no season statistics ingested for this player' },
      afBaseline: { available: false, reason: 'no season baseline is stored for this player' },
    })
    expect(show(empty, { depth: { ...DEPTH, restOfSeason: undefined } }).querySelector('[data-testid="pf-season-line"]')).toBeNull()
  })
})

describe('an injured player on game day', () => {
  const hurt = (s: string) =>
    detail({
      injury: { available: true, data: { status: 'Questionable', description: 'Ankle', reportedAt: null } } as PlayerDetail['injury'],
      leagues: { available: true, data: [slot('L1', 'Hoops', s)] } as PlayerDetail['leagues'],
    })
  const banner = (c: HTMLElement) => c.querySelector('.af-pf-gameday')

  it('says when he plays, and claims nothing about a lineup lock', () => {
    const c = show(hurt('STARTER'))
    expect(banner(c)?.querySelector('.af-pf-gameday-game')?.textContent).toBe('@ BOS · Thu 12/31 7:30p ET')
    expect(banner(c)?.querySelector('.af-pf-gameday-sum')?.textContent).toBe('Starting in 1 of your leagues — check Jokic before his game starts.')
    // Some of these leagues lock a player at his game and some lock the week; we hold neither.
    expect(c.textContent).not.toMatch(/lock|kickoff|kicked off/i)
  })

  it('has its own words on the bench and once the game has started', () => {
    expect(banner(show(hurt('BENCH')))?.textContent).toContain('On your bench in 1 league — nothing to move before his game.')
    cleanup()
    expect(banner(show(hurt('STARTER'), { nowIso: '2027-01-01T01:30:00.000Z' }))?.textContent).toContain('His game has started — Jokic is in your lineup in 1 league.')
  })
})

describe('in Spanish', () => {
  it('every new line is translated, dates included', () => {
    lang.language = 'es'
    const c = show(detail())
    expect(next(c)).toContain('@ BOS · jue 31/12 · 7:30p ET')
    expect(next(c)).toContain('3 partidos esta semana')
    expect(c.querySelector('[data-testid="pf-season-line"] h3')?.textContent).toBe('Temporada 2026-27')
    const t = tiles(c).join(' ')
    expect(t).toContain('Puntos fantasy proyectados')
    expect(t).toContain('Resto de temporada')
    expect(t).toContain('Quedan 48 partidos')
    const mine = [next(c), c.querySelector('[data-testid="pf-season-line"]')?.textContent, t].join(' ')
    expect(mine).not.toMatch(/\b(games?|season|week|Thu|Sat|Mon|Projected|Rest of|Per game|points|rebounds|assists)\b/)
  })
})

describe('football is unchanged', () => {
  it('keeps its tiles, its weekly season card and its lock words', () => {
    const nfl = detail(
      {
        nextGames: undefined,
        injury: { available: true, data: { status: 'Questionable', description: null, reportedAt: null } } as PlayerDetail['injury'],
        leagues: { available: true, data: [slot('L1', 'Gridiron', 'STARTER')] } as PlayerDetail['leagues'],
        seasonStats: { available: false, reason: 'none' },
        afBaseline: undefined,
      },
      { sport: 'NFL', name: 'Dalton Kincaid', position: 'TE', team: 'BUF' },
    )
    const c = show(nfl, { depth: { ...DEPTH, restOfSeason: undefined } })
    expect(tiles(c).join(' ')).toMatch(/Snap share/)
    expect(tiles(c).join(' ')).toMatch(/Pos rank/)
    expect(c.querySelector('[data-testid="pf-season-line"]')).toBeNull()
    expect(c.querySelector('.af-pf-next-dates')).toBeNull()
    expect(c.querySelector('.af-pf-gameday-sum')?.textContent).toMatch(/before kickoff/)
  })
})
