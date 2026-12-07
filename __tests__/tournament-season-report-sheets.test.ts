// @vitest-environment node
import { generateKeyPairSync } from 'node:crypto'
import { decodeJwt } from 'jose'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deliverPendingSeasonSheetReport } from '@/lib/tournament/seasonReportSheets'
import type { SeasonReportSnapshot } from '@/lib/tournament/seasonReportFormat'

const db = vi.hoisted(() => ({ latest: vi.fn(), receipt: vi.fn(), record: vi.fn() }))
vi.mock('@/lib/prisma', () => ({
  prisma: { $queryRaw: db.latest, tournamentAuditLog: { findUnique: db.receipt, upsert: db.record } },
}))
vi.mock('@/lib/automation/locks', () => ({
  withAutomationLock: async (_key: string, _options: unknown, publish: () => Promise<unknown>) => ({
    ok: true, value: await publish(),
  }),
}))
vi.mock('@/lib/tournament/seasonReportPublication', () => ({ SEASON_REPORT_PUBLISHED: 'season_standings_report_published' }))

const now = new Date('2026-12-07T20:00:00Z')
const target = { tournamentId: 'isolated-mlb', stage: 1, period: 11, spreadsheetId: 'isolated-sheet', sheetId: 27 }
const account = {
  client_email: 'staging-sheet@example.com',
  private_key: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
}
const expectedTokenEndpoint = 'https://oauth2.googleapis.com/token'
const expectedSheetEndpoint = 'https://sheets.googleapis.com/v4/spreadsheets/isolated-sheet:batchUpdate'

function report(revision: number, corrected: boolean) {
  const standing = corrected ? 'Advanced' : 'Eliminated'
  const score = corrected ? 135 : 132
  const data: SeasonReportSnapshot = {
    schemaVersion: 1, stage: 1, period: 11, revision, status: corrected ? 'corrected' : 'final',
    official: true, previousId: corrected ? 'original' : null, decisionId: 'cut',
    manifestHash: 'manifest', contentHash: 'result', tournamentName: 'Isolated MLB',
    leagues: [{ id: 'league', key: 'opening', name: 'Opening league', division: 'Gold' }],
    rows: [{
      entrantId: 'entrant', leagueId: 'league', manager: '=Manager', avatarUrl: 'https://example.invalid/avatar',
      rank: 24, leagueRank: 8, divisionRank: 8, seedMovement: null,
      weekPoints: score, weekAgainst: 133, pointsFor: score, pointsAgainst: 133,
      wins: corrected ? 1 : 0, losses: corrected ? 0 : 1, ties: 0, missing: 0, standing, reason: 'Fixture cut',
    }],
  }
  return { id: corrected ? 'correction' : 'original', createdAt: now, data }
}

