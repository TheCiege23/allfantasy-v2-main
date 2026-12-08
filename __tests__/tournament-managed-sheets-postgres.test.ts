// @vitest-environment node
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { decodeJwt } from 'jose'
import { NextRequest } from 'next/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { prisma } from '@/lib/prisma'
import { GET as readReport } from '@/app/api/tournament/[tournamentId]/season-reports/route'
import { POST as requestSheet } from '@/app/api/tournament/[tournamentId]/season-reports/sheet/route'
import WeeklyStandings from '@/app/tournament-reports/[tournamentId]/[stage]/[period]/page'
import { deliverManagedSeasonSheets } from '@/lib/tournament/seasonManagedSheets'
import { loadOfficialSeasonReport } from '@/lib/tournament/seasonReportAccess'
import { SEASON_REPORT_PUBLISHED } from '@/lib/tournament/seasonReportPublication'
import { seasonWeeklyStandingsPath, type SeasonReportSnapshot } from '@/lib/tournament/seasonReportFormat'

const auth = vi.hoisted(() => ({ session: vi.fn() }))
vi.mock('next-auth', () => ({ getServerSession: auth.session }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))

const local = 'postgresql://af_tournament_rehearsal@127.0.0.1:45437/tournament_sheets_rehearsal?schema=public'
const rehearsal = process.env.TOURNAMENT_MANAGED_SHEETS_LOCAL_TEST === '1' ? describe : describe.skip
const serviceEmail = 'fixture-sheets@example.invalid'
const folder = 'isolated-folder'
const book = 'isolated-workbook'
const otherBook = 'other-isolated-workbook'
const sheetMime = 'application/vnd.google-apps.spreadsheet'
const folderMime = 'application/vnd.google-apps.folder'
const stage = 1
const period = 2
const week = { stage, period }
const googleUrl = 'https://docs.google.com/spreadsheets/d/' + book + '/edit#gid=1000002'

type Cell = { userEnteredValue?: { stringValue?: string; numberValue?: number } }
type GoogleRequest = {
  addSheet?: { properties: { sheetId: number; title: string } }
  deleteSheet?: { sheetId: number }
  updateCells?: { range: { sheetId: number }; rows: { values: Cell[] }[] }
}
type CloudPermission = { id: string; type: string; role: string; emailAddress?: string; expirationTime?: string }
type Workbook = {
  id: string
  appProperties: { allFantasyTournament: string }
  tabs: Map<number, string>
  rows: Map<number, { values: Cell[] }[]>
  shares: CloudPermission[]
}

