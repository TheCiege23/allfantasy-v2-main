import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import type { PlayerDetail, RecommendedMove } from '@/lib/core-app/playerFinder'
import type { LeagueImpact } from '@/lib/core-app/playerImpact'
import type { PlayerLeagueView } from '@/lib/core-app/playerLeagueView'

/*
 * The Player Finder's signed-in states, rendered from a fixture.
 *
 * The dev server can show the public page without a session; it cannot show
 * the cross-league table, the league-in-context card, the move cards or the
 * verdict, because every one of them is gated on a user. This renders the
 * handoff's worked example — Dalton Kincaid across three leagues you play and
 * one where @tashaR has him — and pins the strings a reader acts on: who owns
 * him, where to fix it, and what the fixes are worth.
 */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}))

vi.mock('next/link', () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode } & Record<string, unknown>) => (
    <a href={href} {...(rest as Record<string, string>)}>
      {children}
    </a>
  ),
}))

import PlayerFinder from '@/components/core-app/screens/PlayerFinder'
import { decideCoreDepth } from '@/lib/core-app/coreDepthAccess'
import { lineupLink } from '@/lib/core-app/platformLinks'

function impact(
  over: Partial<LeagueImpact> & Pick<LeagueImpact, 'leagueId' | 'leagueName' | 'platform' | 'slot'>,
): LeagueImpact {
  return {
    platformLeagueId: null,
    season: 2026,
    exactSlot: null,
    slotConfirmed: true,
    isStarting: over.slot === 'STARTER',
    afPoints: { available: false, reason: 'unpriced in fixture' },
    replacements: { available: false, reason: 'none in fixture' },
    startOver: null,
    ...over,
  }
}

const IMPACT: LeagueImpact[] = [
  impact({
    leagueId: 'L-warriors',
    leagueName: 'Waiver Warriors',
    platform: 'yahoo',
    platformLeagueId: '55',
    slot: 'STARTER',
    exactSlot: 'TE',
    afPoints: { available: true, data: { points: 11.1, matchedKeys: 4, scoredKeys: 20 } },
  }),
  impact({
    leagueId: 'L-dragons',
    leagueName: 'Dynasty Dragons',
    platform: 'sleeper',
    platformLeagueId: '123456',
    slot: 'BENCH',
    afPoints: { available: true, data: { points: 15.4, matchedKeys: 4, scoredKeys: 30 } },
    startOver: { playerId: 'fergie', name: 'Jake Ferguson', position: 'TE', team: 'DAL', slot: 'FLEX', afPoints: 13.0, delta: 2.4 },
    replacements: {
      available: true,
      data: [{ playerId: 'fergie', name: 'Jake Ferguson', position: 'TE', team: 'DAL', afPoints: 13.0, delta: -2.4, injuryStatus: null, from: 'STARTER' }],
    },
  }),
  impact({
    leagueId: 'L-elites',
    leagueName: 'End Zone Elites',
    platform: 'espn',
    platformLeagueId: '777',
    slot: 'IR SLOT',
    afPoints: { available: true, data: { points: 10.6, matchedKeys: 4, scoredKeys: 28 } },
  }),
]

const CLAIM: RecommendedMove = {
  leagueId: 'L-warriors',
  leagueName: 'Waiver Warriors',
  platform: 'yahoo',
  projectionWeek: 12,
  affectedProjection: 9.4,
  freeAgents: [{ playerId: '9', name: 'Isaiah Likely', position: 'TE', team: 'BAL', projectedPoints: 12.3, delta: 2.9 }],
  claimTarget: { kind: 'none' },
}
/* A claim whose free agent plays for Dallas, which shares Kincaid's 1:00 slate. */
const CLAIM_DAL: RecommendedMove = {
  leagueId: 'L-dragons',
  leagueName: 'Dynasty Dragons',
  platform: 'sleeper',
  projectionWeek: 12,
  affectedProjection: 9.4,
  freeAgents: [{ playerId: '11', name: 'Luke Schoonmaker', position: 'TE', team: 'DAL', projectedPoints: 10.1, delta: 0.7 }],
  claimTarget: { kind: 'provider', provider: 'sleeper', url: 'https://sleeper.com/leagues/999/players' },
}

const DETAIL: PlayerDetail = {
  player: {
    externalId: 'ri-1',
    sport: 'NFL',
    sleeperId: '10236',
    name: 'Dalton Kincaid',
    position: 'TE',
    team: 'Buffalo Bills',
    imageUrl: null,
    number: 86,
    rosteredIn: 3,
    platforms: ['yahoo', 'sleeper', 'espn'],
  },
  identityResolved: true,
  bio: { height: null, weight: null, age: 27, college: 'Utah' },
  injury: { available: true, data: { status: 'Active', description: 'Ankle', reportedAt: null } },
  seasonStats: { available: false, reason: 'none in fixture' },
  leagues: {
    available: true,
    data: [
      { leagueId: 'L-warriors', leagueName: 'Waiver Warriors', platform: 'yahoo', format: 'Standard', platformLeagueId: '55', season: 2026, slot: 'STARTER', isYours: true, owner: null },
      { leagueId: 'L-dragons', leagueName: 'Dynasty Dragons', platform: 'sleeper', format: 'Dynasty PPR', platformLeagueId: '123456', season: 2026, slot: 'BENCH', isYours: true, owner: null },
      { leagueId: 'L-elites', leagueName: 'End Zone Elites', platform: 'espn', format: 'Keeper', platformLeagueId: '777', season: 2026, slot: 'IR SLOT', isYours: true, owner: null },
      {
        leagueId: 'L-gang',
        leagueName: 'Gridiron Gang',
        platform: 'espn',
        format: '0.5 PPR',
        platformLeagueId: '888',
        season: 2026,
        slot: 'NOT YOURS',
        isYours: false,
        owner: { teamName: "Tasha's Titans", ownerName: 'tashaR', avatarUrl: null, externalId: '1' },
      },
    ],
  },
  projection: { available: true, data: { points: 13.8, season: '2026', week: 12 } },
  // Sunday 2026-10-25, 1:00pm ET — the lock every "yours" row counts down to.
  game: { available: true, data: { kickoff: '2026-10-25T17:00:00.000Z', opponent: 'MIA', home: true, week: 12, season: 2026, preseason: false } },
  // Ferguson (DAL) shares the 1:00 slate; nobody else's club is mapped, so nobody else reads as locked.
  kickoffs: { BUF: '2026-10-25T17:00:00.000Z', MIA: '2026-10-25T17:00:00.000Z', DAL: '2026-10-25T17:00:00.000Z' },
  scheduleWeek: { season: 2026, week: 12 },
  kickoffsUnresolved: 0,
  snapShare: { available: true, data: { share: 0.78, snaps: 400, teamSnaps: 513, games: 8, basis: 'offense' } },
  positionRank: { available: true, data: { rank: 6, outOf: 118, position: 'TE' } },
  impact: { available: true, data: IMPACT },
  recommendedMoves: { available: true, data: [CLAIM] },
  freshness: { label: '12m ago', stale: false },
  rosterCoverage: { unmatched: [] },
}

const LEAGUE_VIEW: PlayerLeagueView = {
  leagueId: 'L-gang',
  leagueName: 'Gridiron Gang',
  platform: 'espn',
  platformLeagueId: '888',
  season: 2026,
  format: '0.5 PPR',
  ownership: {
    kind: 'other',
    slot: 'STARTER',
    owner: { teamName: "Tasha's Titans", ownerName: 'tashaR', avatarUrl: null, externalId: '1', record: '4-2', isCommissioner: false },
  },
  afPoints: { available: true, data: { points: 9.8, matchedKeys: 3, scoredKeys: 12, week: 12, season: '2026' } },
  positionRank: { available: true, data: { rank: 4, outOf: 61, position: 'TE' } },
  yourTeam: { teamName: 'Cafe Con Chimmy', externalId: '2' },
  rosterCount: 12,
  coverage: { sampled: 12, matched: 12, fraction: 1, usable: true },
}

// Pinned before the fixture's Sunday 1:00pm ET kickoffs. Left to the real clock, every swap and
// IR move locks once those games start (2026-10-25 17:00Z) and the move order changes under the test.
const CORE_NOW = '2026-10-25T16:18:00.000Z'

function renderCore(extra: Partial<React.ComponentProps<typeof PlayerFinder>> = {}) {
  return render(
    <PlayerFinder query="Dalton Kincaid" matches={[DETAIL.player]} detail={DETAIL} leagueCount={6} nowIso={CORE_NOW} {...extra} />,
  )
}

