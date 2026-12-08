import 'server-only'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { seasonReportCells, type SeasonReport } from './seasonReportFormat'

export const googleFileId = z.string().regex(/^[\w-]{1,120}$/)
const file = z.object({ id: googleFileId })
const folder = z.object({ id: googleFileId, driveId: googleFileId, mimeType: z.literal('application/vnd.google-apps.folder'), trashed: z.boolean().optional() })
const permission = z.object({
  id: z.string(),
  type: z.string(),
  role: z.string(),
  emailAddress: z.string().optional(),
  expirationTime: z.string().optional(),
  deleted: z.boolean().optional(),
})
type Permission = z.infer<typeof permission>
const drive = 'https://www.googleapis.com/drive/v3/'
const sheets = 'https://sheets.googleapis.com/v4/spreadsheets/'
const nativeSheet = 'application/vnd.google-apps.spreadsheet'
const properties = 'id,driveId,parents,mimeType,trashed,appProperties'
const headersRow = 2
const totalRows = 1000
export const latestSeasonSheetId = 1

export function weeklySeasonSheetId(stage: number, period: number) {
  return stage * 1_000_000 + period
}

export function managedSeasonSheetUrl(spreadsheetId: string, sheetId: number) {
  return 'https://docs.google.com/spreadsheets/d/' + spreadsheetId + '/edit#gid=' + sheetId
}

export class TournamentGoogleDrive {
  constructor(private token: string, private serviceEmail: string | null, private deadline?: AbortSignal) {}

  private async call(url: string, options?: { method: 'POST' | 'PATCH'; body: unknown }) {
    const timeout = AbortSignal.timeout(8_000)
    const response = await fetch(url, {
      method: options?.method ?? 'GET',
      body: options && JSON.stringify(options.body),
      headers: { Authorization: 'Bearer ' + this.token, 'Content-Type': 'application/json' },
      signal: this.deadline ? AbortSignal.any([this.deadline, timeout]) : timeout,
    })
    if (!response.ok) throw new Error('Google tournament sheets request failed (' + response.status + ').')
    return response.json() as Promise<unknown>
  }

  private async permissions(id: string) {
    const params = new URLSearchParams({
      supportsAllDrives: 'true', pageSize: '100', includePermissionsForView: 'published',
      fields: 'nextPageToken,permissions(id,type,role,emailAddress,expirationTime,deleted)',
    })
    const result = z.object({ nextPageToken: z.string().optional(), permissions: z.array(permission).default([]) })
      .parse(await this.call(drive + 'files/' + id + '/permissions?' + params))
    // A container shared this widely is not a private tournament destination.
    if (result.nextPageToken) throw new Error('Tournament Drive has too many permissions.')
    return result.permissions.filter(item => !item.deleted)
  }

  private checkPrivate(permissions: Permission[], workbook: boolean) {
    for (const item of permissions) {
      if (item.type === 'user' && (item.role === 'organizer' || item.emailAddress?.toLowerCase() === this.serviceEmail)) continue
      if (workbook && item.type === 'user' && item.role === 'reader' && item.emailAddress && item.expirationTime &&
        Number.isFinite(Date.parse(item.expirationTime)) && Date.parse(item.expirationTime) <= Date.now() + 3_600_000) continue
      throw new Error('Tournament Drive has a permission outside the private access policy.')
    }
  }

  async ensureWorkbook(tournamentId: string, name: string, folderId: string, existingId?: string) {
    const parent = folder.parse(await this.call(drive + 'files/' + folderId + '?supportsAllDrives=true&fields=id,driveId,mimeType,trashed'))
    if (parent.trashed) throw new Error('Tournament Drive folder is unavailable.')
    await this.checkPrivate(await this.permissions(folderId), false)
    const tournamentKey = createHash('sha256').update(tournamentId).digest('hex')
    const appProperties = { allFantasyTournament: tournamentKey }
    if (existingId) {
      const existing = file.extend({
        driveId: googleFileId, parents: z.array(googleFileId), mimeType: z.string(), trashed: z.boolean().optional(),
        appProperties: z.object({ allFantasyTournament: z.string() }),
      }).parse(await this.call(drive + 'files/' + existingId + '?supportsAllDrives=true&fields=' + properties))
      if (existing.trashed || existing.driveId !== parent.driveId || !existing.parents.includes(folderId) ||
        existing.mimeType !== nativeSheet || existing.appProperties.allFantasyTournament !== tournamentKey) {
        throw new Error('Tournament workbook no longer matches its saved destination.')
      }
      return existingId
    }
    const params = new URLSearchParams({
      corpora: 'drive', driveId: parent.driveId, includeItemsFromAllDrives: 'true', supportsAllDrives: 'true',
      fields: 'nextPageToken,files(id)', pageSize: '2',
      q: "'" + folderId + "' in parents and trashed = false and mimeType = '" + nativeSheet +
        "' and appProperties has { key='allFantasyTournament' and value='" + tournamentKey + "' }",
    })
    const found = z.object({ files: z.array(file).default([]), nextPageToken: z.string().optional() })
      .parse(await this.call(drive + 'files?' + params))
    if (found.nextPageToken || found.files.length > 1) throw new Error('Multiple workbooks match this tournament.')
    if (found.files.length) return found.files[0]!.id
    return file.parse(await this.call(drive + 'files?supportsAllDrives=true&fields=id', {
      method: 'POST', body: { name: name.slice(0, 200) + ' · Tournament standings', mimeType: nativeSheet, parents: [folderId], appProperties },
    })).id
  }

