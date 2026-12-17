import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readScoringPreview } from '@/lib/core-app/commissioner/readScoringPreview'
import { keptScoring } from '@/lib/core-app/commissioner/scoringReviewVersion'
import { confirmScoringReview } from '@/lib/core-app/commissioner/confirmScoringReview'
import { ScoringPreview } from '@/components/core-app/screens/ScoringPreview'
import { ScoringDecision } from '@/components/core-app/screens/ScoringDecision'
import { POST } from '@/app/api/commissioner/leagues/[leagueId]/scoring-review/route'
import type { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  snapshot: vi.fn(), score: vi.fn(), result: vi.fn(),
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
    lineupLockSnapshot: { findFirst: mocks.snapshot }, leaguePlayerWeeklyScore: { findFirst: mocks.score },
    teamWeekResult: { findFirst: mocks.result },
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

async function pendingReview() {
  const form = proposal((await load()).version)
  expect((await submit(form)).status).toBe(200)
  const entry = { ...mocks.log.mock.calls[0][0].data, createdAt: new Date('2099-12-02T19:00:00Z'),
    user: { displayName: 'Alex', username: 'alex', email: 'private@example.org' } }
  mocks.league.mockResolvedValue({ ...row, auditLogs: [entry] })
  const view = await load()
  expect(view.cancelId).toBe(entry.id)
  const body = { choice: 'cancel', proposalId: entry.id, confirmed: true, version: view.version }
  return { entry, body, view }
}

describe('Scoring receipts and cancellation', () => {
  it('appends a linked cancellation receipt, rejects replays and reopens the decision', async () => {
    const { entry, body, view } = await pendingReview()
    expect(view.receipts[0]).toMatchObject({ actor: 'Alex', teamCount: 2, choice: 'propose', week: 15, through: 17 })
    expect(JSON.stringify(view.receipts)).not.toContain('private@example.org')
    expect((await route(body)).status).toBe(200)
    const cancellation = { ...mocks.log.mock.calls[1][0].data, createdAt: new Date('2099-12-03T10:00:00Z'), user: null }
    expect(cancellation).toMatchObject({ leagueId: 'A', userId: 'owner', metadata: {
      ...entry.metadata, choice: 'cancel', proposalId: entry.id,
    } })
    expect(entry.metadata.choice).toBe('propose')
    mocks.league.mockResolvedValue({ ...row, auditLogs: [cancellation, entry] })
    const after = await load()
    expect(after.receipts.map(r => r.choice)).toEqual(['cancel', 'propose'])
    expect(after.receipts[0].actor).toBeNull()
    expect(after.cancelId).toBeNull()
    expect(after.choice).toBeNull()
    expect((await submit(body)).status).toBe(409)
    expect((await submit({ ...body, version: after.version })).status).toBe(409)
    expect(mocks.log).toHaveBeenCalledTimes(2)
  })

  it('requires exact identity, explicit confirmation and current scoring permission', async () => {
    const { body, entry } = await pendingReview()
    for (const patch of [{ confirmed: false }, { proposalId: undefined }, { week: 15 }]) {
      expect((await submit({ ...body, ...patch })).status).toBe(400)
    }
    expect((await submit({ ...body, proposalId: 'score-review-' + '0'.repeat(64) })).status).toBe(409)
    mocks.check.mockResolvedValueOnce({ ok: false })
    expect((await submit(body)).status).toBe(403)
    const newer = { ...entry, id: 'score-review-' + '1'.repeat(64), metadata: { ...entry.metadata, choice: 'approve' } }
    mocks.league.mockResolvedValue({ ...row, auditLogs: [newer, entry] })
    expect((await submit(body)).status).toBe(409)
    expect((await submit({ ...body, version: (await load()).version })).status).toBe(409)
    expect(mocks.log).toHaveBeenCalledTimes(1)
  })

  it('refuses changed team scope, rule versions, locks, active games, missing dates and expired weeks', async () => {
    const { body, entry } = await pendingReview()
    mocks.season.mockResolvedValueOnce({ ...season, rosters: [{ id: 'other' }, season.rosters[1]] })
    expect((await submit(body)).status).toBe(409)
    mocks.league.mockResolvedValueOnce({ ...row, auditLogs: [entry],
      settings: { ...settings, scoringSettings: { rules: { ppr: 0.75 } } } })
    expect((await submit(body)).status).toBe(409)
    mocks.locked.mockReturnValueOnce(true)
    expect((await submit(body)).status).toBe(409)
    for (const patch of [{ schedule: [{ week: 16 }] }, { currentWeek: 15 }, { playoffMatchups: [{ id: 'used' }] }]) {
      mocks.season.mockResolvedValueOnce({ ...season, ...patch })
      expect((await submit(body)).status).toBe(409)
    }
    for (const patch of [{ status: 'live' }, { startTime: null }, { startTime: new Date(0) }]) {
      mocks.games.mockResolvedValueOnce([{ ...games[0], ...patch }])
      expect((await submit(body)).status).toBe(409)
    }
    expect(mocks.log).toHaveBeenCalledTimes(1)
  })

  it('allows an earlier playoff round but blocks any that overlap the proposed weeks', async () => {
    const { body } = await pendingReview()
    const round = (endsAt: Date) => ({ ...season, playoffMatchups: [{ round: { endsAt } }] })
    mocks.season.mockResolvedValueOnce(round(new Date('2099-12-16T18:30:00Z')))
    expect((await submit(body)).status).toBe(409)
    mocks.season.mockResolvedValueOnce(round(new Date('2099-12-14T10:00:00Z')))
    expect((await submit(body)).status).toBe(200)
  })

  it('refuses a new proposal if a zero-point result is already in use', async () => {
    mocks.score.mockResolvedValueOnce({ id: 'zero' })
    expect((await submit(proposal((await load()).version))).status).toBe(409)
    expect(mocks.log).not.toHaveBeenCalled()
  })

  it.each(['snapshot', 'score', 'result'] as const)('fails closed on a recorded %s even if the matchup still says scheduled', async dependency => {
    const { body } = await pendingReview()
    mocks[dependency].mockResolvedValue({ id: 'used' })
    expect((await load()).cancelId).toBeNull()
    expect((await submit(body)).status).toBe(409)
    expect(mocks[dependency]).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({ leagueId: 'A', week: { gte: 15, lte: 17 } }),
    }))
    expect(mocks.log).toHaveBeenCalledTimes(1)
  })

  it('keeps historical values readable once rules agree without allowing edits or exposing imported history', async () => {
    const { entry, body } = await pendingReview()
    const resolved = { ...row, auditLogs: [entry], settings: {} }
    mocks.league.mockResolvedValue(resolved)
    const history = (await readScoringPreview('A', 'owner', 'es'))!
    expect(history.rows).toHaveLength(0)
    render(<ScoringPreview preview={history} language="es" />)
    fireEvent.click(screen.getByText(/Comprobantes de puntuación/))
    expect(screen.getByText('recepción')).toBeTruthy()
    expect(screen.getByText('0,5')).toBeTruthy()
    expect(screen.getByText(/Alex/)).toBeTruthy()
    expect(screen.queryByRole('button')).toBeNull()
    expect((await submit({ ...body, version: history.version })).status).toBe(409)
    mocks.league.mockResolvedValue({ ...resolved, platform: 'sleeper' })
    expect(await load()).toBeNull()
  })

  it('allows backing out, then confirms the exact pending proposal without repeating the write', async () => {
    const { body, view } = await pendingReview()
    const request = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ code: 'recorded' }) })
    vi.stubGlobal('fetch', request)
    render(<ScoringDecision preview={view} />)
    fireEvent.click(screen.getByText('Cancel proposal'))
    expect(screen.queryByRole('combobox')).toBeNull()
    fireEvent.click(screen.getByText('Keep proposal'))
    expect(request).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Cancel proposal'))
    fireEvent.click(screen.getByText('Confirm cancellation'))
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled())
    expect(screen.getByText(/Proposal cancelled/)).toBeTruthy()
    expect(request).toHaveBeenCalledTimes(1)
    expect(JSON.parse(request.mock.calls[0][1].body)).toEqual(body)
  })
})