const http = vi.fn<typeof fetch>()
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('TOURNAMENT_SHEETS_TARGETS', undefined)
  vi.stubEnv('TOURNAMENT_SHEETS_TARGET', JSON.stringify(target))
  vi.stubEnv('TOURNAMENT_SHEETS_SERVICE_ACCOUNT', JSON.stringify(account))
  vi.stubGlobal('fetch', http)
  http.mockImplementation(async (url) =>
    url === expectedTokenEndpoint ? Response.json({ access_token: 'fixture-token' }) : Response.json({ replies: [{}] }))
  db.latest.mockResolvedValue([report(2, false)])
  db.receipt.mockResolvedValue(null)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('scheduled tournament Sheets publication', () => {
  it('waits for a configured destination and an official report', async () => {
    vi.stubEnv('TOURNAMENT_SHEETS_TARGET', undefined)
    expect(await deliverPendingSeasonSheetReport(now)).toEqual({ posted: 0, errors: [] })
    expect(db.latest).not.toHaveBeenCalled()
    vi.stubEnv('TOURNAMENT_SHEETS_TARGET', JSON.stringify(target))
    db.latest.mockResolvedValue([])
    expect(await deliverPendingSeasonSheetReport(now)).toEqual({ posted: 0, errors: [] })
    expect(db.latest.mock.calls[0]?.[0].join('')).toMatch(/official.*true/)
    expect(http).not.toHaveBeenCalled()
  })

  it('writes the correction to the same worksheet and deduplicates the next scheduled attempt', async () => {
    expect(await deliverPendingSeasonSheetReport(now)).toEqual({ posted: 1, errors: [] })
    db.latest.mockResolvedValue([report(3, true)])
    expect(await deliverPendingSeasonSheetReport(now)).toEqual({ posted: 1, errors: [] })
    const [endpoint, write] = http.mock.calls[3]!
    expect(endpoint).toBe(expectedSheetEndpoint)
    expect(write?.headers).toMatchObject({ Authorization: 'Bearer fixture-token' })
    const { updateCells } = JSON.parse(String(write?.body)).requests[0]
    expect(updateCells.range).toMatchObject({ sheetId: 27, startRowIndex: 6, endColumnIndex: 28 })
    const manager = updateCells.rows[1].values
    expect(manager[0]).toEqual({ userEnteredValue: { stringValue: 'correction' } })
    expect(manager[1]).toEqual({ userEnteredValue: { numberValue: 3 } })
    expect(manager[10]).toEqual({ userEnteredValue: { stringValue: '=Manager' } })
    expect(manager[18]).toEqual({ userEnteredValue: { numberValue: 135 } })
    expect(manager[23]).toEqual({ userEnteredValue: { stringValue: 'Advanced' } })
    const auth = new URLSearchParams(String(http.mock.calls[2]?.[1]?.body))
    expect(decodeJwt(auth.get('assertion')!)).toMatchObject({
      aud: expectedTokenEndpoint, iss: account.client_email, scope: 'https://www.googleapis.com/auth/spreadsheets',
    })
    expect(db.record.mock.calls[1]?.[0].create).toMatchObject({
      action: 'season_report_sheet_delivered', tournamentId: 'isolated-mlb', targetId: 'correction', data: { revision: 3 },
    })
    db.receipt.mockResolvedValue({ id: db.record.mock.calls[1]?.[0].create.id })
    expect(await deliverPendingSeasonSheetReport(now)).toEqual({ posted: 0, errors: [] })
    expect(http).toHaveBeenCalledTimes(4)
  })

  it('retries a failed Sheets request without marking the correction delivered', async () => {
    db.latest.mockResolvedValue([report(3, true)])
    http.mockResolvedValueOnce(Response.json({ access_token: 'fixture-token' }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
    expect(await deliverPendingSeasonSheetReport(now)).toEqual({ posted: 0, errors: ['Standings Google Sheets delivery will retry.'] })
    expect(db.record).not.toHaveBeenCalled()
    expect(await deliverPendingSeasonSheetReport(now)).toEqual({ posted: 1, errors: [] })
    expect(db.record).toHaveBeenCalledOnce()
  })
  it('publishes separate tournament reports with one token while an unavailable tab retries independently', async () => {
    const championship = { tournamentId: 'second-mlb', spreadsheetId: 'second-sheet', sheetId: 42 }
    vi.stubEnv('TOURNAMENT_SHEETS_TARGETS', JSON.stringify([championship]))
    const ordinary = report(2, false)
    const final = report(7, false)
    final.id = 'championship'
    final.data = { ...final.data, stage: 3, period: 25, rows: [{ ...final.data.rows[0]!,
      standing: 'Champion', reason: 'Championship tiebreaker', pointsFor: 316, pointsAgainst: 156 }] }
    db.latest.mockImplementation(async (_query, tournamentId) => [tournamentId === championship.tournamentId ? final : ordinary])
    const receipts = new Set<string>()
    db.record.mockImplementation(async ({ where }) => { receipts.add(where.id) })
    db.receipt.mockImplementation(async ({ where }) => receipts.has(where.id) ? { id: where.id } : null)
    const championshipUrl = 'https://sheets.googleapis.com/v4/spreadsheets/second-sheet:batchUpdate'
    let available = false
    http.mockImplementation(async url => {
      if (url === expectedTokenEndpoint) return Response.json({ access_token: 'fixture-token' })
      if (url === championshipUrl && !available) return new Response(null, { status: 503 })
      return Response.json({ replies: [{}] })
    })
    expect(await deliverPendingSeasonSheetReport(now)).toEqual({ posted: 1, errors: ['Standings Google Sheets delivery will retry.'] })
    expect(http.mock.calls.filter(([url]) => url === expectedTokenEndpoint)).toHaveLength(1)
    expect(db.record).toHaveBeenCalledOnce()
    expect(db.record.mock.calls[0]?.[0].create).toMatchObject({ tournamentId: target.tournamentId, targetId: ordinary.id })
    available = true
    expect(await deliverPendingSeasonSheetReport(now)).toEqual({ posted: 1, errors: [] })
    expect(http.mock.calls.filter(([url]) => url === expectedSheetEndpoint)).toHaveLength(1)
    expect(db.record.mock.calls[1]?.[0].create).toMatchObject({
      tournamentId: championship.tournamentId, targetId: final.id, data: { sheetId: 42, stage: 3, period: 25, revision: 7 },
    })
    const [_, write] = http.mock.calls.filter(([url]) => url === championshipUrl).at(-1)!
    const { updateCells } = JSON.parse(String(write?.body)).requests[0]
    expect(updateCells.range.sheetId).toBe(42)
    expect(updateCells.rows[1].values.slice(20, 25)).toMatchObject([
      { userEnteredValue: { numberValue: 316 } }, { userEnteredValue: { numberValue: 156 } },
      { userEnteredValue: { numberValue: 0 } }, { userEnteredValue: { stringValue: 'Champion' } },
      { userEnteredValue: { stringValue: 'Championship tiebreaker' } },
    ])
    expect(await deliverPendingSeasonSheetReport(now)).toEqual({ posted: 0, errors: [] })
    expect(http.mock.calls.filter(([url]) => url === expectedTokenEndpoint)).toHaveLength(2)
  })

  it('rejects two report bindings for the same worksheet before querying or writing', async () => {
    vi.stubEnv('TOURNAMENT_SHEETS_TARGETS', JSON.stringify([{
      tournamentId: 'second-mlb', spreadsheetId: target.spreadsheetId, sheetId: target.sheetId,
    }]))
    expect(await deliverPendingSeasonSheetReport(now)).toEqual({ posted: 0, errors: ['Standings Google Sheets delivery will retry.'] })
    expect(db.latest).not.toHaveBeenCalled()
    expect(http).not.toHaveBeenCalled()
  })
})
