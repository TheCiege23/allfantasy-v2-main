import 'server-only'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import pLimit from 'p-limit'
import { z } from 'zod'
import { withAutomationLock } from '@/lib/automation/locks'
import { seasonResourceId } from '@/lib/domain/seasonTournamentLeague'
import { prisma } from '@/lib/prisma'
import { SEASON_REPORT_PUBLISHED } from './seasonReportPublication'
import { getSeasonReportAccess, latestOfficialSeasonReportId, type SeasonReportWindow } from './seasonReportAccess'
import { configuredSeasonSheetTargets, getSheetsAccessToken, getTournamentSheetsAccount } from './seasonReportSheets'
import { googleFileId, managedSeasonSheetUrl, TournamentGoogleDrive, weeklySeasonSheetId } from './seasonTournamentGoogleDrive'
import type { SeasonReportSnapshot } from './seasonReportFormat'

const workbookBound = 'season_managed_sheet_bound'
const delivered = 'season_managed_sheet_delivered'
const delayed = 'season_managed_sheet_retry'
const binding = z.object({ folderId: googleFileId, spreadsheetId: googleFileId })
const receipt = binding.extend({ sheetId: z.number().int(), revision: z.number().int() })
const driveScope = 'https://www.googleapis.com/auth/drive'
const idle = { posted: 0, errors: [] as string[] }
const retry = { posted: 0, errors: ['Managed tournament Google Sheets delivery will retry.'] }

type Candidate = { tournamentId: string; stage: number; period: number; id: string }
function configuredFolder() {
  const raw = process.env.TOURNAMENT_SHEETS_DRIVE_FOLDER_ID
  const parsed = googleFileId.safeParse(raw)
  return parsed.success ? parsed.data : null
}

async function google(deadline: AbortSignal) {
  const account = getTournamentSheetsAccount()
  return new TournamentGoogleDrive(await getSheetsAccessToken(driveScope, deadline), account.client_email.toLowerCase(), deadline)
}

function tournamentLock(tournamentId: string) {
  return 'tournament-managed-sheets:' + tournamentId
}

async function publishCandidate(candidate: Candidate, folderId: string, now: Date, getGoogle: () => Promise<TournamentGoogleDrive>) {
  const { tournamentId, stage, period } = candidate
  const result = await withAutomationLock(tournamentLock(tournamentId), { owner: randomUUID(), ttlMs: 95_000 }, async () => {
    const id = await latestOfficialSeasonReportId(tournamentId, { stage, period })
    if (!id) return 0
    const [event, alreadyDelivered, bound] = await Promise.all([
      prisma.tournamentAuditLog.findFirst({
        where: { id, tournamentId, action: SEASON_REPORT_PUBLISHED },
        select: { createdAt: true, data: true },
      }),
      prisma.tournamentAuditLog.findUnique({ where: { id: seasonResourceId(id, delivered) }, select: { id: true } }),
      prisma.tournamentAuditLog.findUnique({ where: { id: seasonResourceId(tournamentId, workbookBound) }, select: { data: true } }),
    ])
    const data = event?.data as SeasonReportSnapshot | undefined
    if (!event || data?.schemaVersion !== 1 || alreadyDelivered) return 0
    const current = bound ? binding.parse(bound.data) : null
    if (current && current.folderId !== folderId) throw new Error('Managed workbook is bound to another Drive folder.')
    const client = await getGoogle()
    const spreadsheetId = await client.ensureWorkbook(tournamentId, data.tournamentName, folderId, current?.spreadsheetId)
    if (!current) {
      const bindingId = seasonResourceId(tournamentId, workbookBound)
      await prisma.tournamentAuditLog.upsert({
        where: { id: bindingId }, update: {},
        create: { id: bindingId, tournamentId, action: workbookBound, actorType: 'system', targetType: 'tournament',
          targetId: tournamentId, createdAt: now, data: { folderId, spreadsheetId } },
      })
    }
    const latest = await latestOfficialSeasonReportId(tournamentId)
    await client.writeWorkbook(spreadsheetId, { ...data, id, publishedAt: event.createdAt.toISOString() }, latest === id)
    const receiptId = seasonResourceId(id, delivered)
    await prisma.tournamentAuditLog.upsert({
      where: { id: receiptId }, update: {},
      create: {
        id: receiptId, tournamentId, action: delivered, actorType: 'system', targetType: 'report', targetId: id,
        roundNumber: stage, createdAt: now, data: { folderId, spreadsheetId, sheetId: weeklySeasonSheetId(stage, period), revision: data.revision },
      },
    })
    return 1
  })
  if (result.ok) return result.value
  if (result.reason.startsWith('Lock held')) return 0
  throw new Error('Managed Sheets lock unavailable.')
}

