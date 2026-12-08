import 'server-only'
import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { withAutomationLock } from '@/lib/automation/locks'
import { configuredSeasonSheetTargets } from './seasonReportSheets'
import {
  commissionerDriveConfig, CommissionerDriveConsentExpired, decryptCommissionerDriveToken,
  encryptCommissionerDriveToken, refreshCommissionerDriveAccess,
} from './commissionerDriveOAuth'

export type CommissionerDriveConnection = {
  tournamentId: string
  commissionerId: string
  googlePermissionId: string
  refreshTokenEncrypted: string | null
  spreadsheetId: string | null
}

export const seasonSheetTournamentLock = (tournamentId: string) => 'tournament-managed-sheets:' + tournamentId

export async function canConnectCommissionerDrive(tournamentId: string, userId: string) {
  if (!commissionerDriveConfig() || configuredSeasonSheetTargets().some(target => target.tournamentId === tournamentId)) return false
  const shell = await prisma.tournamentShell.findFirst({
    where: { id: tournamentId, commissionerId: userId, auditLogs: { some: { action: 'season_blueprint_created' } } },
    select: { id: true },
  })
  if (!shell) return false
  // Existing platform-owned files stay bound to their current publisher.
  return !(await prisma.tournamentAuditLog.findFirst({
    where: { tournamentId, action: 'season_managed_sheet_bound' }, select: { id: true },
  }))
}

export async function loadCommissionerDriveConnection(tournamentId: string) {
  const [connection] = await prisma.$queryRaw<CommissionerDriveConnection[]>`
    SELECT connection."tournamentId", connection."commissionerId", connection."googlePermissionId",
      connection."refreshTokenEncrypted", connection."spreadsheetId"
    FROM tournament_google_drive_connections connection
    JOIN tournament_shells shell ON shell.id = connection."tournamentId" AND shell."commissionerId" = connection."commissionerId"
    WHERE connection."tournamentId" = ${tournamentId}
  `
  return connection ?? null
}

export async function saveCommissionerDriveConnection(tournamentId: string, userId: string, permissionId: string, refreshToken: string) {
  const result = await withAutomationLock(seasonSheetTournamentLock(tournamentId), { owner: randomUUID(), ttlMs: 20_000 }, async () => {
    if (!await canConnectCommissionerDrive(tournamentId, userId)) return false
    const previous = await loadCommissionerDriveConnection(tournamentId)
    // Make switching Google accounts deliberate. Disconnect first to start a new workbook.
    if (previous?.refreshTokenEncrypted && previous.googlePermissionId !== permissionId) return false
    const value = encryptCommissionerDriveToken(userId, tournamentId, refreshToken)
    const written = await prisma.$executeRaw`
      INSERT INTO tournament_google_drive_connections ("tournamentId", "commissionerId", "googlePermissionId", "refreshTokenEncrypted", "updatedAt")
        SELECT id, "commissionerId", ${permissionId}, ${value}, timezone('UTC', now())
        FROM tournament_shells WHERE id = ${tournamentId} AND "commissionerId" = ${userId}
      ON CONFLICT ("tournamentId") DO UPDATE SET
        "commissionerId" = EXCLUDED."commissionerId", "googlePermissionId" = EXCLUDED."googlePermissionId",
        "refreshTokenEncrypted" = EXCLUDED."refreshTokenEncrypted", "updatedAt" = EXCLUDED."updatedAt",
        "spreadsheetId" = CASE WHEN tournament_google_drive_connections."commissionerId" = EXCLUDED."commissionerId"
          AND tournament_google_drive_connections."googlePermissionId" = EXCLUDED."googlePermissionId"
          THEN tournament_google_drive_connections."spreadsheetId" ELSE NULL END
    `
    return written === 1
  })
  return result.ok && result.value
}

export async function disconnectCommissionerDrive(tournamentId: string, userId: string) {
  const result = await withAutomationLock(seasonSheetTournamentLock(tournamentId), { owner: randomUUID(), ttlMs: 20_000 }, async () => {
    if (!await canConnectCommissionerDrive(tournamentId, userId)) return false
    await prisma.$executeRaw`
      UPDATE tournament_google_drive_connections SET "refreshTokenEncrypted" = NULL, "updatedAt" = timezone('UTC', now())
      WHERE "tournamentId" = ${tournamentId} AND "commissionerId" = ${userId}
    `
    return true
  })
  return result.ok && result.value
}

export async function bindCommissionerWorkbook(connection: CommissionerDriveConnection, spreadsheetId: string) {
  const changed = await prisma.$executeRaw`
    UPDATE tournament_google_drive_connections SET "spreadsheetId" = ${spreadsheetId}, "updatedAt" = timezone('UTC', now())
    WHERE "tournamentId" = ${connection.tournamentId} AND "commissionerId" = ${connection.commissionerId}
      AND "googlePermissionId" = ${connection.googlePermissionId} AND "refreshTokenEncrypted" IS NOT NULL
      AND ("spreadsheetId" IS NULL OR "spreadsheetId" = ${spreadsheetId})
  `
  if (changed !== 1) throw new Error('Tournament Google Drive connection changed.')
}

export async function commissionerDriveToken(connection: CommissionerDriveConnection, signal: AbortSignal) {
  const config = commissionerDriveConfig()
  const encrypted = connection.refreshTokenEncrypted
  if (!config || !encrypted) throw new CommissionerDriveConsentExpired()
  const raw = decryptCommissionerDriveToken(connection.commissionerId, connection.tournamentId, encrypted)
  try {
    const refreshed = await refreshCommissionerDriveAccess(config, raw, signal)
    if (refreshed.refresh_token && refreshed.refresh_token !== raw) {
      const next = encryptCommissionerDriveToken(connection.commissionerId, connection.tournamentId, refreshed.refresh_token)
      await prisma.$executeRaw`
        UPDATE tournament_google_drive_connections SET "refreshTokenEncrypted" = ${next}, "updatedAt" = timezone('UTC', now())
        WHERE "tournamentId" = ${connection.tournamentId} AND "refreshTokenEncrypted" = ${encrypted}
      `
    }
    return refreshed.access_token
  } catch (error) {
    if (error instanceof CommissionerDriveConsentExpired) {
      await prisma.$executeRaw`
        UPDATE tournament_google_drive_connections SET "refreshTokenEncrypted" = NULL, "updatedAt" = timezone('UTC', now())
        WHERE "tournamentId" = ${connection.tournamentId} AND "refreshTokenEncrypted" = ${encrypted}
      `
    }
    throw error
  }
}
