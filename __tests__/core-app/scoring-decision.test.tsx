import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readScoringPreview } from '@/lib/core-app/commissioner/readScoringPreview'
import { keptScoring } from '@/lib/core-app/commissioner/scoringReviewVersion'
import { confirmScoringReview } from '@/lib/core-app/commissioner/confirmScoringReview'
import { ScoringDecision } from '@/components/core-app/screens/ScoringDecision'
import { POST } from '@/app/api/commissioner/leagues/[leagueId]/scoring-review/route'
import type { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  session: vi.fn(), access: vi.fn(), check: vi.fn(), gate: vi.fn(), premium: vi.fn(), refresh: vi.fn(),
  league: vi.fn(), season: vi.fn(), games: vi.fn(), log: vi.fn(), locked: vi.fn(),
}))
vi.mock('next-auth', () => ({ getServerSession: mocks.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }))
vi.mock('@/lib/league/commissionerAccess', () => ({ canCommissionerAct: mocks.access, commissionerAccess: mocks.check }))
vi.mock('@/lib/league/settingsLifecycleGate', () => ({ decideSettingsEdit: mocks.gate }))
vi.mock('@/lib/league/applySportScoring', () => ({ userHasAdvancedScoring: mocks.premium }))
vi.mock('@/lib/league/settingsLock', () => ({ isGroupLocked: mocks.locked, readSettingsLock: () => null }))
vi.mock('@/lib/prisma', () => {
  const tx = { league: { findUnique: mocks.league }, redraftSeason: { findUnique: mocks.season },
    sportsGame: { findMany: mocks.games }, leagueAuditLog: { create: mocks.log } }
  return { prisma: { ...tx, $transaction: (fn: (db: typeof tx) => unknown) => fn(tx) } }
})

const settings = { scoringSettings: { rules: { ppr: 1 } }, nfl_scoring_config: { rules: { reception: 0.5 } } }
const row = { id: 'A', sport: 'NFL', season: 2099, platform: 'manual', leagueType: 'redraft', leagueSize: 2, settings }
const season = { sport: 'NFL', status: 'active', currentWeek: 14, totalWeeks: 17, schedule: [],
  rosters: [{ id: 'a', teamName: 'Lions' }, { id: 'b', teamName: 'Bears' }] }
const games = [15, 16].map(week => ({ week, seasonType: 'regular', startTime: new Date(Date.UTC(2099, 11, week, 18)) }))
const load = async () => (await readScoringPreview('A', 'owner'))!
const submit = (input: unknown) => confirmScoringReview('A', 'owner', input)
const proposal = (version: string) => ({ version, confirmed: true, choice: 'propose', week: 15, confirmMidSeasonChange: true })
const route = (body: unknown, site = 'same-origin') => POST(new Request('https://example.org', {
  method: 'POST', headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': site },
  body: JSON.stringify(body),
}) as NextRequest, { params: Promise.resolve({ leagueId: 'A' }) })

