import 'server-only'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import pLimit from 'p-limit'
import { importPKCS8, SignJWT } from 'jose'
import { z } from 'zod'
import { withAutomationLock } from '@/lib/automation/locks'
import { seasonResourceId } from '@/lib/domain/seasonTournamentLeague'
import { prisma } from '@/lib/prisma'
import { seasonReportCells, type SeasonReportSnapshot } from './seasonReportFormat'
import { SEASON_REPORT_PUBLISHED } from './seasonReportPublication'

const destinationSchema = z.object({
  tournamentId: z.string().min(1).max(200),
  spreadsheetId: z.string().regex(/^[a-zA-Z0-9_-]+$/).max(120),
  sheetId: z.number().int().min(0).max(2_147_483_647),
})
const pinnedTargetSchema = destinationSchema.extend({
  stage: z.number().int().positive(),
  period: z.number().int().positive(),
}).strict()
const targetsSchema = z.array(z.union([pinnedTargetSchema, destinationSchema.strict()])).refine(
  targets => new Set(targets.map(target => target.spreadsheetId + ':' + target.sheetId)).size === targets.length,
  'Each spreadsheet tab must have one tournament report target.',
)
const accountSchema = z.object({
  client_email: z.string().email(),
  private_key: z.string().min(1),
})
const tokenEndpoint = 'https://oauth2.googleapis.com/token'
const sheetScope = 'https://www.googleapis.com/auth/spreadsheets'
const firstRow = 6
const endRow = 1000
const firstColumn = 1
const endColumn = 28
const delivered = 'season_report_sheet_delivered'
const retry = { posted: 0, errors: ['Standings Google Sheets delivery will retry.'] }
const idle = { posted: 0, errors: [] as string[] }
type Target = z.infer<typeof targetsSchema>[number]

export function getTournamentSheetsAccount() {
  return accountSchema.parse(JSON.parse(process.env.TOURNAMENT_SHEETS_SERVICE_ACCOUNT ?? '{}'))
}

export async function getSheetsAccessToken(scope = sheetScope, signal?: AbortSignal) {
  const account = getTournamentSheetsAccount()
  const key = await importPKCS8(account.private_key, 'RS256')
  const assertion = await new SignJWT({ scope })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(account.client_email)
    .setAudience(tokenEndpoint)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(key)
  const response = await fetch(tokenEndpoint, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(8_000)]) : AbortSignal.timeout(8_000),
  })
  if (!response.ok) throw new Error('Google rejected Sheets authorization.')
  return z.object({ access_token: z.string().min(1) }).parse(await response.json()).access_token
}

async function publishSheet(target: Target, cells: ReturnType<typeof seasonReportCells>, token: string) {
  if (cells.length > endRow - firstRow) throw new Error('The standings exceed the allotted worksheet rows.')
  const range = {
    sheetId: target.sheetId, startRowIndex: firstRow, endRowIndex: endRow,
    startColumnIndex: firstColumn, endColumnIndex: endColumn,
  }
  const rows = cells.map(row => ({
    values: row.map(value => value === null ? {} : {
      userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: value },
    }),
  }))
  const response = await fetch('https://sheets.googleapis.com/v4/spreadsheets/' + target.spreadsheetId + ':batchUpdate', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ requests: [{ updateCells: { range, fields: 'userEnteredValue', rows } }] }),
    signal: AbortSignal.timeout(8_000),
  })
  if (!response.ok) throw new Error('Google rejected the standings update.')
}

async function deliverSeasonSheetReport(target: Target, now: Date, getToken: () => Promise<string>) {
  const { tournamentId, spreadsheetId, sheetId } = target
  const lockKey = ['tournament-sheets', spreadsheetId, sheetId].join(':')
  const result = await withAutomationLock(lockKey, { owner: randomUUID(), ttlMs: 45_000 }, async () => {
    const period = 'stage' in target
      ? Prisma.sql`AND "roundNumber" = ${target.stage} AND (data->>'period')::int = ${target.period}`
      : Prisma.empty
    const [event] = await prisma.$queryRaw<{ id: string; data: unknown; createdAt: Date }[]>`
      SELECT id, data, "createdAt" FROM tournament_shell_audit_logs
      WHERE "tournamentId" = ${tournamentId} AND action = ${SEASON_REPORT_PUBLISHED}
        AND "targetType" = 'round' AND "roundNumber" BETWEEN 1 AND 3 ${period}
        AND (data->>'status' = 'final' OR data->>'official' = 'true')
      ORDER BY "roundNumber" DESC, (data->>'period')::int DESC,
        (data->>'revision')::int DESC, "createdAt" DESC, id DESC
      LIMIT 1
    `
    if (!event) return idle
    const id = seasonResourceId(event.id, lockKey)
    if (await prisma.tournamentAuditLog.findUnique({ where: { id }, select: { id: true } })) return idle
    const snapshot = event.data as SeasonReportSnapshot
    if (snapshot.schemaVersion !== 1) throw new Error('The standings format is unsupported.')
    const cells = seasonReportCells({ ...snapshot, id: event.id, publishedAt: event.createdAt.toISOString() }, snapshot.rows)
    await publishSheet(target, cells, await getToken())
    await prisma.tournamentAuditLog.upsert({
      where: { id }, update: {},
      create: {
        id, tournamentId, roundNumber: snapshot.stage, action: delivered, actorType: 'system',
        targetType: 'report', targetId: event.id, createdAt: now,
        data: { spreadsheetId, sheetId, stage: snapshot.stage, period: snapshot.period, revision: snapshot.revision, managers: snapshot.rows.length },
      },
    })
    return { posted: 1, errors: [] }
  })
  if (result.ok) return result.value
  return result.reason.startsWith('Lock held') ? idle : retry
}

export function configuredSeasonSheetTargets() {
  const singleTarget = process.env.TOURNAMENT_SHEETS_TARGET
  const configuredTargets = process.env.TOURNAMENT_SHEETS_TARGETS
  return targetsSchema.parse([
    ...(singleTarget ? [pinnedTargetSchema.parse(JSON.parse(singleTarget))] : []),
    ...(configuredTargets ? targetsSchema.parse(JSON.parse(configuredTargets)) : []),
  ])
}

export async function deliverPendingSeasonSheetReport(now: Date): Promise<{ posted: number; errors: string[] }> {
  try {
    const targets = configuredSeasonSheetTargets()
    let token: Promise<string> | undefined
    const getToken = () => token ??= getSheetsAccessToken()
    const limit = pLimit(3)
    const results = await Promise.all(targets.map(target => limit(() => deliverSeasonSheetReport(target, now, getToken).catch(() => retry))))
    return { posted: results.reduce((total, result) => total + result.posted, 0), errors: [...new Set(results.flatMap(result => result.errors))] }
  } catch {
    return retry
  }
}
