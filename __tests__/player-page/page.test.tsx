/**
 * @vitest-environment jsdom
 *
 * The page itself: what a signed-out visitor sees, what a signed-in one gets on top, and what Google reads.
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { PlayerPageData } from '@/lib/player-page/loadPlayerPage'

const h = vi.hoisted(() => ({
  session: null as unknown,
  page: null as unknown,
  getPlayerDetail: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT ${url}`)
  }),
  leagueList: vi.fn(),
  depth: vi.fn(),
}))

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => h.session) }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/players/saquon-barkley-nfl-4866',
  useSearchParams: () => new URLSearchParams(),
  permanentRedirect: h.redirect,
  notFound: () => {
    throw new Error('NOT FOUND')
  },
}))
vi.mock('next/link', () => ({
  default: ({ href, children, prefetch: _prefetch, ...rest }: { href: string; children: ReactNode; prefetch?: boolean }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/league-report/language', () => ({ reportLanguage: vi.fn(async (asked?: string) => (asked === 'es' ? 'es' : 'en')) }))
vi.mock('@/lib/dashboard/get-dashboard-league-list', () => ({ getDashboardLeagueListForUser: h.leagueList }))
vi.mock('@/lib/core-app/corePaywall', () => ({ resolveCoreDepth: h.depth }))
vi.mock('@/lib/core-app/afIntelligenceWithhold', () => ({ afIntelligenceFor: (d: unknown) => d }))
vi.mock('@/lib/core-app/playerFinder', () => ({
  resolvePublicPlayer: vi.fn(async () => ({ name: 'Saquon Barkley', sport: 'NFL', sleeperId: '4866', source: 'sleeper', externalId: '4866', playerReference: 'NFL:4866' })),
  getPlayerDetail: h.getPlayerDetail,
}))
vi.mock('@/lib/player-page/loadPlayerPage', () => ({ loadPlayerPage: vi.fn(async () => h.page) }))

const SLUG = 'saquon-barkley-nfl-4866'
const none = { available: false }

function barkley(): PlayerPageData {
  return {
    detail: { player: { name: 'Saquon Barkley', team: 'PHI', position: 'RB', imageUrl: null }, bio: { height: null, weight: null, college: 'Penn State' }, seasonStats: none, projection: none },
    facts: {
      name: 'Saquon Barkley',
      sport: 'NFL',
      position: 'RB',
      team: 'Philadelphia Eagles',
      isTeam: false,
      standing: { kind: 'ir', wording: null, reason: { kind: 'injury', words: 'neck', part: 'de cuello', upkeep: false }, reportedAt: null },
      schedule: { state: 'upcoming', game: { at: '2027-01-03T21:25:00Z', home: false, opponent: 'San Francisco 49ers', week: 17, timeSet: true, exhibition: false }, next: null, week: 17 },
      hasPlayed: true,
      inThisGame: false,
      projection: null,
      lastPlayedOn: null,
      checkedAt: null,
    },
    season: null,
    teammates: { kind: 'position', rows: [{ name: 'Tank Bigsby', href: '/players/tank-bigsby-nfl-9225', standing: { kind: 'clear', wording: null, reason: { kind: 'none' }, reportedAt: null } }] },
  } as unknown as PlayerPageData
}

const KICKOFF = '2027-01-03T21:25:00Z'
const league = (id: string, leagueName: string, over: Record<string, unknown> = {}) => ({
  leagueId: id, leagueName, platform: 'sleeper', sport: 'NFL', format: null, platformLeagueId: '123456789012345678', season: 2026, teamExternalId: '3', slot: 'STARTER', isYours: true, owner: null, bestBall: false, ...over,
})
const impact = (id: string, leagueName: string, over: Record<string, unknown> = {}) => ({
  leagueId: id, leagueName, platform: 'sleeper', sport: 'NFL', platformLeagueId: '123456789012345678', season: 2026, teamExternalId: '3', swapRosterId: null, slot: 'STARTER', exactSlot: 'RB', slotConfirmed: true, isStarting: true,
  afPoints: { available: true, data: { points: 12, matchedKeys: null, scoredKeys: null } },
  replacements: { available: true, data: [{ playerId: '8', name: 'Jaylen Warren', position: 'RB', team: 'PIT', afPoints: 10, delta: -2, injuryStatus: null, from: 'BENCH' }] },
  startOver: null, ...over,
})
/** His place in one visitor's leagues. */
const leagueDetail = (slots: unknown[], impacts: unknown[], over: Record<string, unknown> = {}) => ({
  player: { externalId: '4866', sleeperId: '4866', name: 'Saquon Barkley', position: 'RB', team: 'PHI', imageUrl: null, number: 26, rosteredIn: null, platforms: [], sport: 'NFL', source: 'sleeper' },
  bio: { height: null, weight: null, age: 29, college: null },
  seasonStats: none, projection: none, snapShare: none, positionRank: none, recommendedMoves: none,
  leagues: { available: true, data: slots },
  rosterCoverage: { unmatched: [] },
  kickoffs: { PHI: KICKOFF, PIT: KICKOFF },
  impact: { available: true, data: impacts },
  ...over,
})
const LOCKED = { depth: 'player_depth', label: 'Player depth', unlocked: false, planName: 'AF Pro', upgradePath: '/upgrade?plan=pro', preLaunchFree: false }