describe('Player Finder — core view', () => {
  it('keeps the SEO heading order: h1 Player Finder, h2 the player', () => {
    renderCore()
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Player Finder')
    expect(screen.getByRole('heading', { level: 2, name: 'Dalton Kincaid' })).toBeInTheDocument()
  })

  it('lists recent searches in the rail, linking each back into the finder', () => {
    renderCore({
      recent: [
        { sport: 'NFL', externalId: 'ri-9', sleeperId: '9', name: 'Isaiah Likely', position: 'TE', team: 'BAL', searchedAt: new Date() },
      ],
    })
    const region = screen.getByRole('region', { name: 'Recently searched' })
    const link = within(region).getByRole('link', { name: /Isaiah Likely/ })
    expect(link.getAttribute('href')).toBe('/core/players?q=Isaiah%20Likely&player=NFL%3Ari-9')
  })

  it('shows "Most added this week" in the rail, each row opening that player', () => {
    renderCore({
      trendingAdds: {
        rows: [{ sleeperId: '1339', name: 'Zach Ertz', position: 'TE', team: 'PHI', imageUrl: null, ref: 'NFL:E1339', leagues: 66 }],
        activeLeagues: 189,
        through: '2026-09-28T14:59:00.000Z',
      },
    })
    const region = screen.getByRole('region', { name: 'Most added this week' })
    expect(within(region).getByRole('link', { name: /Zach Ertz/ }).getAttribute('href')).toBe('/core/players?q=Zach%20Ertz&player=NFL%3AE1339')
    expect(within(region).getByLabelText('added in 66 leagues')).toHaveTextContent('+66')
    // English is pinned byte for byte; Spanish is core-finder-page-spanish's job.
    expect(within(region).getByRole('heading').textContent).toBe('Most added this week')
    expect(region.querySelector('.af-pf-trend-sub')?.textContent).toBe('Added most in 189 leagues · through Sep 28')
  })

  it('no trending list, no empty card', () => {
    renderCore({ trendingAdds: null })
    expect(screen.queryByRole('region', { name: 'Most added this week' })).toBeNull()
  })

  it('shows the league strip — one chip per league, FA where nobody has him, "?" where we cannot read', () => {
    renderCore({
      signedIn: true,
      pickLeagues: [
        { id: 'L-warriors', name: 'Waiver Warriors', platform: 'yahoo' },
        { id: 'L-dragons', name: 'Dynasty Dragons', platform: 'sleeper' },
        { id: 'L-elites', name: 'End Zone Elites', platform: 'espn' },
        { id: 'L-gang', name: 'Gridiron Gang', platform: 'espn' },
        { id: 'L-open', name: 'Open League', platform: 'sleeper' },
        { id: 'L-espn2', name: 'Office Pool', platform: 'espn' },
      ],
      detail: { ...DETAIL, rosterCoverage: { unmatched: [{ leagueId: 'L-espn2', leagueName: 'Office Pool', platform: 'espn' }] } },
    })
    const strip = screen.getByLabelText('Where he is in each of your leagues')
    const links = within(strip).getAllByRole('link')
    expect(links.map((l) => l.textContent)).toEqual([
      'Waiver WarriorsSTART',
      'Dynasty DragonsBENCH',
      'End Zone ElitesIR',
      'Open LeagueFA',
      "Gridiron GangTasha's Titans",
      'Office Pool?',
    ])
    expect(links[0]).toHaveAttribute('href', '/core/players?q=Dalton%20Kincaid&player=NFL%3Ari-1&league=L-warriors')
  })

  it('shows "Available in your leagues" with a claim link when the page passes free-agent rows', () => {
    renderCore({
      signedIn: true,
      freeAgentBids: {
        bidsLocked: false,
        rows: [
          {
            leagueId: 'L-open',
            leagueName: 'Open League',
            platform: 'sleeper',
            claim: { href: 'https://sleeper.com/leagues/9/players', label: 'Open in Sleeper', platformLabel: 'Sleeper', screen: 'Waivers', external: true },
            bid: { amount: 12, budget: 100, remaining: 64 },
            room: { claims: 30, median: 4, p75: 8 },
            note: null,
          },
        ],
      },
    })
    expect(screen.getByRole('heading', { name: 'Available in 1 of your leagues' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Claim Kincaid in Sleeper' })).toHaveAttribute('href', 'https://sleeper.com/leagues/9/players')
  })

  it('shows his market value over 30 days, signed in or not', () => {
    const valueTrend = {
      nudge: null,
      nudgeLocked: false,
      books: [
        {
          book: { source: 'FANTASYCALC' as const, format: 'DYNASTY' as const, qbFormat: 'SUPERFLEX' as const },
          label: 'dynasty · superflex',
          points: [
            { day: '2026-09-20', value: 5000 },
            { day: '2026-09-21', value: 5100 },
            { day: '2026-09-28', value: 5600 },
          ],
          value: 5600,
          lastDay: '2026-09-28',
          change7: { pct: 0.098, from: 5100, fromDay: '2026-09-21' },
          change30: null,
          moverShare: 0.5,
          leagues: 0,
          yours: 0,
        },
      ],
    }
    renderCore({ signedIn: false, valueTrend })
    expect(screen.getByRole('heading', { name: 'Market value, last 30 days' })).toBeInTheDocument()
    expect(screen.getByText('7 days: +10%')).toBeInTheDocument()
    expect(screen.getByText('default chart — no league in view')).toBeInTheDocument()
  })

  it('shows "Next man up" with the backup linked on the finder and the league scope kept', () => {
    renderCore({
      signedIn: true,
      selectedLeagueId: 'L-dragons',
      depthChart: {
        team: 'BUF',
        slot: 'TE',
        asOfIso: '2026-09-23T04:18:00.000Z',
        hisDepth: 1,
        entries: [
          { depth: 1, name: 'Dalton Kincaid', sleeperId: '9001', ref: 'NFL:ri-1', isHim: true },
          { depth: 2, name: 'Dawson Knox', sleeperId: '4000', ref: 'NFL:ri-2', isHim: false },
        ],
        presence: { '4000': [{ leagueId: 'L-dragons', leagueName: 'Dynasty Dragons', state: 'yours', detail: 'bench', claim: null }] },
      },
    })
    expect(screen.getByRole('heading', { name: 'Next man up · BUF TE' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Dawson Knox' })).toHaveAttribute('href', '/core/players?q=Dawson%20Knox&player=NFL%3Ari-2&league=L-dragons')
    expect(screen.getByText(/Who plays if Kincaid misses time/)).toBeInTheDocument()
  })

  it("shows \"Who'd start\" where he is yours, signed in only", () => {
    const whoStartsHim = {
      locked: false,
      leagues: [
        {
          leagueId: 'L-dragons',
          leagueName: 'Dynasty Dragons',
          state: 'ranked' as const,
          note: null,
          otherTeams: 11,
          teams: [{ key: 'r2', teamName: 'Gridiron Gang', slot: 'SUPER_FLEX', bumps: { name: 'Jake Ferguson', position: 'TE' }, gain: 12 }],
        },
      ],
    }
    const { unmount } = renderCore({ signedIn: true, whoStartsHim })
    expect(screen.getByRole('heading', { name: "Who'd start Kincaid" })).toBeInTheDocument()
    expect(screen.getByText('would start for 1 of 11 teams')).toBeInTheDocument()
    expect(screen.getByText(/at superflex, over Jake Ferguson/)).toBeInTheDocument()
    unmount()
    renderCore({ signedIn: false, whoStartsHim })
    expect(screen.queryByRole('heading', { name: "Who'd start Kincaid" })).toBeNull()
  })

  it('no league strip with a league in context — the card is already that league', () => {
    renderCore({ signedIn: true, selectedLeagueId: 'L-dragons', pickLeagues: [{ id: 'L-dragons', name: 'Dynasty Dragons', platform: 'sleeper' }] })
    expect(screen.queryByLabelText('Where he is in each of your leagues')).toBeNull()
  })

  it('names the leagues whose rosters could not be read instead of dropping them', () => {
    renderCore({
      detail: { ...DETAIL, rosterCoverage: { unmatched: [{ leagueId: 'L-espn2', leagueName: 'Office Pool', platform: 'espn' }] } },
    })
    // Twice in the DOM: under the phone's league cards and under the desktop table — CSS shows one per width.
    expect(screen.getAllByText(/Not checked: Office Pool/)).toHaveLength(2)
    expect(screen.getAllByText(/could not verify this player's roster status in this ESPN league/)).toHaveLength(2)
  })

  it('says where he is across your leagues, and that someone else has him elsewhere', () => {
    renderCore()
    // One counting line over the every-league list (2026-11-13 guide), open by default.
    expect(screen.getByText(/^In 3 of your 6 leagues · .* · on Yahoo, Sleeper and ESPN · on someone else's team in 1$/)).toBeInTheDocument()
    expect(screen.getByTestId('finder-every-league')).toHaveAttribute('open')
    expect(screen.getByText('Ready · Ankle')).toBeInTheDocument()
    // 3 of the 6 leagues the finder reads: half your fantasy life (playerFun.exposureOf, 2026-10-08).
    expect(screen.getByText('50% exposure · Core piece')).toBeInTheDocument()
  })

  it('renders every league as a row, with the manager who has him named', () => {
    renderCore()
    const rows = screen.getAllByRole('row').slice(1) // drop the header row
    expect(rows).toHaveLength(4)

    const gang = rows.find((r) => within(r).queryByText('Gridiron Gang'))!
    expect(gang).toHaveAttribute('data-tone', 'other')
    expect(within(gang).getByText('rostered by @tashaR')).toBeInTheDocument()
    expect(within(gang).getByRole('link', { name: /Trade for Kincaid/ })).toHaveAttribute('href', '/core/trades?league=L-gang')
  })

  /*
   * Guap, 2026-10-08: a 65-league manager read 4 rows of his and 52 of other people's. Past
   * OTHERS_FOLD_AFTER, other managers' rows fold behind one toggle; yours never do.
   */
  it('folds other managers’ rows behind one toggle once there are more than a few, and never folds yours', () => {
    const gang = DETAIL.leagues.available ? DETAIL.leagues.data[3]! : null
    const others = Array.from({ length: 6 }, (_, i) => ({ ...gang!, leagueId: `L-o${i}`, leagueName: `Other ${i}` }))
    const leagues = DETAIL.leagues.available ? [...DETAIL.leagues.data, ...others] : []
    renderCore({ detail: { ...DETAIL, leagues: { available: true, data: leagues } }, leagueCount: 12 })
    expect(screen.getAllByRole('row').slice(1)).toHaveLength(3)
    // One toggle under the phone's cards, one under the desktop table — one state, CSS shows one per width.
    const [phoneToggle, tableToggle] = screen.getAllByRole('button', { name: 'Show the 7 leagues where someone else has him' })
    expect(phoneToggle!.closest('.af-pf-cards')).not.toBeNull()
    fireEvent.click(tableToggle!)
    expect(screen.getAllByRole('row').slice(1)).toHaveLength(10)
    for (const b of screen.getAllByRole('button', { name: 'Show only your leagues' })) expect(b).toHaveAttribute('aria-expanded', 'true')
    // The header still counts them — folding hides rows, not facts.
    expect(screen.getByText(/on someone else's team in 7$/)).toBeInTheDocument()
  })

  it('offers "Alert me" on the open card when follows are available, and nothing when they are not', () => {
    const { unmount } = renderCore({ followingPlayer: false })
    expect(screen.getByRole('button', { name: /Alert me about Dalton Kincaid/ })).toHaveAttribute('aria-pressed', 'false')
    unmount()
    renderCore()
    expect(screen.queryByRole('button', { name: /Alert me/ })).toBeNull()
  })

  it('a benched player who beats a starter is a red row that links to the platform lineup', () => {
    renderCore()
    const rows = screen.getAllByRole('row').slice(1)
    const dragons = rows.find((r) => within(r).queryByText('Dynasty Dragons'))!
    expect(dragons).toHaveAttribute('data-tone', 'bad')
    // The phone card's own words and button (2027-01-01): the row used to say only "Where to fix it".
    expect(within(dragons).getByText(/^Start him over Jake Ferguson\./)).toHaveClass('af-pf-row-say')
    expect(within(dragons).getByRole('link', { name: 'Start Kincaid in Sleeper' })).toHaveAttribute(
      'href',
      'https://sleeper.com/leagues/123456/team',
    )
    expect(within(dragons).getByText('15.4')).toBeInTheDocument()
  })

  it('the rows are ordered by what needs you, and a starter we cannot compare is not called settled', () => {
    renderCore()
    const rows = screen.getAllByRole('row').slice(1)
    const names = rows.map((r) => within(r).getByRole('link', { name: /Warriors|Dragons|Elites|Gang/ }).textContent)
    expect(names).toEqual(['Dynasty Dragons', 'End Zone Elites', 'Waiver Warriors', 'Gridiron Gang'])
    // No bench on file for this league: "Nothing to do" would be a claim we cannot back.
    expect(within(rows[2]).queryByText('Nothing to do')).toBeNull()
    expect(within(rows[2]).getByText('We can’t compare your bench in this league yet.')).toBeInTheDocument()
  })

  it('composes the three move cards in order and prices the verdict from the league-scored two', () => {
    renderCore()
    const moves = screen.getByRole('region', { name: 'Recommended moves' })
    const titles = within(moves).getAllByRole('heading', { level: 4 }).map((h) => h.textContent)
    expect(titles).toEqual([
      'Swap Ferguson out for Kincaid at FLEX',
      "Move Kincaid off IR — he's active",
      'Claim Isaiah Likely over Kincaid',
    ])
    expect(within(moves).getByRole('link', { name: 'Open in Sleeper' })).toHaveAttribute('target', '_blank')

    const verdict = screen.getByRole('region', { name: 'Chimmy verdict' })
    expect(verdict).toHaveTextContent('He is misplaced in 2 of 3 leagues. 2 fixes for +13.0.')
    // The phone's buttons are in the DOM (CSS shows them only below 720px), one per platform screen.
    const opens = within(verdict).getAllByRole('link', { name: /^Open in / })
    expect(opens.map((a) => a.textContent)).toEqual(['Open in Sleeper', 'Open in ESPN'])
  })
})

describe('Player Finder — league in context', () => {
  it('does not contradict confirmed ownership when the league list has no matching row', () => {
    const { container } = renderCore({
      selectedLeagueId: 'L-gang', leagueView: LEAGUE_VIEW,
      detail: { ...DETAIL, leagues: { available: true, data: [] }, rosterCoverage: { unmatched: [] } },
    })
    expect(container.querySelector('.af-pf-lv')).toHaveAttribute('data-kind', 'other')
    expect(screen.queryByText(/Not on any roster we can read in this league/i)).toBeNull()
  })

  it('leads with who has him in the held league and offers the trade', () => {
    renderCore({ selectedLeagueId: 'L-gang', leagueView: LEAGUE_VIEW })
    // The heading that names the card also carries the platform chip and the format.
    const card = screen.getByRole('region', { name: /Gridiron Gang/ })
    expect(card).toHaveAttribute('data-kind', 'other')
    expect(within(card).getByText("Tasha's Titans")).toBeInTheDocument()
    expect(within(card).getByText('@tashaR · 4-2')).toBeInTheDocument()
    expect(within(card).getByText('THEY START HIM')).toBeInTheDocument()
    expect(within(card).getByText('9.8')).toBeInTheDocument()
    expect(within(card).getByRole('link', { name: /Trade for Kincaid/ })).toHaveAttribute('href', '/core/trades?league=L-gang')
    // ESPN has no trade URL; a trade is proposed from the other manager's team page (team 1 = Tasha).
    expect(within(card).getByRole('link', { name: 'Open in ESPN' })).toHaveAttribute(
      'href',
      'https://fantasy.espn.com/football/team?leagueId=888&teamId=1&seasonId=2026',
    )
  })

  /*
   * Guap, 2026-09-02: a held league FILTERS. The other three leagues are not
   * on the screen at all, and "All leagues →" is the way back to them.
   */
  it('filters the table to the held league and offers the way out', () => {
    renderCore({ selectedLeagueId: 'L-gang', leagueView: LEAGUE_VIEW })
    const rows = screen.getAllByRole('row').slice(1)
    expect(rows).toHaveLength(1)
    expect(rows[0]).toHaveAttribute('data-held', 'true')
    expect(within(rows[0]).getByText('Gridiron Gang')).toBeInTheDocument()
    expect(screen.queryByText('Dynasty Dragons')).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 3, name: 'In this league' })).toBeInTheDocument()
    const outs = screen.getAllByRole('link', { name: 'All leagues →' })
    expect(outs.length).toBeGreaterThan(0)
    expect(outs[0].getAttribute('href')).toBe('/core/players?q=Dalton%20Kincaid&player=NFL%3Ari-1')
    expect(outs[0].getAttribute('href')).not.toContain('league=')
  })

  it('in league mode the header carries the league’s own projection and rank', () => {
    renderCore({ selectedLeagueId: 'L-gang', leagueView: LEAGUE_VIEW })
    // 9.8 under Gridiron Gang's scoring replaces the feed's 13.8; TE4 of 61 replaces TE6 of 118.
    expect(screen.getAllByText('9.8').length).toBeGreaterThan(0)
    expect(screen.queryByText('13.8')).not.toBeInTheDocument()
    expect(screen.getByText('TE4')).toBeInTheDocument()
    expect(screen.getByText(/of 61 priced TEs/)).toBeInTheDocument()
  })

  it('in league mode the verdict names the one move instead of counting leagues', () => {
    renderCore({ selectedLeagueId: 'L-dragons', leagueView: null })
    expect(screen.getByText("Swap Ferguson out for Kincaid at FLEX — +2.4 under this league's scoring.")).toBeInTheDocument()
    expect(screen.getByText('Verdict · this league')).toBeInTheDocument()
    expect(screen.getAllByRole('row').slice(1)).toHaveLength(1)
  })

  it('keeps the held league in the search form and in every match link', () => {
    const { container } = renderCore({ selectedLeagueId: 'L-gang', leagueView: LEAGUE_VIEW })
    expect(container.querySelector('input[name="league"]')).toHaveAttribute('value', 'L-gang')
    const match = screen.getByRole('link', { name: /Dalton Kincaid.*TE · Buffalo Bills/ })
    expect(match.getAttribute('href')).toContain('&league=L-gang')
  })

  it('states a free agent and an unread league differently', () => {
    renderCore({
      selectedLeagueId: 'L-gang',
      leagueView: { ...LEAGUE_VIEW, ownership: { kind: 'free-agent' } },
    })
    expect(screen.getByText('Unrostered in this league')).toBeInTheDocument()
    // The card's own button — scoped, because the phone's sticky bar (CSS-hidden above 720px, but in
    // the DOM here, where no stylesheet applies) carries the same action by design.
    const card = document.querySelector('.af-pf-lv') as HTMLElement
    const claim = within(card).getByRole('link', { name: /Claim Kincaid/ })
    expect(claim).toBeInTheDocument()
    const bar = document.querySelector('.af-pf-stickybar') as HTMLElement
    expect(within(bar).getByRole('link', { name: /Claim Kincaid/ }).getAttribute('href')).toBe(claim.getAttribute('href'))
  })
})

/*
 * The trade window (2026-09-05): who to pitch and when they move. It lives in
 * the decision column, which now renders for it even when there is no
 * per-league impact to grade — a NOT YOURS league has nothing to fix, and
 * everything to pitch.
 */
describe('Player Finder — trade window', () => {
  const PRESENCE: NonNullable<React.ComponentProps<typeof PlayerFinder>['presence']> = {
    available: true,
    data: {
      leagueId: 'L-gang',
      leagueName: 'Gridiron Gang',
      platform: 'espn',
      platformLeagueId: '888',
      season: 2026,
      timeZone: 'America/New_York',
      zone: 'ET',
      player: { sleeperId: '10236', position: 'TE' },
      holder: 'other',
      managers: [
        {
          role: 'owner',
          teamName: "Tasha's Titans",
          ownerName: 'tashaR',
          avatarUrl: null,
          externalId: '1',
          record: '4-2',
          rank: 3,
          need: null,
          startsHim: true,
          window: { weekday: 0, startHour: 10, endHour: 12, daypart: 'morning', precision: 'window', share: 0.8, sample: 12, zone: 'ET' },
          lastMove: { at: '2026-10-20T18:00:00.000Z', kind: 'trade' },
          moves: 13,
        },
      ],
      activityIngested: true,
      newestMove: '2026-10-20T18:00:00.000Z',
      unattributed: 0,
    },
  }

  it('opens the decision column for the window alone in a league where he is not yours', () => {
    renderCore({ selectedLeagueId: 'L-gang', leagueView: LEAGUE_VIEW, presence: PRESENCE, nowIso: '2026-10-24T14:30:00.000Z' })
    const side = screen.getByRole('complementary', { name: 'What to do' })
    expect(within(side).getByRole('region', { name: 'Trade window · when they move' })).toBeInTheDocument()
    expect(within(side).getByText('@tashaR usually moves Sun 10a–12p ET')).toBeInTheDocument()
    expect(within(side).getByText(/They start Kincaid in Gridiron Gang\. Ask what it takes\. Pitch Sun 10a–12p, not now\./)).toBeInTheDocument()
    // No trade visual on the screen, so Grade it opens the Trade Center for the league.
    expect(within(side).getByRole('link', { name: 'Grade it' })).toHaveAttribute('href', '/core/trades?league=L-gang')
  })

  it('in the core view, shows every other owner most reachable first instead of the single-league card', () => {
    const pirates: NonNullable<React.ComponentProps<typeof PlayerFinder>['windows']>[number] = {
      ...PRESENCE.data,
      leagueId: 'L-pirates',
      leagueName: 'Pirate League',
      platform: 'sleeper',
      managers: [{ ...PRESENCE.data.managers[0], ownerName: 'mikeD', window: { weekday: 6, startHour: 10, endHour: 12, daypart: 'morning', precision: 'window', share: 0.6, sample: 9, zone: 'ET' } }],
    }
    renderCore({ windows: [PRESENCE.data, pirates], windowsUnread: 1, nowIso: '2026-10-24T14:30:00.000Z' })
    const side = screen.getByRole('complementary', { name: 'What to do' })
    const card = within(side).getByRole('region', { name: 'Trade windows · who’s reachable' })
    expect(within(side).queryByRole('region', { name: 'Trade window · when they move' })).toBeNull()
    const rows = within(card).getAllByRole('listitem')
    expect(within(rows[0]).getByText('Pirate League · Sleeper')).toBeInTheDocument()
    expect(within(rows[1]).getByText('Gridiron Gang · ESPN')).toBeInTheDocument()
    expect(within(card).getByText(/1 more league where someone else has him could not be read/)).toBeInTheDocument()
  })

  it('in league mode, keeps the single-league card even when cross-league windows were passed', () => {
    renderCore({ selectedLeagueId: 'L-gang', leagueView: LEAGUE_VIEW, presence: PRESENCE, windows: [PRESENCE.data], nowIso: '2026-10-24T14:30:00.000Z' })
    const side = screen.getByRole('complementary', { name: 'What to do' })
    expect(within(side).getByRole('region', { name: 'Trade window · when they move' })).toBeInTheDocument()
    expect(within(side).queryByRole('region', { name: 'Trade windows · who’s reachable' })).toBeNull()
  })

  it('keeps the column out when there is neither impact nor a window', () => {
    renderCore({ selectedLeagueId: 'L-gang', leagueView: LEAGUE_VIEW })
    expect(screen.queryByRole('complementary', { name: 'What to do' })).not.toBeInTheDocument()
  })
})

describe('Player Finder — game day', () => {
  const NOW = '2026-10-25T16:18:00.000Z' // 42 minutes before his 1:00pm ET kickoff

  it('puts the lineup lock on every league where he is yours, and no banner while he is healthy', () => {
    renderCore({ nowIso: NOW })
    expect(screen.getAllByText('locks in 42 min')).toHaveLength(3) // Warriors, Dragons, Elites — not Gridiron Gang
    expect(screen.queryByRole('region', { name: 'Game day' })).toBeNull()
  })

  it('tells a phone where the tap lands — this fixture’s Yahoo button is the LEAGUE page, which the Yahoo app does not take on an iPhone; "may open" on Android; nothing on a desktop', () => {
    const out = { ...DETAIL, injury: { available: true, data: { status: 'Out', description: 'Ankle', reportedAt: null } } }
    const withUa = (ua: string, run: () => void) => {
      const original = Object.getOwnPropertyDescriptor(window.navigator, 'userAgent')
      Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true })
      try {
        run()
      } finally {
        if (original) Object.defineProperty(window.navigator, 'userAgent', original)
        else delete (window.navigator as unknown as Record<string, unknown>).userAgent
      }
    }
    withUa('Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1', () => {
      const { unmount } = renderCore({ detail: out, nowIso: NOW })
      const button = within(screen.getByRole('region', { name: 'Game day' })).getAllByRole('link')[0]!
      expect(button).toHaveTextContent('Open in Yahoo · League') // no team id in the fixture: the verified lineup format cannot be built, so it is the league page
      expect(within(button).getByText('Opens Yahoo on the web')).toHaveAttribute('data-landing', 'web')
      unmount()
    })
    withUa('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36', () => {
      const { unmount } = renderCore({ detail: out, nowIso: NOW })
      const button = within(screen.getByRole('region', { name: 'Game day' })).getAllByRole('link')[0]!
      expect(within(button).getByText('May open the Yahoo app')).toHaveAttribute('data-landing', 'unknown')
      unmount()
    })
    // jsdom's own user agent is a desktop: no claim at all.
    renderCore({ detail: out, nowIso: NOW })
    expect(screen.queryByText(/Opens in the|May open the|on the web/)).toBeNull()
  })

  it('leads with the game-day banner when he is Out: status, kickoff, the lock, and an Open-lineup button per league where he starts', () => {
    renderCore({ detail: { ...DETAIL, injury: { available: true, data: { status: 'Out', description: 'Ankle', reportedAt: null } } }, nowIso: NOW })
    const banner = screen.getByRole('region', { name: 'Game day' })
    expect(banner).toHaveAttribute('data-tone', 'bad')
    expect(within(banner).getByText('Out · Ankle')).toBeInTheDocument()
    expect(within(banner).getByText('vs MIA · Sun 1:00p ET')).toBeInTheDocument()
    expect(within(banner).getByText('locks in 42 min')).toHaveAttribute('data-lock', 'soon')
    expect(within(banner).getByText('Starting in 1 of your league — move Kincaid before kickoff.')).toBeInTheDocument()
    // Waiver Warriors is the one league where he starts (Dragons: bench, Elites: IR); its button opens Yahoo.
    const buttons = within(banner).getAllByRole('link')
    expect(buttons).toHaveLength(1)
    expect(buttons[0]).toHaveTextContent('Waiver Warriors')
    expect(buttons[0].getAttribute('href')).toMatch(/yahoo\.com\/f1\/55/)
    expect(buttons[0]).toHaveAttribute('target', '_blank')
    // The fixture's Yahoo slot carries no team id, so the verified lineup format cannot build; the league page is offered and labelled as such.
    expect(buttons[0].textContent).toMatch(/^Open (lineup in Yahoo|in Yahoo · League)/)
    // The banner sits above the tiles, at the top of the card — with the phone's league cards right under it (2026-10-08).
    const card = banner.closest('.af-pf-detail') as HTMLElement
    expect(card.querySelector('.af-pf-gameday + .af-pfg-leagues .af-pf-cards')).not.toBeNull()
    expect(card.querySelector('.af-pfg-leagues ~ .af-pf-compare-entry')).not.toBeNull()
  })

  it('offers no Open-lineup button for a best-ball league — the platform sets that lineup itself', () => {
    const leagues = DETAIL.leagues.available ? DETAIL.leagues.data : []
    const bestBall = {
      ...DETAIL,
      injury: { available: true, data: { status: 'Out', description: 'Ankle', reportedAt: null } },
      leagues: { available: true, data: leagues.map((l) => (l.leagueId === 'L-warriors' ? { ...l, bestBall: true } : l)) },
    } as PlayerDetail
    renderCore({ detail: bestBall, nowIso: NOW })
    const banner = screen.queryByRole('region', { name: 'Game day' })
    expect(banner ? within(banner).queryAllByRole('link') : []).toHaveLength(0)
  })

  it('says there is nothing to move when he is benched everywhere, and stays quiet with no kickoff on file', () => {
    const benched = { ...DETAIL, injury: { available: true, data: { status: 'Questionable', description: 'Knee', reportedAt: null } }, impact: { available: true, data: IMPACT.map((i) => ({ ...i, slot: 'BENCH', isStarting: false })) } }
    renderCore({ detail: benched, nowIso: NOW })
    const banner = screen.getByRole('region', { name: 'Game day' })
    expect(banner).toHaveAttribute('data-tone', 'warn')
    expect(within(banner).getByText('On your bench in 3 leagues — nothing to move before kickoff.')).toBeInTheDocument()
    expect(within(banner).queryByRole('link')).toBeNull()

    // No kickoff on file: no banner and no row chips — the card says nothing it cannot time.
    const { container } = renderCore({ detail: { ...benched, game: { available: false, reason: 'no game on the schedule for BUF in week 12' } }, nowIso: NOW })
    expect(container.querySelector('.af-pf-gameday')).toBeNull()
    expect(container.querySelectorAll('.af-pf-lock')).toHaveLength(0)
    expect(screen.getAllByRole('region', { name: 'Game day' })).toHaveLength(1) // only the first render's
  })
})

describe('Player Finder — game-day home', () => {
  const NOW = '2026-10-25T16:18:00.000Z'
  const TRIAGE: NonNullable<React.ComponentProps<typeof PlayerFinder>['triage']> = {
    available: true,
    data: {
      week: { season: 2026, week: 12 },
      leaguesRead: 3,
      startersRead: 27,
      rows: [
        {
          player: { sport: 'NFL', externalId: 'ri-1', sleeperId: '10236', name: 'Dalton Kincaid', position: 'TE', team: 'BUF', imageUrl: null },
          status: { tone: 'bad', label: 'Out' },
          description: 'Ankle',
          reportedAt: null,
          leagues: [
            { leagueId: 'L-dragons', leagueName: 'Dynasty Dragons', platform: 'sleeper', platformLeagueId: '1313566817444167680', season: 2026, teamId: '1' },
            { leagueId: 'L-elites', leagueName: 'End Zone Elites', platform: 'espn', platformLeagueId: '919055222', season: 2026, teamId: '7' },
          ],
          kickoff: '2026-10-25T17:00:00.000Z',
          noGame: false,
          bye: false,
          inactive: null,
        },
        {
          player: { sport: 'NFL', externalId: 'ri-4', sleeperId: '8130', name: 'Jake Ferguson', position: 'TE', team: 'DAL', imageUrl: null },
          status: null,
          description: null,
          reportedAt: null,
          leagues: [{ leagueId: 'L-dragons', leagueName: 'Dynasty Dragons', platform: 'sleeper' }],
          kickoff: null,
          noGame: true,
          bye: false,
        },
      ],
    },
  }

  it('shows the flagged starters before any search, each row opening his card, with his lock', () => {
    render(<PlayerFinder query="" matches={[]} detail={null} leagueCount={6} signedIn triage={TRIAGE} nowIso={NOW} />)
    const card = screen.getByRole('region', { name: 'Game day · your flagged starters' })
    // The week shows; how many lineups were read sits behind a "?" (2026-11-13 guide).
    expect(within(card).getByText('week 12')).toBeInTheDocument()
    expect(within(card).getByText('3 of 6 lineups read').closest('details.af-pfg-why')).not.toBeNull()
    const rows = [...card.querySelectorAll('li.af-pf-triage-row')] as HTMLElement[]
    expect(rows).toHaveLength(2)
    const links = within(rows[0]).getAllByRole('link')
    expect(links[0]).toHaveAttribute('href', '/core/players?q=Dalton%20Kincaid&player=NFL%3Ari-1')
    expect(within(rows[0]).getByText('Out · Ankle')).toBeInTheDocument()
    expect(within(rows[0]).getByText(/starting in 2 leagues/)).toBeInTheDocument()
    // One lineup button per league ON THE ROW (2026-09-27) — no round trip through the card.
    const sleeperBtn = within(rows[0]).getByRole('link', { name: /Dynasty Dragons — open the lineup on Sleeper/ })
    expect(sleeperBtn).toHaveAttribute('href', 'https://sleeper.com/leagues/1313566817444167680/team')
    expect(sleeperBtn).toHaveAttribute('target', '_blank')
    const espnBtn = within(rows[0]).getByRole('link', { name: /End Zone Elites — open the lineup on ESPN/ })
    expect(espnBtn.getAttribute('href')).toBe(lineupLink({ id: 'L-elites', platform: 'espn', platformLeagueId: '919055222', season: 2026, name: 'End Zone Elites', teamId: '7' })!.href)
    expect(within(rows[0]).getByText('locks in 42 min')).toHaveAttribute('data-lock', 'soon')
    expect(rows[1]).toHaveAttribute('data-nogame', 'true')
    // A plain schedule gap (the fixture's `bye: false`): the chip says so, and there is no kickoff to count down to.
    expect(within(rows[1]).getByText('No game on the schedule')).toBeInTheDocument()
    expect(within(rows[1]).getByText('no kickoff to count down to')).toBeInTheDocument()
  })

  it('says the lineups are clear when nothing is flagged, gives the loader’s reason when it could not read, and stays out once a player is open', () => {
    render(<PlayerFinder query="" matches={[]} detail={null} leagueCount={6} signedIn triage={{ ...TRIAGE, data: { ...TRIAGE.data, rows: [] } }} nowIso={NOW} />)
    expect(screen.getByText('No flagged starters across your lineups week 12. Search any player above.')).toBeInTheDocument()

    render(<PlayerFinder query="" matches={[]} detail={null} leagueCount={0} signedIn triage={{ available: false, reason: 'connect a league to see your starters here' }} nowIso={NOW} />)
    expect(screen.getByText('connect a league to see your starters here.')).toBeInTheDocument()

    renderCore({ triage: TRIAGE, nowIso: NOW })
    expect(screen.getAllByRole('region', { name: 'Game day · your flagged starters' })).toHaveLength(2) // the two home renders above; none for the open card
  })

  it('shows a pregame inactive on the triage list with the announce clock instead of the report time', () => {
    const inactiveRow = { ...TRIAGE.data.rows[0]!, status: { tone: 'bad' as const, label: 'Inactive' }, reportedAt: '2026-10-25T15:32:00.000Z', inactive: { announcedAt: '2026-10-25T15:32:00.000Z', minutesBeforeKickoff: 88, clock: '11:32a ET' } }
    render(<PlayerFinder query="" matches={[]} detail={null} leagueCount={6} signedIn triage={{ ...TRIAGE, data: { ...TRIAGE.data, rows: [inactiveRow] } }} nowIso={NOW} />)
    const card = screen.getByRole('region', { name: 'Game day · your flagged starters' })
    expect(within(card).getByText('Inactive · Ankle')).toBeInTheDocument()
    expect(within(card).getByText('declared inactive at 11:32a ET · 88 min before kickoff')).toBeInTheDocument()
    expect(within(card).queryByText(/reported/)).toBeNull()
  })
})

describe('Player Finder — report time and bye', () => {
  const NOW = '2026-10-25T16:18:00.000Z'
  // 28 clubs on file in week 9: a real bye slate. Buffalo is not among them.
  const BYE_SLATE = Object.fromEntries(
    ['ARI', 'ATL', 'BAL', 'CAR', 'CHI', 'CIN', 'CLE', 'DAL', 'DEN', 'DET', 'GB', 'HOU', 'IND', 'JAX', 'KC', 'LAC', 'LAR', 'LV', 'MIA', 'MIN', 'NE', 'NO', 'NYG', 'NYJ', 'PHI', 'PIT', 'SEA', 'SF'].map((c) => [c, '2026-10-25T17:00:00.000Z']),
  )

  it('says when the feed reported it, in the banner and the injury section', () => {
    renderCore({
      detail: { ...DETAIL, injury: { available: true, data: { status: 'Out', description: 'Ankle', reportedAt: new Date('2026-10-25T15:12:00.000Z') } } },
      nowIso: NOW,
    })
    const banner = screen.getByRole('region', { name: 'Game day' })
    expect(within(banner).getByText('reported Sun 11:12a ET')).toBeInTheDocument()
    expect(screen.getAllByText('reported Sun 11:12a ET')).toHaveLength(2) // banner + injury section
  })

  it('calls an Out that landed inside the pregame window "Inactive" and leads the banner with the announcement', () => {
    // Out reported 11:32a ET for a 1:00p kickoff — 88 minutes before: the inactive list.
    renderCore({
      detail: { ...DETAIL, injury: { available: true, data: { status: 'Out', description: 'Ankle', reportedAt: new Date('2026-10-25T15:32:00.000Z') } } },
      nowIso: NOW,
    })
    const banner = screen.getByRole('region', { name: 'Game day' })
    expect(banner).toHaveAttribute('data-inactive', 'true')
    expect(within(banner).getByText('Inactive · Ankle')).toBeInTheDocument()
    expect(within(banner).getByText('Declared inactive at 11:32a ET, 88 min before kickoff. Starting in 1 of your league — move Kincaid before kickoff.')).toBeInTheDocument()
    expect(within(banner).getByText('reported 46 min ago')).toBeInTheDocument()
    // The header chip says it too; the injury section keeps the feed's own word.
    expect(screen.getAllByText('Inactive · Ankle').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Out')).toBeInTheDocument()
  })

  it('does not call a Friday ruling inactive', () => {
    renderCore({
      detail: { ...DETAIL, injury: { available: true, data: { status: 'Out', description: 'Ankle', reportedAt: new Date('2026-10-23T20:31:00.000Z') } } },
      nowIso: NOW,
    })
    const banner = screen.getByRole('region', { name: 'Game day' })
    expect(banner).not.toHaveAttribute('data-inactive')
    expect(within(banner).getByText('Out · Ankle')).toBeInTheDocument()
    expect(screen.queryByText(/Declared inactive/)).toBeNull()
  })

  it('marks a bye beside readiness and leads with a bye banner that still offers the lineup buttons', () => {
    renderCore({
      detail: { ...DETAIL, game: { available: false, reason: 'no game on the schedule for BUF in week 9' }, kickoffs: BYE_SLATE, scheduleWeek: { season: 2026, week: 9 } },
      nowIso: NOW,
    })
    expect(screen.getAllByText('Bye · wk 9').length).toBeGreaterThanOrEqual(2) // header chip + banner chip
    const banner = screen.getByRole('region', { name: 'Game day' })
    expect(banner).toHaveAttribute('data-kind', 'bye')
    expect(within(banner).getByText('Ready · Ankle')).toBeInTheDocument() // readiness still shown: a Ready player on bye scores nothing
    expect(within(banner).getByText('On bye this week — Kincaid is in your starting lineup in 1 league; bench him before those lineups lock.')).toBeInTheDocument()
    expect(within(banner).getAllByRole('link')).toHaveLength(1)
    expect(screen.queryAllByText(/locks in/)).toHaveLength(0) // no kickoff, so no row clocks either
  })

  it('reads a schedule gap as "no game on the schedule", never as a bye', () => {
    // Week 1, 30 clubs on file: one fixture is missing, nobody is on bye.
    const gap = Object.fromEntries(Object.entries(BYE_SLATE).slice(0, 30 - 2))
    renderCore({
      detail: { ...DETAIL, game: { available: false, reason: 'no game on the schedule for BUF in week 1' }, kickoffs: { ...gap, TB: '2026-10-25T17:00:00.000Z', TEN: '2026-10-25T17:00:00.000Z', WAS: '2026-10-25T17:00:00.000Z', X1: '2026-10-25T17:00:00.000Z' }, scheduleWeek: { season: 2026, week: 1 } },
      nowIso: NOW,
    })
    expect(screen.getAllByText('No game on the schedule').length).toBeGreaterThanOrEqual(1)
    expect(screen.queryByText(/Bye · wk/)).toBeNull()
    expect(screen.getByRole('region', { name: 'Game day' })).toHaveAttribute('data-kind', 'no-game')
  })
})

describe('Player Finder — legal bench swaps', () => {
  const KICKED_OFF = '2026-10-25T17:30:00.000Z' // the 1:00 games are under way

  it('marks a swap candidate whose game has kicked off as locked, never green, and last', () => {
    const detail: PlayerDetail = {
      ...DETAIL,
      impact: {
        available: true,
        data: [
          impact({
            leagueId: 'L-dragons',
            leagueName: 'Dynasty Dragons',
            platform: 'sleeper',
            slot: 'BENCH',
            afPoints: { available: true, data: { points: 15.4, matchedKeys: 4, scoredKeys: 30 } },
            replacements: {
              available: true,
              data: [
                { playerId: 'fergie', name: 'Jake Ferguson', position: 'TE', team: 'DAL', afPoints: 17.0, delta: 1.6, injuryStatus: null, from: 'STARTER' },
                { playerId: 'likely', name: 'Isaiah Likely', position: 'TE', team: 'BAL', afPoints: 12.3, delta: -3.1, injuryStatus: null, from: 'BENCH' },
              ],
            },
          }),
        ],
      },
    }
    renderCore({ detail, nowIso: KICKED_OFF })
    const card = screen.getByRole('region', { name: 'Swap candidates on your bench' })
    const rows = within(card).getAllByRole('listitem')
    // Likely (BAL, not in the map) is movable and first; Ferguson (DAL, kicked off) is locked and last despite the better number.
    expect(within(rows[0]).getByText('Isaiah Likely')).toBeInTheDocument()
    expect(rows[1]).toHaveAttribute('data-locked', 'true')
    expect(within(rows[1]).getByText(/locked · kicked off Sun 1:00p ET/)).toBeInTheDocument()
    expect(within(rows[1]).getByText('17.0')).not.toHaveAttribute('data-better')
    expect(within(card).getByText(/1 is locked — their games have kicked off/)).toBeInTheDocument()
  })

  it('keeps a locked recommended move in the list without its button, and says his own game has started in the banner', () => {
    // Questionable, not out: a man who is out is never recommended into a lineup (player-finder-button-advice.test.tsx).
    renderCore({ detail: { ...DETAIL, injury: { available: true, data: { status: 'Questionable', description: 'Ankle', reportedAt: null } } }, nowIso: KICKED_OFF })
    // Kincaid (BUF) kicked off: the Dragons swap cannot be made.
    const moves = screen.getByRole('region', { name: 'Recommended moves' })
    const swap = within(moves).getByText(/Swap Ferguson out for Kincaid/).closest('li') as HTMLElement
    expect(within(swap).getByText('locked')).toBeInTheDocument()
    expect(within(swap).queryByRole('link', { name: /Open in Sleeper/ })).toBeNull()
    expect(within(swap).getByText(/locked — both games have kicked off/)).toBeInTheDocument()

    const banner = screen.getByRole('region', { name: 'Game day' })
    expect(within(banner).getByText('His game has kicked off — Kincaid is locked in your lineup in 1 league; nothing can move now.')).toBeInTheDocument()
    expect(within(banner).queryByRole('link')).toBeNull()
    expect(within(banner).getByText('locked · kicked off Sun 1:00p ET')).toHaveAttribute('data-lock', 'locked')
  })

  it('locks a claim whose free agent has kicked off and keeps the one whose club has not', () => {
    // Schoonmaker (DAL) kicked off at 1:00; Likely (BAL) is not on the map. Kincaid is healthy, so no swap competes.
    renderCore({ detail: { ...DETAIL, recommendedMoves: { available: true, data: [CLAIM, CLAIM_DAL] } }, nowIso: KICKED_OFF })
    const moves = screen.getByRole('region', { name: 'Recommended moves' })
    const dal = within(moves).getByText('Claim Luke Schoonmaker over Kincaid').closest('li') as HTMLElement
    expect(within(dal).getByText('locked')).toBeInTheDocument()
    expect(within(dal).queryByRole('link', { name: /Open in Sleeper/ })).toBeNull()
    expect(within(dal).getByText(/locked — Schoonmaker’s game kicked off Sun 1:00p ET/)).toBeInTheDocument()
    const bal = within(moves).getByText('Claim Isaiah Likely over Kincaid').closest('li') as HTMLElement
    expect(within(bal).queryByText('locked')).toBeNull()
    expect(within(bal).getByRole('link')).toBeInTheDocument()
    // The makeable claim sorts above the locked one.
    const titles = within(moves).getAllByRole('heading', { level: 4 }).map((h) => h.textContent)
    expect(titles.indexOf('Claim Isaiah Likely over Kincaid')).toBeLessThan(titles.indexOf('Claim Luke Schoonmaker over Kincaid'))
  })
})

describe('Player Finder — compare', () => {
  const FERGUSON: PlayerDetail = {
    ...DETAIL,
    player: { ...DETAIL.player, externalId: 'ri-2', sleeperId: '8130', name: 'Jake Ferguson', team: 'Dallas Cowboys', number: 87, rosteredIn: 1, platforms: ['sleeper'] },
    injury: { available: true, data: { status: 'Questionable', description: 'Knee', reportedAt: null } },
    projection: { available: true, data: { points: 11.2, season: '2026', week: 12 } },
    leagues: {
      available: true,
      data: [{ leagueId: 'L-dragons', leagueName: 'Dynasty Dragons', platform: 'sleeper', format: 'Dynasty PPR', platformLeagueId: '123456', season: 2026, slot: 'STARTER', isYours: true, owner: null }],
    },
    impact: { available: true, data: [impact({ leagueId: 'L-dragons', leagueName: 'Dynasty Dragons', platform: 'sleeper', slot: 'STARTER', afPoints: { available: true, data: { points: 13.0, matchedKeys: 4, scoredKeys: 30 } } })] },
    recommendedMoves: { available: false, reason: 'none in fixture' },
  }

  it('offers a compare box under the open player, and every other match row as the second name', () => {
    renderCore({ matches: [DETAIL.player, FERGUSON.player], selectedLeagueId: 'L-gang' })
    expect(screen.getByRole('combobox', { name: 'Compare with another player' })).toHaveValue('')
    // Once on the desktop match row, once on the phone's "also matched" chip; the same target either way.
    const vs = screen.getAllByRole('link', { name: 'Compare with Jake Ferguson' })
    expect(vs).toHaveLength(2)
    for (const a of vs) expect(a).toHaveAttribute('href', '/core/players?q=Dalton%20Kincaid&player=NFL%3Ari-1&vs=NFL%3Ari-2&league=L-gang')
    // The open player is not offered against himself.
    expect(screen.queryByRole('link', { name: 'Compare with Dalton Kincaid' })).toBeNull()
    // The single card is still the one on screen.
    expect(screen.queryByRole('heading', { level: 3, name: 'Jake Ferguson' })).toBeNull()
  })

  it('puts the two side by side in place of the single card when a second player is held, with Swap and Clear', () => {
    renderCore({ compare: FERGUSON, selectedLeagueId: 'L-gang' })
    expect(screen.getByRole('heading', { level: 2, name: 'Dalton Kincaid' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 3, name: 'Jake Ferguson' })).toBeInTheDocument()
    // Only Dragons has a priced pair. It must not drive the verdict in Gang.
    expect(screen.getByText('No matching weekly projections for this league.')).toBeInTheDocument()
    expect(screen.queryByText(/Kincaid beats Ferguson/)).toBeNull()
    const leagueTable = screen.getByRole('table', { name: 'Across your leagues' })
    expect(within(leagueTable).getByText('Gridiron Gang')).toBeInTheDocument()
    expect(within(leagueTable).queryByText('Dynasty Dragons')).toBeNull()
    expect(screen.getByRole('link', { name: 'Swap' })).toHaveAttribute('href', '/core/players?q=Jake%20Ferguson&player=NFL%3Ari-2&vs=NFL%3Ari-1&league=L-gang')
    expect(screen.getByRole('link', { name: 'Clear' })).toHaveAttribute('href', '/core/players?q=Dalton%20Kincaid&player=NFL%3Ari-1&league=L-gang')
    // The single card's own sections are gone; the compare table has a column per player.
    expect(screen.queryByText(/on 3 of your 6 leagues|In 3 of your 6 leagues/)).toBeNull()
    const table = screen.getByRole('table', { name: 'Across your leagues' })
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['League', 'Kincaid', 'Ferguson', 'Gap'])
  })
})

describe('Player Finder — signed out', () => {
  it('gates the league sections behind a sign-in reason and renders no verdict', () => {
    render(<PlayerFinder query="" matches={[]} detail={DETAIL} leagueCount={0} signedIn={false} />)
    expect(screen.getAllByText(/Sign in to see which of your leagues roster him/).length).toBeGreaterThan(0)
    expect(screen.queryByRole('table')).toBeNull()
  })
})

describe('Player Finder — IDP value', () => {
  /**
   * FantasyCalc prices no defenders, so 719 rostered players had no value anywhere. The tile
   * carries the league-free IDP board's number — and the reference league it is relative to.
   */
  const PARSONS: PlayerDetail = {
    ...DETAIL,
    player: { ...DETAIL.player, name: 'Micah Parsons', position: 'LB', team: 'Green Bay Packers' },
    idpValue: {
      value: 3284,
      positionRank: 4,
      reference: { numTeams: 12, idpStarters: 3, scoringFormat: 'IDP' },
      computedAt: '2026-09-06T15:00:00.000Z',
    },
  }

  it('shows the value for a defender', () => {
    renderCore({ detail: PARSONS })
    expect(screen.getByText('IDP value')).toBeInTheDocument()
    // Rendered with toLocaleString, so the separator matters to a reader.
    expect(screen.getByText('3,284')).toBeInTheDocument()
  })

  it('🛑 RENDERS THE REFERENCE LEAGUE BESIDE IT — the number is meaningless alone', () => {
    /*
     * "Worth 3,284" is a fact about a 12-team league starting three defenders, not about the
     * world. If this assertion ever fails, the tile is making a claim the board cannot support.
     */
    renderCore({ detail: PARSONS })
    expect(screen.getByText(/12-team/)).toBeInTheDocument()
    expect(screen.getByText(/3 IDP/)).toBeInTheDocument()
    expect(screen.getByText(/rank 4/)).toBeInTheDocument()
  })

  it('🛑 RENDERS NO TILE AT ALL when there is no value — not an empty one', () => {
    /*
     * A defender the board has not priced is UNMEASURED, not worthless, and "—" beside a value
     * label reads as the latter. The base DETAIL fixture carries no idpValue, which is also the
     * state every player is in before the cron has run.
     */
    renderCore({ detail: { ...PARSONS, idpValue: null } })
    expect(screen.queryByText('IDP value')).toBeNull()
    expect(screen.queryByText('3,284')).toBeNull()
  })

  it('[control] a non-defender never carries one', () => {
    renderCore()
    expect(screen.queryByText('IDP value')).toBeNull()
  })
})

/*
 * The player-depth paywall (AF Pro, from Oct 15). The PAGE withholds the data — no compare, trade
 * visual, windows or pickups are loaded for a locked viewer — so these render what the page would
 * hand over: the detail with its pickups withheld, and no presence or windows.
 */
describe('Player Finder — player depth paywall', () => {
  const START = new Date('2026-10-15T04:00:00.000Z')
  const LOCKED = decideCoreDepth('player_depth', { live: true, startsAt: START, hasPlan: false })
  const PRELAUNCH = decideCoreDepth('player_depth', { live: false, startsAt: START, hasPlan: false })
  const PAID = decideCoreDepth('player_depth', { live: true, startsAt: START, hasPlan: true })
  const WITHHELD: PlayerDetail = {
    ...DETAIL,
    recommendedMoves: { available: false, reason: 'pickup options are part of AF Pro' },
  }

  it('locked: the moves and the decision column become locks that go to AF Pro', () => {
    renderCore({ detail: WITHHELD, depthAccess: LOCKED })
    expect(screen.queryByRole('region', { name: 'Recommended moves' })).toBeNull()
    const moves = screen.getByRole('region', { name: 'Recommended moves — AF Pro' })
    // `back=` is the page the lock sits on (lib/monetization/lockReturn.ts, 2026-11-17) — jsdom's `/` here.
    expect(within(moves).getByRole('link', { name: 'Unlock with AF Pro' })).toHaveAttribute('href', '/upgrade?plan=pro&lock=player_depth&offer=monthly&from=lock_player_depth&back=%2F')

    const side = screen.getByRole('complementary', { name: 'What to do' })
    expect(within(side).queryByRole('region', { name: 'Chimmy verdict' })).toBeNull()
    expect(within(side).getByRole('region', { name: 'The verdict, bench swaps and trade windows — AF Pro' })).toBeInTheDocument()
  })

  it('locked: the free "in your leagues" table stays — every row, a way to his lineup, and no word on who to swap', () => {
    renderCore({ detail: WITHHELD, depthAccess: LOCKED })
    const rows = screen.getAllByRole('row').slice(1)
    expect(rows).toHaveLength(4)
    const dragons = rows.find((r) => within(r).queryByText('Dynasty Dragons'))!
    expect(within(dragons).getByText('He projects higher than one of your starters.')).toBeInTheDocument()
    expect(within(dragons).getByRole('link', { name: 'Start Kincaid in Sleeper' })).toHaveAttribute(
      'href',
      'https://sleeper.com/leagues/123456/team',
    )
    expect(within(dragons).queryByText(/Ferguson/)).toBeNull()
  })

  it('locked, in a league where someone else has him: the trade view is a lock, the ownership card is not', () => {
    renderCore({ detail: WITHHELD, depthAccess: LOCKED, selectedLeagueId: 'L-gang', leagueView: LEAGUE_VIEW })
    expect(screen.getByRole('region', { name: /Gridiron Gang/ })).toHaveAttribute('data-kind', 'other')
    expect(screen.getByRole('region', { name: 'Trading for Dalton Kincaid — AF Pro' })).toBeInTheDocument()
  })

  it('locked: a requested comparison says why it did not appear', () => {
    renderCore({ detail: WITHHELD, depthAccess: LOCKED, compareRequested: true })
    expect(screen.getByRole('region', { name: 'Side-by-side compare — AF Pro' })).toBeInTheDocument()
  })

  it('before launch it all renders, marked "Free until Oct 15 — then AF Pro"', () => {
    renderCore({ depthAccess: PRELAUNCH })
    expect(screen.getByRole('region', { name: 'Recommended moves' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Chimmy verdict' })).toBeInTheDocument()
    const notes = screen.getAllByTestId('core-free-until-player_depth')
    expect(notes.length).toBeGreaterThan(0)
    expect(notes[0]).toHaveTextContent('Free until Oct 15 — then AF Pro')
    expect(screen.queryByTestId('core-lock-player_depth')).toBeNull()
  })

  it('a plan holder sees it all, with no lock and no note', () => {
    renderCore({ depthAccess: PAID, compareRequested: true })
    expect(screen.getByRole('region', { name: 'Recommended moves' })).toBeInTheDocument()
    expect(screen.queryByTestId('core-lock-player_depth')).toBeNull()
    expect(screen.queryByTestId('core-free-until-player_depth')).toBeNull()
  })
})

describe('Player Finder — the deeper card (Phase 1)', () => {
  const DEPTH = {
    season: { available: false as const, reason: 'none in fixture' },
    nextGame: { available: true as const, data: { opponent: 'MIA', home: true, kickoff: '2026-10-25T17:00:00.000Z', market: { impliedTeamTotal: 27.5, spread: -6.5, gameTotal: 48.5, winProbability: 0.71, isStale: false } } },
    upcoming: { available: false as const, reason: 'none in fixture' },
    news: { available: true as const, data: [{ title: 'Kincaid limited Thursday', source: 'espn', url: null, publishedAt: null }] },
    leagueValues: { 'L-warriors': { value: 4210, base: 4210, fitNote: null, mode: 'redraft' as const, numQbs: 1 as const } },
  }

  it('adds next game, news and a per-league Value column', () => {
    const { container } = renderCore({ depth: DEPTH })
    expect(screen.getByRole('region', { name: 'Next game' })).toHaveTextContent('his team implied for 27.5 pts')
    expect(screen.getByRole('region', { name: 'News' })).toHaveTextContent('Kincaid limited Thursday')
    expect(screen.getByRole('columnheader', { name: 'Value' })).toBeInTheDocument()
    expect(container.querySelector('td.af-pf-col-value .af-pf-value')).toHaveTextContent('4,210')
  })

  it('puts the same value on the phone cards, with the FantasyCalc credit under them', () => {
    const { container } = renderCore({ depth: DEPTH })
    const cards = container.querySelector<HTMLElement>('.af-pf-cards')!
    const values = [...cards.querySelectorAll('.af-pf-lcard .af-pf-value-inline')].map((e) => e.textContent)
    expect(values).toEqual([' · value 4,210'])
    // The table's own credit is hidden on a phone with the table, so this one has to be inside the cards.
    expect(cards.querySelectorAll('[data-fantasycalc-credit] a')).toHaveLength(1)
  })

  it('has no value and no credit on the cards when no league on them has one', () => {
    const { container } = renderCore({ depth: { ...DEPTH, leagueValues: {} } })
    const cards = container.querySelector<HTMLElement>('.af-pf-cards')!
    expect(cards.querySelector('.af-pf-lcard')).not.toBeNull()
    expect(cards.querySelector('.af-pf-value-inline')).toBeNull()
    expect(cards.querySelector('[data-fantasycalc-credit]')).toBeNull()
  })

  it('has no Value column at all for a viewer without AF Pro (leagueValues null)', () => {
    const { container } = renderCore({ depth: { ...DEPTH, leagueValues: null } })
    expect(screen.queryByRole('columnheader', { name: 'Value' })).toBeNull()
    expect(container.querySelector('.af-pf-cards .af-pf-value-inline')).toBeNull()
  })

  it('marks each upcoming week with its matchup rank when the page passes one', () => {
    const upcoming = {
      available: true as const,
      data: { season: 2026, weeks: [{ week: 8, opponent: 'MIA', home: true, bye: false, projection: null }, { week: 9, opponent: null, home: false, bye: true, projection: null }] },
    }
    const matchupOutlook = {
      position: 'TE',
      season: 2026,
      leagueAverage: 14,
      minGames: 3,
      reads: { 8: { week: 8, opponent: 'MIA', tier: 'soft' as const, rank: 2, of: 32, allowedPerGame: 24.1, games: 3 } },
    }
    renderCore({ depth: { ...DEPTH, upcoming }, matchupOutlook })
    const region = screen.getByRole('region', { name: 'Next game' })
    expect(region).toHaveTextContent('Soft #2')
    expect(region).toHaveTextContent('2nd-softest vs TEs')
    expect(region).toHaveTextContent('among 32 defenses')
  })

  it('renders exactly as before with no depth', () => {
    renderCore()
    expect(screen.queryByRole('region', { name: 'Next game' })).toBeNull()
    expect(screen.queryByRole('columnheader', { name: 'Value' })).toBeNull()
  })
})

describe('Player Finder — the start/sit call, league by league (Phase 3a)', () => {
  const NOW = '2026-10-25T16:18:00.000Z'
  it('gives each of your leagues a call on the card, and leaves a best-ball league out', () => {
    const { unmount } = renderCore({ nowIso: NOW })
    const panel = screen.getByRole('region', { name: 'Your call, league by league' })
    const leagueNames = within(panel).getAllByRole('listitem').map((li) => li.querySelector('.af-pf-call-league')?.textContent)
    expect(leagueNames).toContain('Waiver Warriors')
    unmount()

    const leagues = DETAIL.leagues.available ? DETAIL.leagues.data : []
    const bestBall = { ...DETAIL, leagues: { available: true, data: leagues.map((l) => (l.leagueId === 'L-warriors' ? { ...l, bestBall: true } : l)) } } as PlayerDetail
    renderCore({ detail: bestBall, nowIso: NOW })
    const again = screen.queryByRole('region', { name: 'Your call, league by league' })
    const names = again ? within(again).getAllByRole('listitem').map((li) => li.querySelector('.af-pf-call-league')?.textContent) : []
    expect(names).not.toContain('Waiver Warriors')
  })
})

/*
 * AllFantasy's own projection on the Finder (2026-09-30). The loader sends the engine's
 * standard-scoring number; the screen carries it into each league with that league's provider
 * number, the same carry-over every /core surface uses (afEngineCarry.ts).
 */
describe('Player Finder — AllFantasy projection', () => {
  const AF = { available: true as const, data: { points: 14.5, season: '2026', week: 12 } }
  const carry = (leaguePts: number) => Math.round(14.5 * (leaguePts / 13.8) * 100) / 100

  it('shows the AF tile across leagues at standard scoring', () => {
    renderCore({ detail: { ...DETAIL, afProjection: AF } })
    const tile = screen.getByText('AF proj wk 12').closest('.af-pf-tile') as HTMLElement
    expect(tile.querySelector('.af-pg-stat-value')?.textContent).toBe('14.5')
    expect(tile.textContent).toContain('Standard scoring')
  })

  it('carries AF into each league row by that row’s own provider figure', () => {
    const { container } = renderCore({ detail: { ...DETAIL, afProjection: AF }, signedIn: true })
    const rows = [...container.querySelectorAll('.af-pf-table tbody tr')]
    let priced = 0
    for (const row of rows) {
      const proj = row.querySelector('td.af-pf-col-proj:not(.af-pf-col-af)')?.textContent?.trim() ?? ''
      const af = row.querySelector('td.af-pf-col-af')?.textContent?.trim() ?? ''
      if (/^\d/.test(proj)) {
        priced += 1
        expect(af).toBe(carry(Number(proj)).toFixed(1))
      } else {
        expect(af).toBe('—')
      }
    }
    expect(priced).toBeGreaterThan(0)
  })

  it('in league mode the AF tile is carried into the held league’s scoring', () => {
    renderCore({ detail: { ...DETAIL, afProjection: AF }, selectedLeagueId: 'L-gang', leagueView: LEAGUE_VIEW })
    const tile = screen.getByText('AF proj wk 12').closest('.af-pf-tile') as HTMLElement
    // League provider 9.8 against generic 13.8.
    expect(tile.querySelector('.af-pg-stat-value')?.textContent).toBe(carry(9.8).toFixed(1))
    expect(tile.textContent).toContain('this league’s scoring')
  })

  it('draws no AF tile when the loader sent no AF projection', () => {
    renderCore()
    expect(screen.queryByText(/^AF proj/)).toBeNull()
  })
})
