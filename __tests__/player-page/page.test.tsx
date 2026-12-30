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
  finder: vi.fn(),
}))

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => h.session) }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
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
vi.mock('@/lib/dashboard/get-dashboard-league-list', () => ({ getDashboardLeagueListForUser: vi.fn(async () => ({ leagues: [{ id: 'L1', sport: 'NFL' }, { id: 'L2', sport: 'NBA' }] })) }))
vi.mock('@/lib/core-app/corePaywall', () => ({ resolveCoreDepth: vi.fn(async () => ({ unlocked: true })) }))
vi.mock('@/lib/core-app/afIntelligenceWithhold', () => ({ afIntelligenceFor: (d: unknown) => d }))
vi.mock('@/components/core-app/screens/PlayerFinder', () => ({
  default: (props: unknown) => {
    h.finder(props)
    return <div data-testid="league-screen" />
  },
}))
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

const params = (slug = SLUG, lang?: string) => ({ params: Promise.resolve({ slug }), searchParams: Promise.resolve(lang ? { lang } : {}) })

async function open(slug?: string, lang?: string) {
  const { default: Page } = await import('@/app/players/[slug]/page')
  return render(await Page(params(slug, lang)))
}

beforeEach(() => {
  h.session = null
  h.page = barkley()
  h.finder.mockClear()
  h.redirect.mockClear()
  h.getPlayerDetail.mockReset()
  h.getPlayerDetail.mockResolvedValue({ league: 'detail' })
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

  it('offers the import, reads nothing about leagues, and records the visit', async () => {
    await open()
    expect(screen.getByTestId('player-page-cta').getAttribute('href')).toMatch(/^\/signup\?.*import/)
    expect(screen.queryByTestId('league-screen')).toBeNull()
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
  it('puts his place in the visitor’s own leagues under the answer, without the sign-up button', async () => {
    h.session = { user: { id: 'u1', email: null } }
    await open()
    expect(screen.getByTestId('league-screen')).toBeInTheDocument()
    expect(h.getPlayerDetail).toHaveBeenCalledWith('NFL:4866', ['L1'], 'u1', { includeMoves: true })
    expect(h.finder.mock.calls[0]![0]).toMatchObject({ embedded: true, signedIn: true, leagueCount: 1 })
    expect(screen.queryByTestId('player-page-cta')).toBeNull()
    expect(fetch).not.toHaveBeenCalledWith('/api/analytics/track', expect.anything())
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