const params = (slug = SLUG, lang?: string) => ({ params: Promise.resolve({ slug }), searchParams: Promise.resolve(lang ? { lang } : {}) })

async function open(slug?: string, lang?: string) {
  const { default: Page } = await import('@/app/players/[slug]/page')
  return render(await Page(params(slug, lang)))
}

beforeEach(() => {
  h.session = null
  h.page = barkley()
  h.redirect.mockClear()
  h.leagueList.mockReset()
  h.leagueList.mockResolvedValue({ leagues: [{ id: 'L1', sport: 'NFL' }, { id: 'L2', sport: 'NBA' }, { id: 'L3', sport: 'NFL' }] })
  h.depth.mockReset()
  h.depth.mockResolvedValue({ unlocked: true })
  h.getPlayerDetail.mockReset()
  h.getPlayerDetail.mockResolvedValue(leagueDetail([league('L1', 'Dynasty Dragons')], [impact('L1', 'Dynasty Dragons')]))
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('signed out', () => {
  it('asks the question in the only heading of its level and answers it first', async () => {
    const { container } = await open()
    expect(screen.getAllByRole('heading', { level: 1 }).map((n) => n.textContent)).toEqual(['Is Saquon Barkley playing this week?'])
    expect(within(screen.getByTestId('player-answer')).getByText('No')).toBeInTheDocument()
    expect(container.textContent).toContain('so he will miss Week 17')
    expect(screen.getByRole('link', { name: /Tank Bigsby/ })).toHaveAttribute('href', '/players/tank-bigsby-nfl-9225')
  })

  it('keeps the light and dark switch in its top bar, for a visitor and for a member', async () => {
    for (const session of [null, { user: { id: 'u1', email: null } }]) {
      h.session = session
      await open()
      expect(within(screen.getByRole('navigation', { name: 'AllFantasy' })).getByRole('button', { name: /^Current theme: / })).toBeEnabled()
      cleanup()
    }
  })

  it('offers the import, reads nothing about leagues, and records the visit', async () => {
    await open()
    expect(screen.getByTestId('player-page-cta').getAttribute('href')).toMatch(/^\/signup\?.*import/)
    expect(screen.queryByTestId('your-leagues')).toBeNull()
    expect(h.getPlayerDetail).not.toHaveBeenCalled()
    await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/analytics/track', expect.anything()))
  })

  it('describes the player to search engines with his full team name', async () => {
    const { container } = await open()
    const graph = JSON.parse(container.querySelector('script[type="application/ld+json"]')!.textContent!)['@graph']
    expect(graph[0]).toMatchObject({ '@type': 'Person', name: 'Saquon Barkley', jobTitle: 'running back', memberOf: { name: 'Philadelphia Eagles' } })
  })

  it('finds another player and links to him, in the page’s language', async () => {
    const row = { id: 'x', name: 'Jahmyr Gibbs', position: 'RB', team: 'DET', sport: 'NFL', source: 'sleeper', slug: 'jahmyr-gibbs-nfl-9221' }
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(String(url).includes('/search') ? [row] : {}))))
    await open(SLUG, 'es')
    fireEvent.change(screen.getByTestId('player-find-input'), { target: { value: 'gibbs' } })
    expect(await screen.findByRole('link', { name: /Jahmyr Gibbs/ })).toHaveAttribute('href', '/players/jahmyr-gibbs-nfl-9221?lang=es')
  })
})