beforeEach(() => {
  vi.resetAllMocks()
  mocks.session.mockResolvedValue({ user: { id: 'owner' } })
  mocks.access.mockResolvedValue(true)
  mocks.check.mockResolvedValue({ ok: true })
  mocks.gate.mockResolvedValue({ ok: true })
  mocks.premium.mockResolvedValue(true)
  mocks.league.mockResolvedValue(row)
  mocks.season.mockResolvedValue(season)
  mocks.games.mockResolvedValue(games)
  mocks.locked.mockReturnValue(false)
  mocks.log.mockResolvedValue({ id: 'receipt' })
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('Scoring review decisions', () => {
  it('requires a session, same-site JSON, confirmation and server-owned values', async () => {
    const body = proposal((await load()).version)
    mocks.session.mockResolvedValueOnce(null)
    expect((await route(body)).status).toBe(401)
    expect((await route(body, 'cross-site')).status).toBe(400)
    for (const patch of [{ confirmed: false }, { confirmMidSeasonChange: false }, { rules: {} }, { week: 15.5 }, { userId: 'other' }]) {
      expect((await route({ ...body, ...patch })).status).toBe(400)
    }
    expect(mocks.log).not.toHaveBeenCalled()
  })

  it('checks permission again inside the transaction and respects lifecycle, lock and premium gates', async () => {
    const body = proposal((await load()).version)
    mocks.access.mockResolvedValueOnce(false)
    expect((await submit(body)).status).toBe(403)
    mocks.check.mockResolvedValueOnce({ ok: false })
    expect((await submit(body)).status).toBe(403)
    mocks.gate.mockResolvedValueOnce({ ok: false, status: 409 })
    expect((await submit(body)).code).toBe('unavailable')
    mocks.premium.mockResolvedValueOnce(false)
    expect((await submit(body)).code).toBe('premium')
    mocks.locked.mockReturnValue(true)
    expect((await submit(body)).status).toBe(409)
    expect((await load()).dates).toEqual([])
    expect(mocks.log).not.toHaveBeenCalled()
  })

  it('uses the earliest relevant kickoff and never proposes an unverified slate', async () => {
    const earlier = new Date('2099-12-14T18:00:00Z')
    mocks.games.mockResolvedValueOnce([...games, { week: 15, seasonType: null, startTime: earlier },
      { week: 15, seasonType: 'pre', startTime: new Date(0) }, { week: 17, seasonType: null, startTime: earlier }])
    expect((await load()).dates).toEqual([{ week: 15, kickoff: earlier.toISOString() },
      { week: 16, kickoff: games[1].startTime.toISOString() }])
  })

  it('records a proposed start and all teams without writing any rules', async () => {
    const body = proposal((await load()).version)
    expect((await route(body)).status).toBe(200)
    expect(mocks.log).toHaveBeenCalledTimes(1)
    const data = mocks.log.mock.calls[0][0].data
    expect(data).toMatchObject({ userId: 'owner', leagueId: 'A', metadata: { choice: 'propose', week: 15, through: 17,
      teams: ['a', 'b'], kickoff: games[0].startTime.toISOString(), differences: [{ field: 'ppr', effective: 0.5, stored: 1 }] } })
    mocks.league.mockResolvedValue({ ...row, auditLogs: [data] })
    const next = await load()
    expect(next.proposedWeek).toBe(15)
    expect((await submit(body)).status).toBe(409)
    expect((await submit({ choice: 'keep', version: next.version, confirmed: true })).status).toBe(409)
    expect(mocks.log).toHaveBeenCalledTimes(1)
  })

  it('retains a later proposal as the season advances but reopens if the proposed kickoff moves', async () => {
    const body = { ...proposal((await load()).version), week: 16 }
    expect((await submit(body)).status).toBe(200)
    mocks.league.mockResolvedValue({ ...row, auditLogs: [mocks.log.mock.calls[0][0].data] })
    mocks.season.mockResolvedValue({ ...season, currentWeek: 15 })
    expect((await load()).proposedWeek).toBe(16)
    mocks.games.mockResolvedValue([{ week: 16, seasonType: 'regular', startTime: new Date('2099-12-16T19:00:00Z') }])
    expect((await load()).choice).toBeNull()
  })

  it('refuses old weeks, altered rules or teams, started matchups and missing or changed kickoffs', async () => {
    const body = proposal((await load()).version)
    for (const week of [14, 17, 18]) expect((await submit({ ...body, week })).status).toBe(409)
    mocks.league.mockResolvedValueOnce({ ...row, settings: { ...settings, scoringSettings: { rules: { ppr: 2 } } } })
    expect((await submit(body)).status).toBe(409)
    for (const patch of [{ currentWeek: 15 }, { rosters: [season.rosters[1]] }, { schedule: [{ week: 15 }] }]) {
      mocks.season.mockResolvedValueOnce({ ...season, ...patch })
      expect((await submit(body)).status).toBe(409)
    }
    for (const startTime of [null, new Date(0), new Date('2099-12-15T19:00:00Z')]) {
      mocks.games.mockResolvedValueOnce([{ week: 15, seasonType: 'regular', startTime }, games[1]])
      expect((await submit(body)).status).toBe(409)
    }
    expect(mocks.log).not.toHaveBeenCalled()
  })

  it('acknowledges only the matching league, season and both rule versions, while defer leaves the queue open', async () => {
    for (const choice of ['keep', 'defer']) {
      const body = { choice, version: (await load()).version, confirmed: true }
      expect((await submit(body)).status).toBe(200)
      const updated = { ...row, auditLogs: [mocks.log.mock.calls.at(-1)![0].data] }
      expect(keptScoring(updated)).toBe(choice === 'keep')
      expect(keptScoring({ ...updated, id: 'B' })).toBe(false)
      expect(keptScoring({ ...updated, season: 2100 })).toBe(false)
      for (const key of ['scoringSettings', 'nfl_scoring_config']) {
        expect(keptScoring({ ...updated, settings: { ...settings, [key]: {} } })).toBe(false)
      }
      mocks.league.mockResolvedValue(updated)
      expect((await submit(body)).status).toBe(409)
    }
    expect(mocks.premium).not.toHaveBeenCalled()
  })

  it.each(['P2002', 'P2034'])('rejects duplicate writes and concurrent conflicts (%s)', async code => {
    mocks.log.mockRejectedValueOnce({ code })
    expect((await submit(proposal((await load()).version))).status).toBe(409)
  })

  it('shows scope before confirmation and submits just the chosen week once', async () => {
    const request = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ code: 'recorded' }) })
    vi.stubGlobal('fetch', request)
    const preview = await load()
    render(<ScoringDecision preview={preview} />)
    fireEvent.click(screen.getByText('Propose setup rules'))
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '16' } })
    expect(screen.getByText('Bears')).toBeTruthy()
    expect(screen.getByText(/All 2 teams/)).toBeTruthy()
    fireEvent.click(screen.getByText('Back'))
    expect(request).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Propose setup rules'))
    fireEvent.click(screen.getByText('Confirm decision'))
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled())
    expect(request).toHaveBeenCalledTimes(1)
    expect(JSON.parse(request.mock.calls[0][1].body)).toEqual({ ...proposal(preview.version), week: 16 })
    expect(screen.getByText(/Proposal recorded for Week 16/)).toBeTruthy()
  })

  it('reports a stale preview in Spanish without claiming success', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, json: async () => ({ code: 'stale' }) }))
    render(<ScoringDecision language="es" preview={await load()} />)
    fireEvent.click(screen.getByText('Decidir después'))
    fireEvent.click(screen.getByText('Confirmar decisión'))
    expect((await screen.findByRole('alert')).textContent).toContain('desactualizada')
    expect(mocks.refresh).not.toHaveBeenCalled()
  })
})