  async grantReader(spreadsheetId: string, email: string, now: Date) {
    const permissions = await this.permissions(spreadsheetId)
    this.checkPrivate(permissions, true)
    const existing = permissions.find(item => item.type === 'user' && item.emailAddress?.toLowerCase() === email)
    const base = drive + 'files/' + spreadsheetId + '/permissions'
    const expirationTime = new Date(now.getTime() + 15 * 60_000).toISOString()
    if (existing) {
      if (existing.role === 'reader' && Date.parse(existing.expirationTime ?? '') < now.getTime() + 5 * 60_000) {
        await this.call(base + '/' + encodeURIComponent(existing.id) + '?supportsAllDrives=true', {
          method: 'PATCH', body: { expirationTime },
        })
      }
      return
    }
    await this.call(base + '?supportsAllDrives=true&sendNotificationEmail=false', {
      method: 'POST', body: { type: 'user', role: 'reader', emailAddress: email, expirationTime },
    })
  }

  async ensureCommissionerWorkbook(tournamentId: string, name: string, permissionId: string, existingId?: string) {
    const tournamentKey = createHash('sha256').update(tournamentId).update(':').update(permissionId).digest('hex')
    const appProperties = { allFantasyCommissionerTournament: tournamentKey }
    if (existingId) {
      const current = file.extend({
        ownedByMe: z.literal(true), mimeType: z.literal(nativeSheet), trashed: z.boolean().optional(),
        appProperties: z.object({ allFantasyCommissionerTournament: z.literal(tournamentKey) }),
      }).parse(await this.call(drive + 'files/' + existingId + '?fields=id,ownedByMe,mimeType,trashed,appProperties'))
      if (current.trashed) throw new Error('Tournament workbook is in Google Drive trash.')
      return current.id
    }
    const params = new URLSearchParams({
      corpora: 'user', fields: 'nextPageToken,files(id)', pageSize: '2',
      q: "'me' in owners and trashed = false and mimeType = '" + nativeSheet +
        "' and appProperties has { key='allFantasyCommissionerTournament' and value='" + tournamentKey + "' }",
    })
    const found = z.object({ files: z.array(file).default([]), nextPageToken: z.string().optional() })
      .parse(await this.call(drive + 'files?' + params))
    if (found.nextPageToken || found.files.length > 1) throw new Error('Multiple workbooks match this tournament.')
    if (found.files.length) return found.files[0]!.id
    return file.parse(await this.call(drive + 'files?fields=id', {
      method: 'POST', body: { name: name.slice(0, 200) + ' · Tournament standings', mimeType: nativeSheet, appProperties },
    })).id
  }

  async writeWorkbook(spreadsheetId: string, report: SeasonReport, updateLatest: boolean) {
    const permissions = await this.permissions(spreadsheetId)
    if (this.serviceEmail) this.checkPrivate(permissions, true)
    else if (permissions.some(permission => permission.type === 'anyone' || permission.type === 'domain' || permission.role === 'publishedReader')) {
      throw new Error('Google tournament workbook is shared publicly or with a domain.')
    }
    const spreadsheet = z.object({
      sheets: z.array(z.object({ properties: z.object({ sheetId: z.number(), title: z.string() }) })).default([]),
    }).parse(await this.call(sheets + spreadsheetId + '?fields=sheets(properties(sheetId,title))'))
    const weeklyId = weeklySeasonSheetId(report.stage, report.period)
    const placements = [{ sheetId: weeklyId, title: 'Stage ' + report.stage + ' · Week ' + report.period }]
    if (updateLatest) placements.push({ sheetId: latestSeasonSheetId, title: 'Standings' })
    const cells = seasonReportCells(report, report.rows)
    const columns = [10, 9, 8, 11, 12, 23, 24, 18, 20, 15, 16, 17, 1, 4]
    const width = columns.length
    if (cells.length + headersRow > totalRows) throw new Error('Tournament standings exceed the allocated rows.')
    const rows = [
      { values: [{ userEnteredValue: { stringValue: report.tournamentName } }] },
      { values: [{ userEnteredValue: { stringValue: 'Stage ' + report.stage + ' · Week ' + report.period + ' · Revision ' + report.revision } }] },
      ...cells.map(row => ({ values: columns.map(index => {
        const value = row[index]
        return value == null ? {} : {
          userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: value },
        }
      }) })),
    ]
    const requests: unknown[] = []
    for (const { sheetId, title } of placements) {
      if (!spreadsheet.sheets.some(tab => tab.properties.sheetId === sheetId)) {
        requests.push({ addSheet: { properties: { sheetId, title, ...(sheetId === latestSeasonSheetId ? { index: 0 } : {}),
          gridProperties: { rowCount: totalRows, columnCount: width, frozenRowCount: headersRow + 1 } } } })
      }
      const range = { sheetId, startRowIndex: 0, endRowIndex: totalRows, startColumnIndex: 0, endColumnIndex: width }
      requests.push(
        { updateCells: { range, fields: 'userEnteredValue', rows } },
        { setBasicFilter: { filter: { range: { ...range, startRowIndex: headersRow, endRowIndex: rows.length } } } },
        { repeatCell: {
          range: { ...range, startRowIndex: headersRow, endRowIndex: headersRow + 1 },
          cell: { userEnteredFormat: { textFormat: { bold: true }, backgroundColor: { red: .86, green: .93, blue: .97 } } },
          fields: 'userEnteredFormat(textFormat,backgroundColor)',
        } },
      )
    }
    // Remove Google's initial empty grid only when initializing an otherwise untouched workbook.
    if (spreadsheet.sheets.length === 1 && spreadsheet.sheets[0]!.properties.sheetId === 0 &&
      spreadsheet.sheets[0]!.properties.title === 'Sheet1') requests.push({ deleteSheet: { sheetId: 0 } })
    await this.call(sheets + spreadsheetId + ':batchUpdate', { method: 'POST', body: { requests } })
  }
}