function simulateGoogle() {
  const files: Workbook[] = []
  const folderPermissions: CloudPermission[] = [
    { id: 'service', type: 'user', role: 'writer', emailAddress: serviceEmail },
    { id: 'admin', type: 'user', role: 'organizer', emailAddress: 'workspace-admin@example.invalid' },
  ]
  const updates: { book: string; tabs: number[] }[] = []
  let permissionWrites = 0
  let brokenWrite = false
  const mock = vi.fn<typeof fetch>(async (input, options) => {
    const url = new URL(String(input))
    const method = options?.method ?? 'GET'
    if (url.hostname === 'oauth2.googleapis.com') {
      const assertion = new URLSearchParams(String(options?.body)).get('assertion')
      expect(decodeJwt(assertion!).scope).toBe('https://www.googleapis.com/auth/drive')
      return Response.json({ access_token: 'isolated-token' })
    }
    expect(options?.headers).toMatchObject({ Authorization: 'Bearer isolated-token' })
    if (url.pathname === '/drive/v3/files' && method === 'GET') {
      const match = url.searchParams.get('q')?.match(/value='([a-f0-9]{64})'/)?.[1]
      return Response.json({ files: files.filter(file => file.appProperties.allFantasyTournament === match).map(file => ({ id: file.id })) })
    }
    if (url.pathname === '/drive/v3/files' && method === 'POST') {
      const body = JSON.parse(String(options?.body))
      expect(body).toMatchObject({ parents: [folder], mimeType: sheetMime })
      const file = { id: files.length ? otherBook : book, appProperties: body.appProperties, tabs: new Map([[0, 'Sheet1']]),
        rows: new Map(), shares: [] }
      files.push(file)
      return Response.json({ id: file.id })
    }
    if (url.pathname === '/drive/v3/files/' + folder) return Response.json({ id: folder, driveId: 'test-drive', mimeType: folderMime })
    if (url.pathname === '/drive/v3/files/' + folder + '/permissions') return Response.json({ permissions: folderPermissions })
    const file = files.find(item => url.pathname.includes('/' + item.id))
    if (!file) throw Error('Unexpected Google request ' + url.pathname)
    if (url.pathname.endsWith('/permissions')) {
      if (method === 'GET') return Response.json({ permissions: [...folderPermissions, ...file.shares] })
      const body = JSON.parse(String(options?.body))
      expect(url.searchParams.get('sendNotificationEmail')).toBe('false')
      const next = { id: 'permission-' + (++permissionWrites), ...body }
      file.shares.push(next)
      return Response.json(next)
    }
    if (url.hostname === 'www.googleapis.com') {
      return Response.json({ id: file.id, driveId: 'test-drive', parents: [folder], mimeType: sheetMime, appProperties: file.appProperties })
    }
    if (method === 'GET') {
      expect(url.searchParams.get('fields')).toBe('sheets(properties(sheetId,title))')
      return Response.json({ sheets: [...file.tabs.entries()].map(([sheetId, title]) => ({ properties: { sheetId, title } })) })
    }
    if (brokenWrite) return Response.json({ error: 'isolated rejection' }, { status: 503 })
    const body = JSON.parse(String(options?.body)) as { requests: GoogleRequest[] }
    const written: number[] = []
    for (const request of body.requests) {
      if (request.addSheet) {
        const { sheetId, title } = request.addSheet.properties
        expect(file.tabs.has(sheetId)).toBe(false)
        file.tabs.set(sheetId, title)
      }
      if (request.deleteSheet) file.tabs.delete(request.deleteSheet.sheetId)
      if (request.updateCells) {
        const id = request.updateCells.range.sheetId
        expect(file.tabs.has(id)).toBe(true)
        file.rows.set(id, request.updateCells.rows)
        written.push(id)
      }
    }
    updates.push({ book: file.id, tabs: written })
    return Response.json({ replies: [] })
  })
  const canRead = (id: string, email: string) => files.find(file => file.id === id)?.shares.some(entry =>
    entry.emailAddress === email && entry.role === 'reader' && Date.parse(entry.expirationTime ?? '') > Date.now()) ?? false
  return { mock, files, folderPermissions, updates, canRead, setBrokenWrite: (value: boolean) => { brokenWrite = value } }
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

rehearsal('managed tournament workbook · isolated Postgres and simulated Google', () => {
  it('keeps staff and manager views scoped and updates the same weekly tab after a cut correction', async () => {
    for (const key of ['DATABASE_URL', 'DIRECT_URL']) {
      const url = new URL(process.env[key] ?? 'postgresql://unconfigured')
      url.searchParams.delete('connection_limit')
      url.searchParams.delete('pool_timeout')
      expect(url.href === local, key + ' must target the dedicated loopback fixture').toBe(true)
    }
    const [identity] = await prisma.$queryRaw<{ database: string; host: string; port: number }[]>`
      SELECT current_database() AS database, host(inet_server_addr()) AS host, inet_server_port() AS port`
    expect(identity).toEqual({ database: 'tournament_sheets_rehearsal', host: '127.0.0.1', port: 45437 })
    const clock = new Date(Date.now() + 60_000)
    const suffix = randomUUID().slice(0, 8)
    const owner = 'owner-' + suffix
    const manager = 'manager-' + suffix
    const second = 'second-' + suffix
    const outsider = 'outside-' + suffix
    const accountEmail = (id: string) => id + '@example.invalid'
    const cloud = simulateGoogle()
    const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
    vi.stubEnv('TOURNAMENT_SHEETS_SERVICE_ACCOUNT', JSON.stringify({ client_email: serviceEmail, private_key: key }))
    vi.stubEnv('TOURNAMENT_SHEETS_DRIVE_FOLDER_ID', folder)
    vi.stubEnv('TOURNAMENT_SHEETS_TARGET', undefined)
    vi.stubEnv('TOURNAMENT_SHEETS_TARGETS', undefined)
    vi.stubGlobal('fetch', cloud.mock)
    await prisma.appUser.createMany({ data: [owner, manager, second, outsider].map(id => ({ id, username: id, email: accountEmail(id), emailVerified: clock })) })
    const shell = await prisma.tournamentShell.create({ data: { name: 'Private MLB rehearsal', sport: 'MLB', status: 'live',
      commissionerId: owner, createdBy: owner, openingWeekStart: 1, maxParticipants: 24, totalRounds: 3, teamsPerLeague: 12 } })
    const tour = shell.id
    const round = await prisma.tournamentRound.create({ data: { tournamentId: tour, roundNumber: 1, roundType: 'opening', roundLabel: 'Opening', weekStart: 1, weekEnd: 2 } })
    const rooms = await Promise.all(['Gold', 'Black'].map((name, i) => prisma.tournamentLeague.create({ data: {
      tournamentId: tour, roundId: round.id, name, slug: name.toLowerCase(), leagueNumber: i + 1, teamSlots: 12,
    } })))
    const entries = await Promise.all([manager, second].map((userId, i) => prisma.tournamentParticipant.create({ data: {
      tournamentId: tour, userId, status: 'registered', displayName: i === 0 ? 'Gold manager' : 'Black manager',
      leagueParticipations: { create: { tournamentLeagueId: rooms[i]!.id, userId } },
    } })))
    await prisma.tournamentAuditLog.create({ data: { tournamentId: tour, action: 'season_blueprint_created', actorType: 'system', targetType: 'tournament', targetId: tour } })
    const record = async (revision: number, weekNumber = period) => {
      const corrected = revision > 1
      const data: SeasonReportSnapshot = {
        schemaVersion: 1, stage, period: weekNumber, revision, status: corrected ? 'corrected' : 'final',
        official: true, previousId: null, decisionId: null, scoringMode: 'mlb_roto', tournamentName: shell.name,
        manifestHash: 'fixture', contentHash: 'fixture-' + revision,
        leagues: rooms.map(room => ({ id: room.id, name: room.name, key: room.slug, division: null })),
        rows: entries.map((entry, i) => {
          const advances = i === (corrected ? 0 : 1)
          return { entrantId: entry.id, manager: entry.displayName, leagueId: rooms[i]!.id,
            rank: advances ? 1 : 2, leagueRank: 1, divisionRank: null, seedMovement: null,
            wins: 0, losses: 0, ties: 0, weekPoints: advances ? 135 : 132, weekAgainst: null,
            pointsFor: advances ? 135 : 132, pointsAgainst: null, missing: 0, standing: advances ? 'Advanced' : 'Eliminated',
            reason: 'Fixture cut',
          }
        }),
      }
      return prisma.tournamentAuditLog.create({ data: { tournamentId: tour, roundNumber: stage, action: SEASON_REPORT_PUBLISHED, actorType: 'system',
        targetType: 'round', targetId: round.id, createdAt: clock, data } })
    }
    const params = { params: Promise.resolve({ tournamentId: tour }) }
    const pageParams = { params: Promise.resolve({ tournamentId: tour, stage: String(stage), period: String(period) }) }
    const request = () => new NextRequest('http://localhost/api/tournament/' + tour + '/season-reports/sheet', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(week),
    })
    const signIn = (id: string) => auth.session.mockResolvedValue({ user: { id } })
    try {
      expect(await deliverManagedSeasonSheets(clock)).toEqual({ posted: 0, errors: [] })
      expect(cloud.mock).not.toHaveBeenCalled()
      const original = await record(1)
      expect(await deliverManagedSeasonSheets(clock)).toEqual({ posted: 1, errors: [] })
      expect(cloud.files).toHaveLength(1)
      expect(cloud.files[0]!.tabs.get(1)).toBe('Standings')
      expect(cloud.files[0]!.tabs.get(1000002)).toBe('Stage 1 · Week 2')
      const stableLink = seasonWeeklyStandingsPath(tour, stage, period)
      expect(stableLink).toBe('/tournament-reports/' + tour + '/1/2')
      const originalOwner = await loadOfficialSeasonReport(tour, owner, week)
      expect(originalOwner?.rows.map(row => row.standing)).toEqual(['Eliminated', 'Advanced'])
      signIn(owner)
      expect(await WeeklyStandings(pageParams)).toBeTruthy()
      expect(await (await requestSheet(request(), params)).json()).toEqual({ url: googleUrl })
      expect(cloud.canRead(book, accountEmail(owner))).toBe(true)
      expect(cloud.files[0]!.shares.map(entry => entry.emailAddress)).toEqual([accountEmail(owner)])
      const reportUrl = (id: string, leagueId?: string) => new NextRequest('http://localhost/api/tournament/' + tour +
        '/season-reports?reportId=' + id + (leagueId ? '&leagueId=' + leagueId : ''))
      expect(await (await readReport(reportUrl(original.id), params)).json()).toMatchObject({ sheetReady: true })
      signIn(manager)
      expect(await WeeklyStandings(pageParams)).toBeTruthy()
      expect((await requestSheet(request(), params)).status).toBe(404)
      expect(cloud.canRead(book, accountEmail(manager))).toBe(false)
      expect((await loadOfficialSeasonReport(tour, manager, week))?.rows.map(row => row.manager)).toEqual(['Gold manager'])
      expect((await readReport(reportUrl(original.id, rooms[1]!.id), params)).status).toBe(404)
      const visible = await (await readReport(reportUrl(original.id), params)).json()
      expect(visible.sheetReady).toBeUndefined()
      signIn(outsider)
      await expect(WeeklyStandings(pageParams)).rejects.toThrow('NEXT_HTTP_ERROR_FALLBACK;404')
      expect((await requestSheet(request(), params)).status).toBe(404)
      expect(await loadOfficialSeasonReport(tour, outsider, week)).toBeNull()
      expect(cloud.canRead(book, accountEmail(outsider))).toBe(false)
      auth.session.mockResolvedValue(null)
      await expect(WeeklyStandings(pageParams)).rejects.toMatchObject({ digest: expect.stringContaining(encodeURIComponent(stableLink)) })
      expect((await requestSheet(request(), params)).status).toBe(401)

      const nextWeek = await record(1, 3)
      expect(await deliverManagedSeasonSheets(clock)).toEqual({ posted: 1, errors: [] })
      expect((await loadOfficialSeasonReport(tour, owner, { stage, period: 3 }))?.report.id).toBe(nextWeek.id)
      const correction = await record(2)
      cloud.setBrokenWrite(true)
      expect((await deliverManagedSeasonSheets(clock)).errors).toHaveLength(1)
      expect(cloud.updates).toHaveLength(2)
      cloud.setBrokenWrite(false)
      expect((await deliverManagedSeasonSheets(clock)).posted).toBe(0)
      expect(await deliverManagedSeasonSheets(new Date(clock.getTime() + 11 * 60_000))).toEqual({ posted: 1, errors: [] })
      expect(cloud.updates[2]).toEqual({ book, tabs: [1000002] })
      expect(cloud.files[0]!.rows.get(1000002)?.[3]?.values.map(cell => cell.userEnteredValue)).toContainEqual({ stringValue: 'Advanced' })
      expect(cloud.files[0]!.rows.get(1)?.[1]?.values[0]?.userEnteredValue).toMatchObject({ stringValue: 'Stage 1 · Week 3 · Revision 1' })
      expect(seasonWeeklyStandingsPath(tour, stage, period)).toBe(stableLink)
      expect((await loadOfficialSeasonReport(tour, manager, week))?.report.id).toBe(correction.id)
      expect((await loadOfficialSeasonReport(tour, manager, week))?.rows[0]?.standing).toBe('Advanced')
      signIn(owner)
      expect(await (await requestSheet(request(), params)).json()).toEqual({ url: googleUrl })
      expect(cloud.files[0]!.shares).toHaveLength(1)
      expect(cloud.files).toHaveLength(1)
      expect(await deliverManagedSeasonSheets(clock)).toEqual({ posted: 0, errors: [] })
      expect(cloud.updates).toHaveLength(3)

      cloud.folderPermissions.push({ id: 'public', type: 'anyone', role: 'reader' })
      expect((await requestSheet(request(), params)).status).toBe(503)
      await record(3)
      expect((await deliverManagedSeasonSheets(clock)).errors).toHaveLength(1)
      expect(cloud.updates).toHaveLength(3)
    } finally {
      await prisma.tournamentShell.delete({ where: { id: tour } })
      await prisma.appUser.deleteMany({ where: { id: { in: [owner, manager, second, outsider] } } })
    }
  }, 90_000)
})
