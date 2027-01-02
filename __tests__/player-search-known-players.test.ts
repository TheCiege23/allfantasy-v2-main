/**
 * Player search puts the players people mean first, in every sport (2027-01-01).
 *
 * Live that day, `/api/players/search` read names A to Z and stopped after a hundred rows, so "curry" came back
 * without Stephen Curry, "james" without LeBron James and "allen" without Josh Allen. Each sport's best season
 * projections are now read by id, ahead of the alphabet.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
const db = vi.hoisted(() => ({ players: vi.fn(), newest: vi.fn(), snapshots: vi.fn(), identities: vi.fn(), rosters: vi.fn() }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    sportsPlayer: { findMany: db.players },
    aFProjectionSnapshot: { findFirst: db.newest, findMany: db.snapshots },
    playerIdentityMap: { findMany: db.identities },
    roster: { findMany: db.rosters },
  },
}))
vi.mock('@/lib/player-assets/playerImageStore', () => ({ withoutDetectablyWrongHeadshots: async (rows: unknown) => rows }))

import { GET } from '@/app/api/players/search/route'
import { suggestPlayers, clearRosterIndexCache } from '@/lib/core-app/playerSuggest'
import { rankGuestSuggestions } from '@/lib/landing/rankGuestSuggestions'
import { findKnownPlayers } from '@/lib/player-search/knownPlayers'
import { matchKnownPlayers, nameStartsAtWord, type KnownPlayer } from '@/lib/player-search/matchKnownPlayers'

type Row = { id: string; externalId: string; source: string; name: string; sport: string; position: string | null; team: string | null; imageUrl: string | null; sleeperId: string | null; age: null; number: number | null; college: null }
const row = (sport: string, source: string, externalId: string, name: string, over: Partial<Row> = {}): Row => ({
  id: `${sport}-${source}-${externalId}`, externalId, source, name, sport, position: 'G', team: null, imageUrl: null, sleeperId: null, age: null, number: null, college: null, ...over,
})

/** The catalog, as production holds it: one row per feed. */
const CATALOG: Row[] = [
  row('NBA', 'rolling_insights', '141', 'Stephen Curry', { team: 'Golden State Warriors', imageUrl: 'https://img.example.com/curry.png' }),
  row('NBA', 'sleeper', 'sleeper:1085', 'Stephen Curry', { team: 'GSW', sleeperId: '1085', number: 30 }),
  row('NBA', 'rolling_insights', '80', 'LeBron James', { team: 'Philadelphia 76ers' }),
  row('NFL', 'sleeper', 'sleeper:4984', 'Josh Allen', { team: 'BUF', position: 'QB', sleeperId: '4984' }),
  row('NFL', 'sleeper', 'sleeper:2212', 'Josh Allen', { position: 'G', sleeperId: '2212' }),
  row('NHL', 'rolling_insights', '2253', 'Quinn Hughes', { team: 'Minnesota Wild', position: 'D' }),
  row('NHL', 'rolling_insights', '2200', 'Jack Hughes', { team: 'New Jersey Devils', position: 'C' }),
  row('NCAAF', 'cfbd', '4870001', 'Jeremiah James', { team: 'Ohio State', position: 'WR' }),
]
/** Names that come before the stars in the alphabet and fill the page, as they did live. */
const strangers = (surname: string, sport: string, n = 30) =>
  Array.from({ length: n }, (_, i) => row(sport, 'rolling_insights', `9${i}`, `A${String.fromCharCode(97 + (i % 26))}${i} ${surname}`, { team: `Club ${i}` }))

