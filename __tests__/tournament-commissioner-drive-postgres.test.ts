// @vitest-environment node
import { createHash, randomUUID } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { POST as connection } from '@/app/api/tournament-google-drive/route'
import { GET as callback } from '@/app/api/tournament-google-drive/callback/route'
import { POST as openSheet } from '@/app/api/tournament/[tournamentId]/season-reports/sheet/route'
import { prisma } from '@/lib/prisma'
import { loadCommissionerDriveConnection } from '@/lib/tournament/commissionerDriveConnection'
import { commissionerDriveCookie, commissionerDriveScope, readCommissionerDriveState } from '@/lib/tournament/commissionerDriveOAuth'
import { deliverManagedSeasonSheets } from '@/lib/tournament/seasonManagedSheets'
import { loadOfficialSeasonReport } from '@/lib/tournament/seasonReportAccess'
import { seasonWeeklyStandingsPath, type SeasonReportSnapshot } from '@/lib/tournament/seasonReportFormat'
import { SEASON_REPORT_PUBLISHED } from '@/lib/tournament/seasonReportPublication'

const auth = vi.hoisted(() => ({ session: vi.fn() }))
vi.mock('next-auth', () => ({ getServerSession: auth.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))

const local = 'postgresql://af_tournament_rehearsal@127.0.0.1:45437/tournament_sheets_rehearsal?schema=public'
const origin = 'https://www.allfantasy.ai'
const configRoute = origin + '/api/tournament-google-drive'
const week = { stage: 1, period: 2 }
const workbook = 'private-commissioner-workbook'
const googleUrl = 'https://docs.google.com/spreadsheets/d/' + workbook + '/edit#gid=1000002'
const rehearsal = process.env.TOURNAMENT_MANAGED_SHEETS_LOCAL_TEST === '1' ? describe : describe.skip

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

rehearsal('commissioner-owned Google Drive on disposable Postgres', () => {
  it('connects a verified owner session, rejects other roles, preserves a corrected tab, and disconnects cleanly', async () => {
    for (const key of ['DATABASE_URL', 'DIRECT_URL']) {
      const dsn = new URL(process.env[key] ?? 'postgresql://unconfigured')
      dsn.searchParams.delete('connection_limit')
      dsn.searchParams.delete('pool_timeout')
      expect(dsn.href === local).toBe(true)
    }
    const [identity] = await prisma.$queryRaw<{ database: string; host: string; port: number }[]>`
      SELECT current_database() AS database, host(inet_server_addr()) AS host, inet_server_port() AS port`
    expect(identity).toEqual({ database: 'tournament_sheets_rehearsal', host: '127.0.0.1', port: 45437 })
    vi.stubEnv('TOURNAMENT_SHEETS_OWNER_DRIVE_ENABLED', '1')
    vi.stubEnv('GOOGLE_CLIENT_ID', 'fixture-client')
    vi.stubEnv('GOOGLE_CLIENT_SECRET', 'fixture-secret')
    vi.stubEnv('LEAGUE_AUTH_ENCRYPTION_KEY', 'local-fixture-encryption-only')
    vi.stubEnv('NEXTAUTH_URL', origin)
    vi.stubEnv('TOURNAMENT_SHEETS_DRIVE_FOLDER_ID', undefined)
    vi.stubEnv('TOURNAMENT_SHEETS_TARGET', undefined)
    vi.stubEnv('TOURNAMENT_SHEETS_TARGETS', undefined)

    const suffix = randomUUID().slice(0, 8)
    const owner = 'owner-drive-' + suffix
    const manager = 'manager-drive-' + suffix
    const outsider = 'outside-drive-' + suffix
    const session = (id: string) => auth.session.mockResolvedValue({ user: { id } })
    const now = new Date()
    let challenge = ''
    let revoked = false
    let byOwner: Record<string, unknown> | null = null
    const sheets = new Map([[0, 'Sheet1']])
    const writes: { sheetId: number; standings: string }[] = []
    const google = vi.fn<typeof fetch>(async (input, options) => {
      const url = new URL(String(input))
      const method = options?.method ?? 'GET'
      if (url.hostname === 'oauth2.googleapis.com') {
        const form = new URLSearchParams(String(options?.body))
        if (form.get('grant_type') === 'authorization_code') {
          expect(form.get('redirect_uri')).toBe(configRoute + '/callback')
          expect(createHash('sha256').update(form.get('code_verifier')!).digest('base64url')).toBe(challenge)
          return Response.json({ access_token: 'fixture-access', refresh_token: 'fixture-commissioner-refresh', scope: commissionerDriveScope })
        }
        expect(form.get('refresh_token')).toBe('fixture-commissioner-refresh')
        return revoked ? Response.json({ error: 'invalid_grant' }, { status: 400 })
          : Response.json({ access_token: 'fixture-access', scope: commissionerDriveScope })
      }
      expect(options?.headers).toMatchObject({ Authorization: 'Bearer fixture-access' })
      if (url.pathname.endsWith('/about')) return Response.json({ user: { permissionId: 'owner-google-account' } })
      if (url.pathname.endsWith('/files') && method === 'GET') return Response.json({ files: byOwner ? [{ id: workbook }] : [] })
      if (url.pathname.endsWith('/files') && method === 'POST') {
        expect(byOwner).toBeNull()
        const payload = JSON.parse(String(options?.body))
        expect(payload.parents).toBeUndefined()
        byOwner = { id: workbook, ownedByMe: true, mimeType: payload.mimeType, appProperties: payload.appProperties }
        return Response.json({ id: workbook })
      }
      expect(url.pathname).toContain(workbook)
      if (url.pathname.endsWith('/permissions')) {
        expect(method).toBe('GET')
        return Response.json({ permissions: [{ id: 'owner-google-account', type: 'user', role: 'owner' }] })
      }
      if (url.hostname === 'www.googleapis.com') return Response.json(byOwner)
      if (method === 'GET') return Response.json({ sheets: [...sheets].map(([sheetId, title]) => ({ properties: { sheetId, title } })) })
      const payload = JSON.parse(String(options?.body))
      for (const request of payload.requests) {
        if (request.addSheet) {
          const { sheetId, title } = request.addSheet.properties
          expect(sheets.has(sheetId)).toBe(false)
          sheets.set(sheetId, title)
        }
        if (request.deleteSheet) sheets.delete(request.deleteSheet.sheetId)
        if (request.updateCells) writes.push({ sheetId: request.updateCells.range.sheetId,
          standings: request.updateCells.rows[3].values[5].userEnteredValue.stringValue })
      }
      return Response.json({ replies: [] })
    })
    vi.stubGlobal('fetch', google)
    await prisma.appUser.createMany({ data: [owner, manager, outsider].map(id => ({ id, username: id, email: id + '@example.invalid' })) })
    const shell = await prisma.tournamentShell.create({ data: { name: 'Commissioner Drive Pilot', sport: 'MLB', status: 'live',
      commissionerId: owner, createdBy: owner, openingWeekStart: 1 } })
    try {
      const tournamentId = shell.id
      const round = await prisma.tournamentRound.create({ data: { tournamentId, roundNumber: 1, roundType: 'opening', roundLabel: 'Opening', weekStart: 1, weekEnd: 2 } })
      const league = await prisma.tournamentLeague.create({ data: { tournamentId, roundId: round.id, name: 'Gold', slug: 'gold', leagueNumber: 1, teamSlots: 12 } })
      const entrant = await prisma.tournamentParticipant.create({ data: { tournamentId, userId: manager, displayName: 'Gold manager', status: 'registered',
        leagueParticipations: { create: { tournamentLeagueId: league.id, userId: manager } } } })
      await prisma.tournamentAuditLog.create({ data: { tournamentId, action: 'season_blueprint_created', actorType: 'system', targetType: 'tournament', targetId: tournamentId } })
      const request = (action: 'connect' | 'disconnect') => new NextRequest(configRoute, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ action, tournamentId }),
      })
      const ownSheet = () => openSheet(new NextRequest(origin + '/api/tournament/' + tournamentId + '/season-reports/sheet', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(week),
      }), { params: Promise.resolve({ tournamentId }) })
      const record = (revision: number) => {
        const data: SeasonReportSnapshot = {
          schemaVersion: 1, ...week, revision, official: true, status: revision === 1 ? 'final' : 'corrected', previousId: null, decisionId: null,
          tournamentName: shell.name, manifestHash: 'fixture', contentHash: 'report-' + revision,
          leagues: [{ id: league.id, key: league.slug, name: league.name, division: null }],
          rows: [{ entrantId: entrant.id, leagueId: league.id, manager: entrant.displayName, rank: 1, leagueRank: 1,
            divisionRank: null, seedMovement: null, weekPoints: 130 + revision, weekAgainst: null, pointsFor: 130 + revision,
            pointsAgainst: null, wins: 0, losses: 0, ties: 0, missing: 0, standing: revision === 1 ? 'Eliminated' : 'Advanced', reason: 'Fixture cut' }],
        }
        return prisma.tournamentAuditLog.create({ data: { tournamentId, roundNumber: 1, action: SEASON_REPORT_PUBLISHED,
          targetType: 'round', targetId: round.id, actorType: 'system', data } })
      }
      await record(1)
      expect((await deliverManagedSeasonSheets(now)).posted).toBe(0)
      session(manager)
      expect((await connection(request('connect'))).status).toBe(404)
      session(outsider)
      expect((await connection(request('disconnect'))).status).toBe(404)
      expect(google).not.toHaveBeenCalled()
      session(owner)
      const start = await connection(request('connect'))
      expect(start.status).toBe(200)
      const authorize = new URL((await start.json()).url)
      const state = authorize.searchParams.get('state')!
      challenge = authorize.searchParams.get('code_challenge')!
      expect(authorize.searchParams.get('scope')).toBe(commissionerDriveScope)
      expect(authorize.searchParams.get('code_challenge_method')).toBe('S256')
      expect(authorize.searchParams.get('access_type')).toBe('offline')
      const cookie = start.cookies.get(commissionerDriveCookie)!
      expect(cookie.httpOnly).toBe(true)
      expect(readCommissionerDriveState(cookie.value, state, manager)).toBeNull()
      expect(readCommissionerDriveState(cookie.value, state, owner, Date.now() + 610_000)).toBeNull()
      const consent = (oauthState: string) => new NextRequest(configRoute + '/callback?code=fixture-code&state=' + oauthState, {
        headers: { cookie: commissionerDriveCookie + '=' + encodeURIComponent(cookie.value) },
      })
      expect((await callback(consent('A'.repeat(43)))).status).toBe(400)
      expect((await callback(consent(state))).headers.get('location')).toContain('drive=connected')
      const saved = await loadCommissionerDriveConnection(tournamentId)
      expect(saved?.refreshTokenEncrypted).toBeTruthy()
      expect(saved?.refreshTokenEncrypted).not.toContain('fixture-commissioner-refresh')
      expect(await deliverManagedSeasonSheets(now)).toEqual({ posted: 1, errors: [] })
      expect(await (await ownSheet()).json()).toEqual({ url: googleUrl })
      const stableLink = seasonWeeklyStandingsPath(tournamentId, week.stage, week.period)
      session(manager)
      expect((await ownSheet()).status).toBe(404)
      expect((await loadOfficialSeasonReport(tournamentId, manager, week))?.rows[0]?.standing).toBe('Eliminated')
      session(outsider)
      expect(await loadOfficialSeasonReport(tournamentId, outsider, week)).toBeNull()
      expect((await ownSheet()).status).toBe(404)
      await record(2)
      expect(await deliverManagedSeasonSheets(now)).toEqual({ posted: 1, errors: [] })
      expect(writes.filter(write => write.sheetId === 1000002).map(write => write.standings)).toEqual(['Eliminated', 'Advanced'])
      expect(seasonWeeklyStandingsPath(tournamentId, week.stage, week.period)).toBe(stableLink)
      session(owner)
      expect(await (await ownSheet()).json()).toEqual({ url: googleUrl })
      expect(await deliverManagedSeasonSheets(now)).toEqual({ posted: 0, errors: [] })
      revoked = true
      await record(3)
      expect((await deliverManagedSeasonSheets(now)).errors).toHaveLength(1)
      expect((await loadCommissionerDriveConnection(tournamentId))?.refreshTokenEncrypted).toBeNull()
      expect((await ownSheet()).status).toBe(404)
      expect((await connection(request('disconnect'))).status).toBe(200)
      expect((await loadCommissionerDriveConnection(tournamentId))?.spreadsheetId).toBe(workbook)
      expect((await deliverManagedSeasonSheets(now)).posted).toBe(0)
    } finally {
      await prisma.tournamentShell.delete({ where: { id: shell.id } })
      await prisma.appUser.deleteMany({ where: { id: { in: [owner, manager, outsider] } } })
    }
  }, 90_000)
})