describe('signed in', () => {
  const mine = () => screen.getByTestId('your-leagues')
  beforeEach(() => {
    h.session = { user: { id: 'u1', email: null } }
  })

  it('puts his place in the visitor’s own leagues right after the answer, without the sign-up button', async () => {
    const { container } = await open()
    expect(h.getPlayerDetail).toHaveBeenCalledWith('NFL:4866', ['L1', 'L3'], 'u1', { includeMoves: true })
    expect(within(mine()).getByRole('heading', { level: 2 })).toHaveTextContent('On your team in 1 of your 2 leagues')
    expect(mine()).toHaveTextContent('Take him out and start Jaylen Warren.')
    expect(within(mine()).getByRole('link', { name: 'Fix lineup in Sleeper, Dynasty Dragons' }).getAttribute('href')).toMatch(/^https:\/\/sleeper\.com\//)
    // The answer, then his leagues, then everything else.
    const order = [...container.querySelectorAll('[data-testid="player-answer"], [data-testid="your-leagues"], .af-pp-side')]
    expect(order.map((n) => n.getAttribute('data-testid') ?? 'side')).toEqual(['player-answer', 'your-leagues', 'side'])
    expect(screen.queryByTestId('player-page-cta')).toBeNull()
    expect(fetch).not.toHaveBeenCalledWith('/api/analytics/track', expect.anything())
  })

  it('says his name, his status and his game once, in the answer, and never again under it', async () => {
    await open()
    expect(mine().textContent).not.toMatch(/Barkley|injured reserve|49ers|Week 17|projected/i)
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
  })

  it('says when the man to start may not play either, in both languages, and never to a free account', async () => {
    const doubtful = { replacements: { available: true, data: [{ playerId: '8', name: 'Jaylen Warren', position: 'RB', team: 'PIT', afPoints: 10, delta: -2, injuryStatus: 'Questionable', from: 'BENCH' }] } }
    h.getPlayerDetail.mockResolvedValue(leagueDetail([league('L1', 'Dynasty Dragons')], [impact('L1', 'Dynasty Dragons', doubtful)]))
    await open()
    expect(within(mine()).getByText('Take him out and start Jaylen Warren.')).toBeInTheDocument()
    expect(within(mine()).getByText('Jaylen Warren is questionable, so check again before his game.')).toBeInTheDocument()
    cleanup()
    await open(SLUG, 'es')
    expect(within(mine()).getByText('Jaylen Warren está en duda. Revisa otra vez antes de su partido.')).toBeInTheDocument()
    cleanup()
    h.depth.mockResolvedValue(LOCKED)
    await open()
    expect(mine()).toHaveTextContent('Take him out of your lineup.')
    expect(mine()).not.toHaveTextContent(/Warren|check again/)
  })

  it('has one main button, and no button that this page cannot answer', async () => {
    h.getPlayerDetail.mockResolvedValue(leagueDetail([league('L1', 'Dynasty Dragons'), league('L3', 'Work League')], [impact('L1', 'Dynasty Dragons'), impact('L3', 'Work League')]))
    const { container } = await open()
    expect(within(mine()).getAllByRole('link', { name: /Fix lineup/ })).toHaveLength(2)
    expect(container.querySelectorAll('a[data-main="true"], button[data-main="true"]')).toHaveLength(1)
    // The chat drawer is not on this page, so a button that opens it did nothing.
    expect(screen.queryByRole('button', { name: /Chimmy/ })).toBeNull()
  })

  it('keeps the other numbers one tap away, closed, with the way to the full Player Finder', async () => {
    await open()
    expect(screen.getByTestId('more-numbers')).not.toHaveAttribute('open')
    expect(screen.getByTestId('more-numbers')).toHaveTextContent('Age29')
    expect(screen.getByRole('link', { name: 'Compare players, news and trade value' }).getAttribute('href')).toMatch(/^\/core\/players\?.*player=/)
  })

  it('shows one offer without AF Pro, and never the name it is selling', async () => {
    h.depth.mockResolvedValue(LOCKED)
    const { container } = await open()
    expect(h.getPlayerDetail).toHaveBeenCalledWith('NFL:4866', ['L1', 'L3'], 'u1', { includeMoves: false })
    expect(mine()).toHaveTextContent('Take him out of your lineup.')
    expect(container.querySelectorAll('.af-core-lock')).toHaveLength(1)
    // The picture beside the offer is of what is offered; this depth's own name for it is "Trade history".
    expect(screen.getByTestId('core-lock-preview')).toHaveTextContent('Who to start')
    expect(screen.getByTestId('core-lock-preview')).not.toHaveTextContent('Trade history')
    expect(container.innerHTML).not.toContain('Warren')
  })

  it('folds a long list, and opens it on request', async () => {
    const ids = ['A', 'B', 'C', 'D', 'E', 'F']
    h.getPlayerDetail.mockResolvedValue(leagueDetail(ids.map((id) => league(id, `League ${id}`)), ids.map((id) => impact(id, `League ${id}`))))
    await open()
    expect(within(mine()).getAllByTestId('your-league')).toHaveLength(4)
    fireEvent.click(screen.getByRole('button', { name: 'Show all 6 leagues' }))
    expect(within(mine()).getAllByTestId('your-league')).toHaveLength(6)
  })

  it('offers a trade where someone else has him, and the free-agent list where nobody might', async () => {
    h.leagueList.mockResolvedValue({ leagues: ['L1', 'L3', 'L4'].map((id) => ({ id, sport: 'NFL' })) })
    h.getPlayerDetail.mockResolvedValue(leagueDetail([league('L1', 'Work League', { isYours: false, slot: 'NOT YOURS', owner: { teamName: 'Gridiron', ownerName: 'tasha', avatarUrl: null, externalId: '9' } })], []))
    await open()
    expect(within(mine()).getByRole('heading', { level: 2 })).toHaveTextContent('Not on your team in any of your 3 leagues')
    expect(within(mine()).getByRole('link', { name: 'See if he is free in your leagues' })).toHaveAttribute('data-main', 'true')
    expect(within(mine()).getByRole('link', { name: 'Trade for him, Work League' })).toHaveAttribute('href', '/core/trades?league=L1')
  })

  it('says so, with a way to try again, when his leagues could not be read', async () => {
    h.leagueList.mockRejectedValue(new Error('down'))
    await open()
    expect(mine()).toHaveTextContent('We could not read your leagues just now.')
    expect(within(mine()).getByRole('link', { name: 'Try again' })).toHaveAttribute('href', `/players/${SLUG}`)
    expect(mine().textContent).not.toMatch(/Not on your team|no leagues/)
  })

  it('is written in Spanish throughout', async () => {
    await open(SLUG, 'es')
    expect(mine()).toHaveTextContent('En tu equipo en 1 de tus 2 ligas')
    expect(mine()).toHaveTextContent('Sácalo y alinea a Jaylen Warren.')
    expect(within(mine()).getByRole('link', { name: 'Corregir la alineación en Sleeper, Dynasty Dragons' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Comparar jugadores, noticias y valor de intercambio' })).toBeInTheDocument()
  })
})

describe('the season card', () => {
  const withSeason = (sport: string, season: string) => {
    const page = barkley()
    return { ...page, facts: { ...page.facts, sport, position: 'OF', team: 'New York Yankees', schedule: { state: 'none', game: null, next: null, week: null } }, season: { season, current: true, lines: [{ label: 'statGames', value: '152' }, { label: 'statHomeRuns', value: '53' }] } }
  }
  const heading = async (page: unknown, now: string, lang?: string) => {
    vi.useFakeTimers({ now: new Date(now), toFake: ['Date'] })
    try {
      h.page = page
      const { container } = await open(SLUG, lang)
      return container.querySelector('.af-pp-stats')!.closest('section')!.querySelector('h2')!.textContent
    } finally {
      vi.useRealTimers()
      cleanup()
    }
  }

  it('calls a baseball season that is over by its year, not "so far"', async () => {
    expect(await heading(withSeason('MLB', '2026'), '2026-12-30T15:00:00Z')).toBe('2026 season')
    expect(await heading(withSeason('MLB', '2026'), '2026-12-30T15:00:00Z', 'es')).toBe('Temporada 2026')
    // The control: the same card in July.
    expect(await heading(withSeason('MLB', '2026'), '2026-07-10T15:00:00Z')).toBe('This season so far')
    expect(await heading(withSeason('NBA', '2026'), '2026-12-30T15:00:00Z')).toBe('This season so far')
  })
})

describe('the address and what Google reads', () => {
  it('sends an old spelling to the current address, keeping Spanish', async () => {
    await expect(open('s-barkley-nfl-4866', 'es')).rejects.toThrow(`REDIRECT /players/${SLUG}?lang=es`)
  })

  it('puts the question in the title, the answer in the description, and names both languages', async () => {
    const { generateMetadata } = await import('@/app/players/[slug]/page')
    const en = await generateMetadata(params())
    expect(en.title).toBe('Is Saquon Barkley playing this week? Injury update')
    expect(en.description).toMatch(/^No\. Saquon Barkley \(running back, Philadelphia Eagles\) is on injured reserve/)
    expect(en.robots).toBeUndefined()
    const canonical = String(en.alternates?.canonical)
    expect(canonical.endsWith(`/players/${SLUG}`)).toBe(true)
    expect(en.alternates?.languages).toEqual({ en: canonical, es: `${canonical}?lang=es`, 'x-default': canonical })

    const es = await generateMetadata(params(SLUG, 'es'))
    expect(es.title).toBe('¿Juega Saquon Barkley esta semana? Reporte de lesiones')
    expect(es.alternates?.canonical).toBe(`${canonical}?lang=es`)
  })

  it('asks not to be listed when there is nothing to say about him, the line the sitemap draws', async () => {
    const { generateMetadata } = await import('@/app/players/[slug]/page')
    const facts = { ...barkley().facts, hasPlayed: false }
    h.page = { ...barkley(), facts, nothingToSay: true }
    expect((await generateMetadata(params())).robots).toEqual({ index: false, follow: true })
    // Sat out this season, played before: his page stays.
    h.page = { ...barkley(), facts, nothingToSay: false }
    expect((await generateMetadata(params())).robots).toBeUndefined()
  })

  it('still has a title and an honest description when his facts cannot be read', async () => {
    h.page = null
    const { generateMetadata } = await import('@/app/players/[slug]/page')
    const meta = await generateMetadata(params())
    expect(meta.title).toBe('Is Saquon Barkley playing this week? Injury update')
    expect(meta.description).toContain('Saquon Barkley')
    expect(meta.description).not.toMatch(/^Yes|^No\./)
    expect(meta.robots).toBeUndefined()
  })
})