/** The season's projections, best first. */
const PROJECTED: Record<string, Array<{ playerId: string; playerName: string }>> = {
  NFL: [{ playerId: 'u-allen', playerName: 'Josh Allen' }],
  NBA: [{ playerId: 'u-curry', playerName: 'Stephen Curry' }, { playerId: 'u-james', playerName: 'LeBron James' }],
  NHL: [{ playerId: 'u-jack', playerName: 'Jack Hughes' }, { playerId: 'u-quinn', playerName: 'Quinn Hughes' }, { playerId: 'u-none', playerName: 'Lost Hughes' }],
  NCAAF: [{ playerId: '4870001', playerName: 'Jeremiah James' }],
}
const IDS = [
  { id: 'u-allen', rollingInsightsId: '3348', sleeperId: '4984' },
  { id: 'u-curry', rollingInsightsId: '141', sleeperId: null },
  { id: 'u-james', rollingInsightsId: '80', sleeperId: null },
  { id: 'u-jack', rollingInsightsId: '2200', sleeperId: null },
  { id: 'u-quinn', rollingInsightsId: '2253', sleeperId: null },
  { id: 'u-none', rollingInsightsId: null, sleeperId: null },
]

type Want = { in: Array<string | null> }
type IdClause = { sport: string; source?: string; externalId?: Want; sleeperId?: Want }
/** The id read finds rows by id. Every other read is the alphabetical one, which the strangers fill. */
function serve(pool: Row[]) {
  db.players.mockImplementation(async ({ where }: { where: { OR?: IdClause[]; sport?: string } }) => {
    const byId = (where.OR ?? []).filter((c) => c.externalId?.in || c.sleeperId?.in)
    if (byId.length) {
      return CATALOG.filter((r) => byId.some((c) => c.sport === r.sport && (c.sleeperId ? c.sleeperId.in.includes(r.sleeperId) : c.source === r.source && c.externalId!.in.includes(r.externalId))))
    }
    return pool.filter((r) => !where.sport || r.sport === where.sport)
  })
}
const search = async (qs: string) => (await (await GET(new Request(`http://localhost/api/players/search?${qs}`))).json()) as Array<Row & { known?: true; slug: string }>

beforeEach(() => {
  vi.clearAllMocks()
  clearRosterIndexCache()
  db.newest.mockResolvedValue({ season: 2026 })
  db.snapshots.mockImplementation(async ({ where, take }: { where: { sport: string }; take: number }) => (PROJECTED[where.sport] ?? []).slice(0, take))
  db.identities.mockImplementation(async ({ where }: { where: { id: { in: string[] } } }) => IDS.filter((i) => where.id.in.includes(i.id)))
  db.rosters.mockResolvedValue([])
})

describe('GET /api/players/search', () => {
  it('🛑 "curry", "james" and "allen" start with the star, ahead of thirty names before his in the alphabet', async () => {
    serve(strangers('Curry', 'NBA'))
    expect((await search('q=curry&limit=8'))[0]).toMatchObject({ name: 'Stephen Curry', known: true, slug: 'stephen-curry-nba-141' })
    serve(strangers('James', 'NBA'))
    expect((await search('q=james&limit=8'))[0]!.name).toBe('LeBron James')
    serve(strangers('Allen', 'NFL').map((r, i) => ({ ...r, sleeperId: `s${i}` })))
    expect((await search('q=allen&limit=8&sport=NFL'))[0]).toMatchObject({ name: 'Josh Allen', sleeperId: '4984' })
  })

  it('the rest follow in name order, to the same limit, and only a star is marked', async () => {
    const pool = strangers('Curry', 'NBA')
    serve(pool)
    const body = await search('q=curry&limit=8')
    expect(body).toHaveLength(8)
    expect(body.slice(1).map((r) => r.id)).toEqual(pool.slice(0, 7).map((r) => r.id))
    expect(body.slice(1).some((r) => 'known' in r)).toBe(false)
  })

  it('a star is one result: his rows from other feeds only fill in what his own lacks', async () => {
    serve(CATALOG.filter((r) => r.name === 'Stephen Curry'))
    const body = await search('q=curry')
    expect(body).toHaveLength(1)
    expect(body[0]).toMatchObject({ source: 'rolling_insights', externalId: '141', number: 30, team: 'Golden State Warriors', imageUrl: 'https://img.example.com/curry.png' })
  })

  it('a namesake is another man and stays: the guard Josh Allen follows the quarterback', async () => {
    serve(CATALOG.filter((r) => r.name === 'Josh Allen'))
    expect((await search('q=josh+allen&sport=NFL')).map((r) => r.sleeperId)).toEqual(['4984', '2212'])
  })

  it('the search still answers when the projections cannot be read', async () => {
    db.newest.mockRejectedValue(new Error('down'))
    const pool = strangers('Curry', 'NBA', 3)
    serve(pool)
    expect((await search('q=curry')).map((r) => r.id)).toEqual(pool.map((r) => r.id))
  })
})

