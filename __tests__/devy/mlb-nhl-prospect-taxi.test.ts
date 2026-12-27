/**
 * MLB/NHL devy phase 1, owner's decisions 2026-11-30: taxi is the prospect stash (the Oct-20 decision to keep
 * PROSPECT/MINORS slots closed stands), plus three things that were missing:
 *  1. a drafted Fantrax prospect goes to taxi in ANY draft (before: only a rookies-only draft moved picks there,
 *     so a prospect from a rookie-labelled draft sat on the bench, counted against the active roster);
 *  2. a "Called up!" flag, read through the same bridge that starts scoring him, with a one-tap promote;
 *  3. a trade holding an unpriceable prospect is still not graded (a prospect is never counted as worthless), but
 *     the reason names him as a prospect instead of "has no projection on file".
 */
import { describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ bridge: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/prisma', () => ({ prisma: {} }))
vi.mock('@/lib/redraft/rosterGameLogIdBridge', () => ({ bridgeRosterIdsToGameLogIds: m.bridge }))

import { isFantraxProspectId, rowsForTaxiPlacement } from '@/lib/redraft/offseason/placeDraftedRookiesOnTaxi'
import { loadCalledUpProspectIds } from '@/lib/devy/prospectCallUps'
import { fantraxProspectUnpricedReason } from '@/lib/decision-os/trade/sportDynastyValue'
import { tradeVisualCopy } from '@/lib/core-app/tradeVisualCopy'

const rows = [
  { rowId: 'r1', rosterId: 'A', playerId: '660271' },
  { rowId: 'r2', rosterId: 'A', playerId: 'fantrax:04xyz' },
  { rowId: 'r3', rosterId: 'B', playerId: 'fantrax:05abc' },
]

describe('drafted prospects go to taxi', () => {
  it('in any draft, the Fantrax prospects; in a rookies-only draft, every pick as before', () => {
    expect(rowsForTaxiPlacement('all', rows).map((r) => r.rowId)).toEqual(['r2', 'r3'])
    expect(rowsForTaxiPlacement(null, rows).map((r) => r.rowId)).toEqual(['r2', 'r3'])
    expect(rowsForTaxiPlacement('rookies_only', rows).map((r) => r.rowId)).toEqual(['r1', 'r2', 'r3'])
  })
  it('CONTROL: a draft with no prospects moves nobody', () => {
    expect(rowsForTaxiPlacement('all', [rows[0]!])).toEqual([])
    expect(isFantraxProspectId('fantrax:1')).toBe(true)
    expect(isFantraxProspectId('fantraxish')).toBe(false)
  })
  it('finalization uses it', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync('lib/redraft/finalizeDraftToRedraftSeason.ts', 'utf8')
    // A yearly devy or college draft finishes the season after the rookie draft: the rookie draft's own pool decides then.
    expect(src).toMatch(/const toTaxi = rowsForTaxiPlacement\(afterRookies \? veteranDraft\?\.playerPool : session\.playerPool, draftedBenchRows\)/)
    expect(src).toMatch(/draftedBenchRows\.push\(\{ rowId: createdRow\.id, rosterId, playerId \}\)/)
  })
})

describe('called up', () => {
  it('a rostered prospect the scoring bridge now links is called up; one it does not is not', async () => {
    m.bridge.mockResolvedValue({ gameLogIds: ['ident-1'], rosterIdFor: (g: string) => (g === 'ident-1' ? 'fantrax:04xyz' : undefined) })
    expect(await loadCalledUpProspectIds({} as never, 'MLB', ['660271', 'fantrax:04xyz', 'fantrax:05abc'])).toEqual(['fantrax:04xyz'])
    expect(m.bridge).toHaveBeenCalledWith({}, ['MLB'], ['fantrax:04xyz', 'fantrax:05abc'])
  })
  it('only MLB and NHL; no prospects, no lookup', async () => {
    m.bridge.mockClear()
    expect(await loadCalledUpProspectIds({} as never, 'NBA', ['fantrax:1'])).toEqual([])
    expect(await loadCalledUpProspectIds({} as never, 'NHL', ['8478402'])).toEqual([])
    expect(m.bridge).not.toHaveBeenCalled()
  })
  it('the roster route sends it and the lineup screen badges it, with the promote outside the row button', async () => {
    const { readFileSync } = await import('node:fs')
    expect(readFileSync('app/api/league/roster/route.ts', 'utf8')).toMatch(/loadCalledUpProspectIds\(prisma, String\(league\.sport \?\? ''\)/)
    const screen = readFileSync('components/league/native/screens/NativeLineupScreen.tsx', 'utf8')
    expect(screen).toMatch(/data-testid="taxi-called-up-badge"/)
    expect(screen.indexOf('data-testid="taxi-promote"')).toBeGreaterThan(screen.indexOf('</PlayerCell>'))
  })
})

describe('an unpriceable prospect in a trade', () => {
  it('names him as a prospect and keeps the deal ungraded; Spanish too', () => {
    const mlb = fantraxProspectUnpricedReason('MLB', 'Jackson Holliday')
    expect(mlb).toBe('Jackson Holliday is a minor-league prospect with no rookie-draft or ADP evidence yet, so this deal isn’t graded — a prospect is never counted as worthless.')
    expect(fantraxProspectUnpricedReason('NHL', null)).toMatch(/^This prospect is a junior or minor-league prospect/)
    expect(tradeVisualCopy(mlb, 'es')).toMatch(/^Jackson Holliday es un prospecto de ligas menores/)
  })
  it('the pricer uses it for a fantrax: asset it cannot place', async () => {
    const { readFileSync } = await import('node:fs')
    expect(readFileSync('lib/decision-os/trade/sportDynastyValue.ts', 'utf8')).toMatch(/if \(!found\.ok && assetId\?\.startsWith\('fantrax:'\)\) \{\s*return \{ withheld: fantraxProspectUnpricedReason\(/)
  })
})
