/**
 * Soccer devy, owner's decision 2026-11-30: "build on 2024 rosters for now". Youth prospects come from API-Football's
 * Premier League 2 (league 702), season 2024, stored by a quota-bounded scheduled writer and read DB-first into a
 * SOCCER rookie draft; a drafted youth goes to taxi, and a trade holding one is named, not graded as worthless.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))

import {
  compactSoccerYouthPage,
  loadSoccerYouthProspects,
  parentClubName,
  selectSoccerYouthProspects,
  SOCCER_YOUTH_CACHE_KEY,
  type SoccerYouthRow,
} from '@/lib/player-identity/soccerYouthProspects'
import { ingestSoccerYouthProspects, SOCCER_YOUTH_QUOTA_FLOOR } from '@/lib/player-identity/ingestSoccerYouthProspects'
import { shouldOfferSoccerYouthProspects, soccerYouthRawRows } from '@/lib/draft-room/soccerYouthPoolRows'
import { rowsForTaxiPlacement } from '@/lib/redraft/offseason/placeDraftedRookiesOnTaxi'
import { soccerYouthUnpricedReason } from '@/lib/decision-os/trade/sportDynastyValue'
import { tradeVisualCopy } from '@/lib/core-app/tradeVisualCopy'
import type { ApiFootballPlayersPage } from '@/lib/soccer/apiFootballYouthFetch'

const NOW = new Date('2026-11-30T12:00:00Z')
const fixture = JSON.parse(readFileSync('contracts/api-sports/fixtures/football-players-premier-league-2-2024-p1.json', 'utf8')) as { response: unknown[] }

const young = (id: string, name: string, born: string, club: string, pos: string, minutes: number): SoccerYouthRow => [id, name, born, club, pos, minutes]

describe('the captured 2024 PL2 page', () => {
  it('compacts every player, with a full display name and the parent club', () => {
    const rows = compactSoccerYouthPage(fixture.response)
    expect(rows).toHaveLength(20)
    const trippier = rows.find((r) => r[1].endsWith('Trippier'))
    expect(trippier).toEqual(['169', 'Kieran Trippier', '1990-09-19', 'Newcastle United', 'Defender', expect.any(Number)])
    expect(parentClubName('Arsenal U21')).toBe('Arsenal')
    expect(parentClubName('Brighton U-23')).toBe('Brighton')
    expect(parentClubName('Manchester United')).toBe('Manchester United')
  })

  it('🛑 lists none of page 1 as a prospect: it is first-team veterans playing U21 minutes', () => {
    const { prospects, counts } = selectSoccerYouthProspects(compactSoccerYouthPage(fixture.response), { now: NOW })
    expect(prospects).toEqual([])
    expect(counts.tooOld).toBe(20)
  })
})

describe('the prospect rule', () => {
  const rows: SoccerYouthRow[] = [
    young('1', 'Ethan Nwaneri', '2007-03-21', 'Arsenal', 'Midfielder', 900),
    young('2', 'Old Pro', '2003-12-31', 'Chelsea', 'Defender', 2000),
    young('3', 'No Birth', '', 'Chelsea', 'Defender', 2000),
    young('4', 'Kobbie Mainoo', '2005-04-19', 'Manchester United', 'Midfielder', 50),
    young('5', 'Twin Name', '2006-01-01', 'Fulham', 'Attacker', 10),
    young('6', 'Twin Name', '2006-02-01', 'Wolves', 'Attacker', 20),
    young('7', 'Keeper Kid', '2004-01-01', 'Everton', 'Goalkeeper', 300),
    young('8', 'Coach Row', '2006-01-01', 'Everton', 'Coach', 300),
    young('9', 'Forward Kid', '2005-06-01', 'Leeds United', 'Forward', 100),
  ]

  it('keeps only players born in or after (this year − 22), maps the position, orders by minutes', () => {
    const { prospects, counts } = selectSoccerYouthProspects(rows, { now: NOW, poolNames: new Set(['kobbie mainoo']) })
    expect(prospects.map((p) => [p.playerId, p.name, p.position, p.club])).toEqual([
      ['apifootball:1', 'Ethan Nwaneri', 'MID', 'Arsenal'],
      ['apifootball:7', 'Keeper Kid', 'GK', 'Everton'],
      ['apifootball:9', 'Forward Kid', 'FWD', 'Leeds United'],
    ])
    expect(counts).toMatchObject({ tooOld: 1, noBirthDate: 1, inPool: 1, sameName: 2, badRow: 1, prospects: 3 })
  })

  it('caps the list', () => {
    expect(selectSoccerYouthProspects(rows, { now: NOW, limit: 1 }).prospects.map((p) => p.name)).toEqual(['Ethan Nwaneri'])
  })

  it('reads the stored pool; an expired or missing row yields nothing', async () => {
    const db = (data: unknown, expiresAt: Date | null) => ({
      sportsDataCache: { findUnique: vi.fn(async (args: { where: { cacheKey: string } }) => (args.where.cacheKey === SOCCER_YOUTH_CACHE_KEY ? { data, expiresAt } : null)) },
    })
    const stored = { league: 702, season: 2024, at: 'x', pagesDone: 3, totalPages: 70, complete: false, rows }
    const ok = await loadSoccerYouthProspects(db(stored, new Date('2027-01-01')), { now: NOW })
    expect(ok.prospects).toHaveLength(4)
    expect(ok.complete).toBe(false)
    expect((await loadSoccerYouthProspects(db(stored, new Date('2026-01-01')), { now: NOW })).prospects).toEqual([])
    expect((await loadSoccerYouthProspects(db(null, null), { now: NOW })).prospects).toEqual([])
  })
})

describe('the scheduled writer', () => {
  const page = (n: number, total: number, remaining: number | null = 90, errorKeys: string[] = []): ApiFootballPlayersPage => ({
    status: 200,
    response: errorKeys.length ? [] : [{ player: { id: 1000 + n, firstname: 'Kid', lastname: `N${n}`, birth: { date: '2007-01-01' } }, statistics: [{ team: { name: 'Arsenal U21' }, league: { id: 702 }, games: { minutes: n, position: 'Defender' } }] }],
    paging: errorKeys.length ? null : { current: n, total },
    errorKeys,
    remainingToday: remaining,
  })

  function harness(stored: unknown, pages: (n: number) => ApiFootballPlayersPage) {
    let data = stored
    const fetchPage = vi.fn(async ({ page: n }: { page: number }) => pages(n))
    const write = vi.fn(async (s: unknown) => { data = s })
    return { fetchPage, write, deps: { read: async () => data, write, fetchPage, now: () => NOW }, get data() { return data as { pagesDone: number; complete: boolean; rows: unknown[]; lastError: string | null } } }
  }

  it('reads at most the page cap per tick and resumes from the next page', async () => {
    const h = harness(null, (n) => page(n, 10))
    expect(await ingestSoccerYouthProspects(h.deps, { maxPages: 3 })).toMatchObject({ pagesRead: 3, pagesDone: 3, stopped: 'page cap', complete: false })
    expect(await ingestSoccerYouthProspects(h.deps, { maxPages: 3 })).toMatchObject({ pagesRead: 3, pagesDone: 6, rows: 6 })
    expect(h.fetchPage.mock.calls.map((c) => c[0].page)).toEqual([1, 2, 3, 4, 5, 6])
  })

  it('finishes on the last page and then asks nothing again', async () => {
    const h = harness(null, (n) => page(n, 2))
    expect(await ingestSoccerYouthProspects(h.deps, { maxPages: 6 })).toMatchObject({ pagesRead: 2, stopped: 'complete', complete: true })
    expect(await ingestSoccerYouthProspects(h.deps)).toMatchObject({ skipped: 'complete', rows: 2 })
    expect(h.fetchPage).toHaveBeenCalledTimes(2)
  })

  it('stops when the shared key drops below the quota floor', async () => {
    const h = harness(null, (n) => page(n, 10, SOCCER_YOUTH_QUOTA_FLOOR - 1))
    expect(await ingestSoccerYouthProspects(h.deps, { maxPages: 6 })).toMatchObject({ pagesRead: 1, stopped: 'quota floor' })
  })

  it('a refusal keeps the stored rows, never completes, and backs off', async () => {
    const h = harness(null, (n) => (n === 3 ? page(n, 10, 90, ['plan']) : page(n, 10)))
    expect(await ingestSoccerYouthProspects(h.deps, { maxPages: 6 })).toMatchObject({ pagesRead: 3, pagesDone: 2, stopped: 'error', error: 'provider refused: plan', complete: false })
    expect(h.data.rows).toHaveLength(2)
    expect(await ingestSoccerYouthProspects(h.deps, { maxPages: 6 })).toMatchObject({ skipped: 'retry backoff' })
    expect(h.fetchPage).toHaveBeenCalledTimes(3)
  })
})

describe('where youth prospects reach a league', () => {
  it('only a SOCCER rookie draft offers them, badged like the MLB/NHL prospects', () => {
    expect(shouldOfferSoccerYouthProspects({ sport: 'SOCCER', playerPool: 'rookies_only', draftModeLabel: null })).toBe(true)
    expect(shouldOfferSoccerYouthProspects({ sport: 'soccer', playerPool: null, draftModeLabel: 'rookie' })).toBe(true)
    expect(shouldOfferSoccerYouthProspects({ sport: 'SOCCER', playerPool: 'veterans_only', draftModeLabel: 'rookie' })).toBe(false)
    expect(shouldOfferSoccerYouthProspects({ sport: 'SOCCER', playerPool: 'all', draftModeLabel: 'startup' })).toBe(false)
    expect(shouldOfferSoccerYouthProspects({ sport: 'MLB', playerPool: 'rookies_only', draftModeLabel: 'rookie' })).toBe(false)
    const [row] = soccerYouthRawRows([{ playerId: 'apifootball:1', apiFootballId: '1', name: 'Ethan Nwaneri', position: 'MID', club: 'Arsenal', birthDate: '2007-03-21', minutes: 900 }])
    expect(row).toMatchObject({ playerId: 'apifootball:1', team: 'Arsenal', position: 'MID', sport: 'SOCCER', prospectSource: 'fantrax', isRookie: true })
  })

  it('the draft pool loads them behind that gate', () => {
    const src = readFileSync('lib/draft-room/getResolvedDraftPoolForLeague.ts', 'utf8')
    expect(src).toMatch(/if \(shouldOfferSoccerYouthProspects\(\{[^}]*\}\)\) \{[\s\S]{0,700}loadSoccerYouthProspects\(prisma as never, \{ poolNames \}\)[\s\S]{0,300}soccerYouthRawRows\(loaded\.prospects/)
  })

  it('a drafted youth goes to taxi in any draft', () => {
    const drafted = [
      { rowId: 'r1', rosterId: 'A', playerId: '12345' },
      { rowId: 'r2', rosterId: 'A', playerId: 'apifootball:1001' },
    ]
    expect(rowsForTaxiPlacement('all', drafted).map((r) => r.rowId)).toEqual(['r2'])
  })

  it('a trade holding an unplaced youth is named and not graded; Spanish too', () => {
    const reason = soccerYouthUnpricedReason('Ethan Nwaneri')
    expect(reason).toBe('Ethan Nwaneri is an academy (U21) prospect with no rookie-draft evidence yet, so this deal isn’t graded — a prospect is never counted as worthless.')
    expect(tradeVisualCopy(reason, 'es')).toMatch(/^Ethan Nwaneri es un prospecto de cantera \(sub-21\)/)
    const src = readFileSync('lib/decision-os/trade/sportDynastyValue.ts', 'utf8')
    expect(src).toMatch(/if \(!found\.ok && assetId\?\.startsWith\('apifootball:'\)\) \{\s*return \{ withheld: soccerYouthUnpricedReason\(/)
    expect(src).toMatch(/assetId\?\.startsWith\('apifootball:'\) \? assetId : null\)/)
  })

  it('the intel cron tick runs the writer', () => {
    expect(readFileSync('app/api/cron/import-players/route.ts', 'utf8')).toMatch(/jobName: 'soccer-youth-prospects'[\s\S]{0,200}ingestSoccerYouthProspectsFromProvider\(/)
  })
})