describe('the known players', () => {
  const k = (sport: string, rank: number, name: string): KnownPlayer => ({ sport, rank, name, externalId: `${rank}`, source: 'rolling_insights', sleeperId: null })

  it('match at the start of a word, with or without accents, and never inside one', () => {
    expect(nameStartsAtWord('Nikola Jokić', 'jokic')).toBe(true)
    expect(nameStartsAtWord('Nikola Jokic', 'Jokić')).toBe(true)
    expect(nameStartsAtWord('LeBron James', 'lebron ja')).toBe(true)
    expect(nameStartsAtWord("De'Aaron Fox", 'deaaron')).toBe(true)
    expect(nameStartsAtWord('Alex Akingbulu', 'kin')).toBe(false)
    expect(nameStartsAtWord('Stephen Curry', '.')).toBe(false)
  })

  it('come best first across the pro leagues, with college and soccer below', () => {
    const list = [k('NCAAB', 2, 'James College'), k('NBA', 28, 'LeBron James'), k('NHL', 4, 'James Hockey'), k('NBA', 30, 'James Late')]
    expect(matchKnownPlayers(list, 'james', 10).map((p) => p.name)).toEqual(['James Hockey', 'LeBron James', 'James Late', 'James College'])
    expect(matchKnownPlayers(list, 'james', 2)).toHaveLength(2)
  })

  it('carry the id their page needs: Sleeper for the NFL, the school feed for college football, Rolling Insights for the rest', async () => {
    expect(await findKnownPlayers('allen', null, 5)).toMatchObject([{ sport: 'NFL', sleeperId: '4984' }])
    expect(await findKnownPlayers('james', null, 5)).toMatchObject([
      { sport: 'NBA', source: 'rolling_insights', externalId: '80' },
      { sport: 'NCAAF', source: 'cfbd', externalId: '4870001' },
    ])
    // Nobody is listed who could not be opened.
    expect((await findKnownPlayers('hughes', 'NHL', 5)).map((p) => p.name)).toEqual(['Jack Hughes', 'Quinn Hughes'])
  })
})

describe('the signed-in search', () => {
  it('🛑 hockey: "hughes" starts with Jack and Quinn, where roster counts know nobody', async () => {
    serve(strangers('Hughes', 'NHL'))
    const got = await suggestPlayers({ query: 'hughes', sport: 'NHL', userId: null, loadLeagueIds: async () => [], limit: 8 })
    expect(got.slice(0, 2).map((s) => s.name)).toEqual(['Jack Hughes', 'Quinn Hughes'])
    expect(got).toHaveLength(8)
  })
})

describe('rankGuestSuggestions', () => {
  it('a known player stays above a first name that matches', () => {
    const rows = [
      { id: '1', name: 'LeBron James', sport: 'NBA', position: 'F', team: 'PHI', source: 'rolling_insights', known: true },
      { id: '2', name: 'James Nobody', sport: 'NBA', position: 'G', team: 'UTA', source: 'rolling_insights' },
    ]
    expect(rankGuestSuggestions(rows, 'james', ['NBA']).map((r) => r.id)).toEqual(['1', '2'])
    // Without the mark, closeness decides, as before.
    expect(rankGuestSuggestions(rows.map(({ known: _known, ...r }) => r), 'james', ['NBA']).map((r) => r.id)).toEqual(['2', '1'])
  })
})