export async function deliverManagedSeasonSheets(now: Date): Promise<{ posted: number; errors: string[] }> {
  try {
    const folderId = configuredFolder()
    if (!folderId) return process.env.TOURNAMENT_SHEETS_DRIVE_FOLDER_ID ? retry : idle
    const manualIds = [...new Set(configuredSeasonSheetTargets().map(target => target.tournamentId))]
    const exclusion = manualIds.length ? Prisma.sql`AND report."tournamentId" NOT IN (${Prisma.join(manualIds)})` : Prisma.empty
    const candidates = await prisma.$queryRaw<Candidate[]>`
      WITH weekly AS (
        SELECT DISTINCT ON (report."tournamentId", report."roundNumber", (report.data->>'period')::int)
          report.id, report."tournamentId", report."roundNumber" AS stage, (report.data->>'period')::int AS period, report."createdAt"
        FROM tournament_shell_audit_logs report
        WHERE report.action = ${SEASON_REPORT_PUBLISHED} AND report."targetType" = 'round'
          AND report."roundNumber" BETWEEN 1 AND 3 AND (report.data->>'period')::int BETWEEN 1 AND 999999
          AND (report.data->>'status' = 'final' OR report.data->>'official' = 'true') ${exclusion}
        ORDER BY report."tournamentId", report."roundNumber", (report.data->>'period')::int,
          (report.data->>'revision')::int DESC, report."createdAt" DESC, report.id DESC
      ), pending AS (
        SELECT DISTINCT ON (weekly."tournamentId") weekly.*
        FROM weekly
        WHERE NOT EXISTS (
          SELECT 1 FROM tournament_shell_audit_logs receipt
          WHERE receipt."tournamentId" = weekly."tournamentId" AND receipt."targetId" = weekly.id
            AND (receipt.action = ${delivered} OR (receipt.action = ${delayed} AND receipt."createdAt" > timezone('UTC', ${new Date(now.getTime() - 10 * 60_000).toISOString()}::timestamptz)))
        )
        ORDER BY weekly."tournamentId", weekly."createdAt", weekly.id
      )
      SELECT id, "tournamentId", stage, period FROM pending ORDER BY "createdAt", id LIMIT 4
    `
    const deadline = AbortSignal.timeout(35_000)
    let client: Promise<TournamentGoogleDrive> | undefined
    const getGoogle = () => client ??= google(deadline)
    const limit = pLimit(2)
    const results = await Promise.allSettled(candidates.map(candidate => limit(async () => {
      if (deadline.aborted) return 0
      try {
        return await publishCandidate(candidate, folderId, now, getGoogle)
      } catch (error) {
        const id = seasonResourceId(candidate.id, delayed)
        await prisma.tournamentAuditLog.upsert({
          where: { id }, update: { createdAt: now },
          create: { id, tournamentId: candidate.tournamentId, action: delayed, actorType: 'system', targetType: 'report',
            targetId: candidate.id, roundNumber: candidate.stage, createdAt: now },
        })
        throw error
      }
    })))
    return { posted: results.reduce((total, result) => total + (result.status === 'fulfilled' ? result.value : 0), 0),
      errors: results.some(result => result.status === 'rejected') ? retry.errors : [] }
  } catch {
    return retry
  }
}

async function loadSheetReceipt(tournamentId: string, reportId: string) {
  const folderId = configuredFolder()
  if (!folderId) return null
  const event = await prisma.tournamentAuditLog.findFirst({
    where: { id: seasonResourceId(reportId, delivered), tournamentId, action: delivered, targetId: reportId },
    select: { data: true },
  })
  const parsed = receipt.safeParse(event?.data)
  return parsed.success && parsed.data.folderId === folderId ? parsed.data : null
}

export async function isManagedSeasonSheetReady(tournamentId: string, reportId: string) {
  return !!await loadSheetReceipt(tournamentId, reportId)
}

export async function openManagedSeasonSheet(tournamentId: string, userId: string, window: SeasonReportWindow, now = new Date()) {
  // Check app access before looking up a destination or asking Google to grant a permission.
  const access = await getSeasonReportAccess(tournamentId, userId)
  if (!access?.staff) return { status: 404 as const, error: 'Standings sheet not found.' }
  const reportId = await latestOfficialSeasonReportId(tournamentId, window)
  const destination = reportId && await loadSheetReceipt(tournamentId, reportId)
  if (!destination) return { status: 404 as const, error: 'This week’s standings sheet is still being prepared.' }
  const user = await prisma.appUser.findUnique({ where: { id: userId }, select: { email: true, emailVerified: true } })
  const email = user?.emailVerified ? z.string().email().safeParse(user.email?.toLowerCase()) : null
  if (!email?.success) return { status: 409 as const, error: 'Verify your account email to open Google Sheets. Your report is available here.' }
  const result = await withAutomationLock(tournamentLock(tournamentId), { owner: randomUUID(), ttlMs: 45_000 }, async () => {
    const client = await google(AbortSignal.timeout(30_000))
    await client.ensureWorkbook(tournamentId, '', destination.folderId, destination.spreadsheetId)
    await client.grantReader(destination.spreadsheetId, email.data, now)
    return { status: 200 as const, url: managedSeasonSheetUrl(destination.spreadsheetId, destination.sheetId) }
  })
  return result.ok ? result.value : { status: 503 as const, error: 'The standings sheet is busy. Try again in a moment.' }
}
