/**
 * "Mark as chopped?" for imported Guilly leagues whose provider never reports a chop:
 * the inference (lib/guillotine/importedLikelyChops.ts), the commissioner route
 * (app/api/leagues/[leagueId]/guillotine/imported POST + GET's likelyChops), and the card
 * (components/guillotine/ImportedChopConfirmCard.tsx).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'

const h = vi.hoisted(() => ({
  session: { user: { id: 'comm' } } as { user: { id: string } } | null,
  commissioners: new Set(['comm']),
  league: {} as Record<string, unknown>,
  eliminated: new Set<string>(),
  executeRaw: [] as unknown[][],
  audit: [] as Array<{ data: Record<string, unknown> }>,
  scores: null as null | Array<{ week: number; rosterId: number; pointsFor: number; matchupId: null }>,
  rosters: [] as Array<{ platformUserId: string; playerData: unknown; redraftRosterId: string | null }>,
}))

vi.mock('next-auth', () => ({ getServerSession: vi.fn(async () => h.session) }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('@/lib/live-draft-engine/auth', () => ({ canAccessLeagueDraft: vi.fn(async () => true) }))
vi.mock('@/lib/league/commissionerAccess', () => ({
  canCommissionerAct: vi.fn(async (_l: string, userId: string) => h.commissioners.has(userId)),
}))
vi.mock('@/lib/league/switching/switchedTeamsServer', () => ({
  loadTeamsRunOnAllFantasy: vi.fn(async () => ({ externalIds: new Set(), teamIds: new Set() })),
}))
vi.mock('@/lib/guillotine/survivalOutlookLoad', () => ({ loadImportedSurvivalOutlook: vi.fn(async () => null) }))
vi.mock('@/lib/prisma', () => ({
  prisma: {
    league: {
      findUnique: vi.fn(async () => h.league),
      findFirst: vi.fn(async () => h.league),
    },
    weeklyMatchup: {
      findMany: vi.fn(async () => h.scores ?? [
        { week: 1, rosterId: 1, pointsFor: 110, matchupId: null },
        { week: 1, rosterId: 2, pointsFor: 100, matchupId: null },
        { week: 1, rosterId: 3, pointsFor: 80, matchupId: null },
        { week: 2, rosterId: 1, pointsFor: 90, matchupId: null },
        { week: 2, rosterId: 2, pointsFor: 95, matchupId: null },
      ]),
    },
    leagueTeam: {
      findFirst: vi.fn(async () => null),
      findMany: vi.fn(async () => [
        { externalId: '1', teamName: 'Axes', platformUserId: 'u1' },
        { externalId: '2', teamName: 'Blades', platformUserId: 'u2' },
        { externalId: '3', teamName: 'Cleavers', platformUserId: 'u3' },
      ]),
    },
    roster: {
      findMany: vi.fn(async (q: { where: { redraftRosterId?: { in?: string[] } } }) => {
        const ids = q.where.redraftRosterId?.in
        return q.where.redraftRosterId ? h.rosters.filter((r) => r.redraftRosterId && (!ids || ids.includes(r.redraftRosterId))) : h.rosters
      }),
    },
    redraftRoster: {
      findMany: vi.fn(async (q: { where: { id: { in: string[] } } }) => q.where.id.in.filter((id) => h.eliminated.has(id)).map((id) => ({ id }))),
      count: vi.fn(async (q: { where: { id: { in: string[] } } }) => q.where.id.in.filter((id) => h.eliminated.has(id)).length),
      updateMany: vi.fn(async (q: { where: { id: string }; data: { isEliminated?: boolean } }) => {
        if (q.data.isEliminated === h.eliminated.has(q.where.id)) return { count: 0 }
        if (q.data.isEliminated) h.eliminated.add(q.where.id)
        else h.eliminated.delete(q.where.id)
        return { count: 1 }
      }),
    },
    leagueAuditLog: {
      create: vi.fn(async (q: { data: Record<string, unknown> }) => { h.audit.push(q); return {} }),
      findMany: vi.fn(async (q: { where: { actionType: { in: string[] } } }) =>
        [...h.audit].reverse().map((a) => a.data).filter((a) => q.where.actionType.in.includes(String(a.actionType)))),
    },
    $executeRaw: vi.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
      h.executeRaw.push(values)
      // Mirror the jsonb_set write so a reload sees the dismissal.
      const key = values[4] as string; const entry = values[5] as string
      const s = (h.league.settings ?? {}) as Record<string, Record<string, unknown>>
      h.league.settings = { ...s, importedChopDismissals: { ...(s.importedChopDismissals ?? {}), [key]: JSON.parse(entry) } }
      return 1
    }),
  },
}))

import { inferLikelyImportedChops, provenChops, type LikelyChopRoster } from '@/lib/guillotine/importedLikelyChops'
import { markProvenImportedChops } from '@/lib/guillotine/importedLikelyChopsLoad'
import { GET, POST } from '@/app/api/leagues/[leagueId]/guillotine/imported/route'
import { ImportedChopConfirmCard } from '@/components/guillotine/ImportedChopConfirmCard'
import { NextRequest } from 'next/server'

const ROWS = [
  { week: 1, rosterId: '1', pointsFor: 110 },
  { week: 1, rosterId: '2', pointsFor: 100 },
  { week: 1, rosterId: '3', pointsFor: 80 },
  { week: 2, rosterId: '1', pointsFor: 90 },
  { week: 2, rosterId: '2', pointsFor: 95 },
]
const NAMES = new Map([['1', 'Axes'], ['2', 'Blades'], ['3', 'Cleavers']])
const roster = (id: string, players: string[], extra: Partial<LikelyChopRoster> = {}): LikelyChopRoster => ({
  sourceTeamId: id, redraftRosterId: `rr${id}`, playerData: { players, starters: players.length ? players : ['0', '0'] }, isEliminated: false, ...extra,
})
const ROSTERS = [roster('1', ['a', 'b']), roster('2', ['c']), roster('3', [])]

describe('inferLikelyImportedChops', () => {
  it('names a team that scored, now holds nobody while the league has players, with the last week it scored', () => {
    expect(inferLikelyImportedChops({ inSeason: true, rows: ROWS, rosters: ROSTERS, teamNames: NAMES })).toEqual([
      { sourceTeamId: '3', redraftRosterId: 'rr3', name: 'Cleavers', week: 1 },
    ])
  })

  it('never during or just after the draft: an empty roster with no scored week, or before the season, is not a chop', () => {
    expect(inferLikelyImportedChops({ inSeason: true, rows: [], rosters: ROSTERS, teamNames: NAMES })).toEqual([])
    expect(inferLikelyImportedChops({ inSeason: true, rows: ROWS.map((r) => ({ ...r, pointsFor: 0 })), rosters: ROSTERS, teamNames: NAMES })).toEqual([])
    expect(inferLikelyImportedChops({ inSeason: false, rows: ROWS, rosters: ROSTERS, teamNames: NAMES })).toEqual([])
  })

  it('a team already eliminated is not asked about again', () => {
    const rosters = [ROSTERS[0], ROSTERS[1], roster('3', [], { isEliminated: true })]
    expect(inferLikelyImportedChops({ inSeason: true, rows: ROWS, rosters, teamNames: NAMES })).toEqual([])
  })

  it('a league where every roster is empty is a hiccup, not a wave of chops', () => {
    const rosters = [roster('1', []), roster('2', []), roster('3', [])]
    expect(inferLikelyImportedChops({ inSeason: true, rows: ROWS, rosters, teamNames: NAMES })).toEqual([])
  })

  it('a team that never scored, has no redraft roster, is switched, or was dismissed for that week is skipped', () => {
    const base = { inSeason: true, rows: ROWS, teamNames: NAMES }
    expect(inferLikelyImportedChops({ ...base, rows: ROWS.filter((r) => r.rosterId !== '3'), rosters: ROSTERS })).toEqual([])
    expect(inferLikelyImportedChops({ ...base, rosters: [ROSTERS[0], ROSTERS[1], roster('3', [], { redraftRosterId: null })] })).toEqual([])
    expect(inferLikelyImportedChops({ ...base, rosters: ROSTERS, skipSourceTeamIds: new Set(['3']) })).toEqual([])
    expect(inferLikelyImportedChops({ ...base, rosters: ROSTERS, dismissed: new Set(['3:1']) })).toEqual([])
    // A dismissal is for that week only.
    expect(inferLikelyImportedChops({ ...base, rosters: ROSTERS, dismissed: new Set(['3:2']) })).toHaveLength(1)
  })

  it('a missing players list is "we never learned", not "nobody"', () => {
    const rosters = [ROSTERS[0], ROSTERS[1], { ...roster('3', []), playerData: {} }]
    expect(inferLikelyImportedChops({ inSeason: true, rows: ROWS, rosters, teamNames: NAMES })).toEqual([])
  })
})

const score = (week: number, scores: Record<string, number>) => Object.entries(scores).map(([rosterId, pointsFor]) => ({ week, rosterId, pointsFor }))
const chop = (sourceTeamId: string, week: number) => ({ sourceTeamId, redraftRosterId: `rr${sourceTeamId}`, name: `Team ${sourceTeamId}`, week })

describe('provenChops: a hand-run chop the week’s own scores settle', () => {
  it('the emptied team had the week’s lowest score', () => {
    expect(provenChops({ likely: [chop('3', 1)], rows: ROWS, currentWeek: 2 })).toEqual([chop('3', 1)])
  })

  it('the latest week counts once the host has moved past it, and not while it is being played', () => {
    const rows = [...ROWS, ...score(3, { 1: 70, 2: 60 })]
    expect(provenChops({ likely: [chop('2', 3)], rows, currentWeek: 4 })).toEqual([chop('2', 3)])
    expect(provenChops({ likely: [chop('2', 3)], rows, currentWeek: 3 })).toEqual([])
    expect(provenChops({ likely: [chop('2', 3)], rows, currentWeek: null })).toEqual([])
  })

  it('two chops in one week are the two lowest, and one already marked does not hide the other', () => {
    const rows = [...score(1, { 1: 110, 2: 100, 3: 80, 4: 70 }), ...score(2, { 1: 90, 2: 95 })]
    expect(provenChops({ likely: [chop('3', 1), chop('4', 1)], rows, currentWeek: 2 })).toHaveLength(2)
    expect(provenChops({ likely: [chop('3', 1)], rows, currentWeek: 2 })).toEqual([chop('3', 1)])
  })

  it('still asks when the emptied team was not the lowest, or was level with a team that stayed', () => {
    const rows = (three: number) => [...score(1, { 1: 110, 2: 80, 3: three }), ...score(2, { 1: 90, 2: 95 })]
    expect(provenChops({ likely: [chop('3', 1)], rows: rows(100), currentWeek: 2 })).toEqual([])
    expect(provenChops({ likely: [chop('3', 1)], rows: rows(80), currentWeek: 2 })).toEqual([])
    expect(provenChops({ likely: [chop('3', 1)], rows: rows(79.9), currentWeek: 2 })).toHaveLength(1)
  })
})

describe('markProvenImportedChops: the sync answers for the commissioner', () => {
  beforeEach(() => {
    h.eliminated = new Set()
    h.audit = []
    h.scores = null
    h.league = { id: 'L1', platform: 'sleeper', platformLeagueId: 'P1', season: 2026, leagueType: 'guillotine', guillotineMode: false, settings: { current_week: 2 }, status: 'in_season', lifecycleState: null }
    h.rosters = [
      { platformUserId: 'u1', playerData: { source_team_id: '1', players: ['a'] }, redraftRosterId: 'rr1' },
      { platformUserId: 'u2', playerData: { source_team_id: '2', players: ['b'] }, redraftRosterId: 'rr2' },
      { platformUserId: 'orphan-sleeper-3', playerData: { source_team_id: '3', players: [] }, redraftRosterId: 'rr3' },
    ]
  })
  afterEach(() => { h.scores = null })

  it('marks it once, with nobody’s name on it, and the card has nothing left to ask', async () => {
    expect(await markProvenImportedChops('L1')).toEqual({ marked: 1, returned: 0 })
    expect([...h.eliminated]).toEqual(['rr3'])
    expect(h.audit).toHaveLength(1)
    expect(h.audit[0]!.data).toMatchObject({ actionType: 'imported_chop_proven', entityId: 'rr3', metadata: { sourceTeamId: '3', week: 1, inferredFrom: 'empty_roster_and_lowest_score' } })
    expect(h.audit[0]!.data).not.toHaveProperty('userId')
    expect(await markProvenImportedChops('L1')).toEqual({ marked: 0, returned: 0 })
    expect(h.audit).toHaveLength(1)
  })

  it('leaves an unclear one, a dismissed one and another league type alone', async () => {
    h.scores = [...score(1, { 1: 110, 2: 80, 3: 100 }), ...score(2, { 1: 90, 2: 95 })].map((r) => ({ ...r, rosterId: Number(r.rosterId), matchupId: null }))
    expect(await markProvenImportedChops('L1')).toEqual({ marked: 0, returned: 0 })
    h.scores = null
    h.league.settings = { current_week: 2, importedChopDismissals: { '3:1': { by: 'comm' } } }
    expect(await markProvenImportedChops('L1')).toEqual({ marked: 0, returned: 0 })
    h.league.settings = { current_week: 2 }
    h.league.leagueType = 'redraft'
    expect(await markProvenImportedChops('L1')).toEqual({ marked: 0, returned: 0 })
    expect(h.eliminated.size).toBe(0)
  })

  it('goes on in the weeks Sleeper calls post_season, and stops when the season is complete', async () => {
    h.league.status = 'complete'
    expect(await markProvenImportedChops('L1')).toEqual({ marked: 0, returned: 0 })
    h.league.status = 'post_season'
    expect(await markProvenImportedChops('L1')).toEqual({ marked: 1, returned: 0 })
  })

  it('takes back its own mark when the team has players again, never one the commissioner confirmed', async () => {
    await markProvenImportedChops('L1')
    h.rosters[2]!.playerData = { source_team_id: '3', players: ['c'] }
    expect(await markProvenImportedChops('L1')).toEqual({ marked: 0, returned: 1 })
    expect(h.eliminated.size).toBe(0)
    expect(h.audit.at(-1)!.data).toMatchObject({ actionType: 'imported_chop_returned', entityId: 'rr3' })

    h.eliminated.add('rr3')
    h.audit = [{ data: { actionType: 'imported_chop_confirmed', entityId: 'rr3' } }]
    expect(await markProvenImportedChops('L1')).toEqual({ marked: 0, returned: 0 })
    expect([...h.eliminated]).toEqual(['rr3'])
  })
})

const ctx = { params: Promise.resolve({ leagueId: 'L1' }) }
const post = (body: unknown) =>
  POST(new NextRequest('http://x/api/leagues/L1/guillotine/imported', { method: 'POST', body: JSON.stringify(body) }), ctx)

describe('the route', () => {
  beforeEach(() => {
    h.session = { user: { id: 'comm' } }
    h.eliminated = new Set()
    h.executeRaw = []
    h.audit = []
    h.league = {
      id: 'L1', platform: 'sleeper', platformLeagueId: 'P1', season: 2026, leagueType: 'guillotine', guillotineMode: false,
      settings: {}, status: 'in_season', lifecycleState: null, lastSyncedAt: null, userId: 'comm',
    }
    h.rosters = [
      { platformUserId: 'u1', playerData: { source_team_id: '1', players: ['a'] }, redraftRosterId: 'rr1' },
      { platformUserId: 'u2', playerData: { source_team_id: '2', players: ['b'] }, redraftRosterId: 'rr2' },
      { platformUserId: 'u3', playerData: { source_team_id: '3', players: [] }, redraftRosterId: 'rr3' },
    ]
  })

  it('403 for a member who is not the commissioner, and nothing is written', async () => {
    h.session = { user: { id: 'member' } }
    const res = await post({ action: 'confirm_chop', sourceTeamId: '3', week: 1 })
    expect(res.status).toBe(403)
    expect(h.eliminated.size).toBe(0)
  })

  it('400 for a malformed body', async () => {
    expect((await post({ action: 'chop_everyone', sourceTeamId: '3', week: 1 })).status).toBe(400)
    expect((await post({ action: 'confirm_chop', sourceTeamId: '3', week: '1' })).status).toBe(400)
  })

  it('confirm marks the team eliminated, records who did it, and is idempotent', async () => {
    const res = await post({ action: 'confirm_chop', sourceTeamId: '3', week: 1 })
    expect(res.status).toBe(200)
    expect((await res.json()).likelyChops).toEqual([])
    expect([...h.eliminated]).toEqual(['rr3'])
    expect(h.audit).toHaveLength(1)
    expect(h.audit[0]).toMatchObject({ data: { userId: 'comm', actionType: 'imported_chop_confirmed', entityId: 'rr3' } })
    const again = await post({ action: 'confirm_chop', sourceTeamId: '3', week: 1 })
    expect(again.status).toBe(200)
    expect(h.audit).toHaveLength(1)
  })

  it('confirm refuses a team that does not look chopped (it still has players)', async () => {
    const res = await post({ action: 'confirm_chop', sourceTeamId: '1', week: 2 })
    expect(res.status).toBe(409)
    expect(h.eliminated.size).toBe(0)
  })

  it('dismiss hides the team without marking it, under importedChopDismissals keyed by team and week', async () => {
    const res = await post({ action: 'dismiss_chop', sourceTeamId: '3', week: 1 })
    expect(res.status).toBe(200)
    expect((await res.json()).likelyChops).toEqual([])
    expect(h.eliminated.size).toBe(0)
    expect(h.executeRaw[0]).toContain('importedChopDismissals')
    expect(h.executeRaw[0]).toContain('3:1')
    // And the GET no longer lists it.
    const get = await GET(new NextRequest('http://x/api/leagues/L1/guillotine/imported'), ctx)
    expect((await get.json()).likelyChops).toEqual([])
  })

  it('GET lists likely chops for the commissioner only', async () => {
    const asComm = await (await GET(new NextRequest('http://x/api/leagues/L1/guillotine/imported'), ctx)).json()
    expect(asComm.canConfirmChops).toBe(true)
    expect(asComm.likelyChops).toEqual([{ sourceTeamId: '3', redraftRosterId: 'rr3', name: 'Cleavers', week: 1 }])
    h.session = { user: { id: 'member' } }
    const asMember = await (await GET(new NextRequest('http://x/api/leagues/L1/guillotine/imported'), ctx)).json()
    expect(asMember.likelyChops).toBeUndefined()
    expect(asMember.canConfirmChops).toBeUndefined()
  })
})

describe('the card', () => {
  const chops = [{ sourceTeamId: '3', redraftRosterId: 'rr3', name: 'Cleavers', week: 1 }]

  it('renders for the commissioner, with Confirm and Not chopped', () => {
    render(<ImportedChopConfirmCard leagueId="L1" canConfirm likelyChops={chops} platform="Sleeper" />)
    expect(screen.getByTestId('imported-chop-confirm').textContent).toContain('Mark as chopped?')
    expect(screen.getByText('Cleavers')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Confirm' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Not chopped' })).toBeTruthy()
  })

  it('renders nothing for a member, even with a payload', () => {
    const { container } = render(<ImportedChopConfirmCard leagueId="L1" canConfirm={false} likelyChops={chops} platform="Sleeper" />)
    expect(container.innerHTML).toBe('')
  })

  it('Confirm posts the answer and drops the row', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true, likelyChops: [] }), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    render(<ImportedChopConfirmCard leagueId="L1" canConfirm likelyChops={chops} platform="Sleeper" />)
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(screen.queryByTestId('imported-chop-confirm')).toBeNull())
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string)).toEqual({ action: 'confirm_chop', sourceTeamId: '3', week: 1 })
    vi.unstubAllGlobals()
  })
})
