import 'server-only'
import { importPKCS8, SignJWT } from 'jose'
import { z } from 'zod'
import { parse } from 'csv-parse/sync'
import { prisma } from '@/lib/prisma'
import { DEFAULT_WORKBOOK_LAYOUT, readConnectedWorkspace, WORKBOOK_READ_JOB, workbookScope } from './connectedWorkspace'
import { recordSyncJobRun } from '@/lib/production-health/syncJobRunTelemetry'

const accountSchema = z.object({ client_email: z.string().email(), private_key: z.string().min(1) })
const tokenSchema = z.object({ access_token: z.string().min(1) })
const valuesSchema = z.object({ values: z.array(z.array(z.union([z.string(), z.number(), z.boolean()]))).optional() })
const tokenEndpoint = 'https://oauth2.googleapis.com/token'
type WorkbookLayout = Pick<typeof DEFAULT_WORKBOOK_LAYOUT, 'tab' | 'firstRow' | 'columns'> & { rowCount?: number }

function workbookCells(layout: WorkbookLayout) {
  const lastColumn = [...layout.columns].sort().at(-1)
  return 'A' + layout.firstRow + ':' + lastColumn + (layout.firstRow + (layout.rowCount ?? DEFAULT_WORKBOOK_LAYOUT.rowCount) - 1)
}

export function workbookRange(layout: WorkbookLayout) {
  return "'" + layout.tab.replace(/'/g, "''") + "'!" + workbookCells(layout)
}

function matchWorkbookRows(values: (string | number | boolean)[][], leagueIds: ReadonlySet<string>, columns: string, externalIds: ReadonlyMap<string, string>) {
  const order = [...columns].map((col) => col.charCodeAt(0) - 65)
  return values.flatMap((row) => {
    const [leagueId, title, value, updated] = order.map((index) => row[index])
    const rawId = typeof leagueId === 'string' ? leagueId.trim() : String(leagueId ?? '')
    const id = leagueIds.has(rawId) ? rawId : externalIds.get(rawId)
    if (!id || !leagueIds.has(id) || typeof title !== 'string' || !title.trim() || value == null || value === '') return []
    return [{ leagueId: id, title: title.trim().slice(0, 120), value: String(value).slice(0, 300),
      updated: typeof updated === 'string' && /^\d{4}-\d{2}-\d{2}/.test(updated) ? updated.slice(0, 10) : null }]
  })
}

function limitWorkbookRows(rows: ReturnType<typeof matchWorkbookRows>, leagueCount: number) {
  if (leagueCount < 2) return rows.slice(0, 60)
  const limit = Math.max(1, Math.floor(60 / new Set(rows.map((row) => row.leagueId)).size))
  const counts = new Map<string, number>()
  return rows.filter((row) => {
    const count = (counts.get(row.leagueId) ?? 0) + 1
    counts.set(row.leagueId, count)
    return count <= limit
  }).slice(0, 60)
}

export function workbookRows(values: (string | number | boolean)[][], leagueIds: ReadonlySet<string>, columns = 'ABCD', externalIds: ReadonlyMap<string, string> = new Map()) {
  return limitWorkbookRows(matchWorkbookRows(values, leagueIds, columns, externalIds), leagueIds.size)
}

export async function readRoadToGloryWorkbook(leagueId: string, userId: string) {
  const workspace = await readConnectedWorkspace(leagueId, userId)
  const workbook = workspace?.workbook
  const layout = workspace?.workbookLayout ?? DEFAULT_WORKBOOK_LAYOUT
  if (!workbook) return { ok: false as const, error: 'Save a workbook connection first.', status: 404 }
  const allowed = new Set((process.env.COMMISSIONER_WORKBOOK_IDS ?? '').split(',').map((id) => id.trim()))
  const account = process.env.COMMISSIONER_SHEETS_SERVICE_ACCOUNT
  const publicBooks = new Set((process.env.COMMISSIONER_PUBLIC_WORKBOOK_IDS ?? '').split(',').map((id) => id.trim()))
  const usePublic = publicBooks.has(workbook)
  const privateAccount = allowed.has(workbook) ? account : undefined
  if (!usePublic && !privateAccount) return { ok: false as const, error: 'The workbook was saved. Ask your AllFantasy admin to authorize this workbook for reading.', status: 503 }
  const members = workspace.groups.find((g) => g.key === 'workbook')?.members ?? []
  const names = new Map(members.map((league) => [league.id, league.name]))
  const ids = new Set(names.size ? names.keys() : [leagueId])
  const started = Date.now()
  try {
    const values = privateAccount ? await privateWorkbookValues(workbook, layout, privateAccount) : await publicWorkbookValues(workbook, layout)
    const externalIds = layout.sourcePlatform ? await readWorkbookExternalIds([...ids], layout.sourcePlatform) : new Map<string, string>()
    const matches = matchWorkbookRows(values, ids, layout.columns, externalIds)
    const rows = limitWorkbookRows(matches, ids.size).map((row) => ({ ...row, leagueName: names.get(row.leagueId) ?? null }))
    const inputRows = values.filter((row) => row.some((value) => String(value).trim() !== '')).length
    await recordSyncJobRun({ jobName: WORKBOOK_READ_JOB, jobScope: workbookScope(leagueId, workbook, layout), trigger: 'manual' },
      { rowsRead: inputRows }, Date.now() - started).catch(() => undefined)
    return { ok: true as const, readAt: new Date().toISOString(), rows, mappedRows: matches.length,
      omittedRows: inputRows - matches.length, tab: layout.tab }
  } catch {
    return { ok: false as const, error: 'Could not read this workbook tab. Check its name, layout, and sharing permissions.', status: 502 }
  }
}

async function readWorkbookExternalIds(ids: string[], platform: string) {
  const [imported, converted] = await Promise.all([
    prisma.league.findMany({ where: { id: { in: ids }, platform }, select: { id: true, platformLeagueId: true } }),
    prisma.leagueNativeConversion.findMany({
      where: { leagueId: { in: ids }, fromPlatform: platform, status: 'applied' },
      select: { leagueId: true, fromPlatformLeagueId: true },
    }),
  ])
  const rows = [...imported, ...converted.map((row) => ({ id: row.leagueId, platformLeagueId: row.fromPlatformLeagueId }))]
  // A Fantrax import or conversion stores a local snapshot ID. The workbook uses the upstream league ID.
  const fantraxIds = platform === 'fantrax' ? rows.flatMap((row) => row.platformLeagueId ? [row.platformLeagueId] : []) : []
  const snapshots = fantraxIds.length ? await prisma.fantraxLeague.findMany({
    where: { id: { in: fantraxIds } }, select: { id: true, sourceLeagueId: true },
  }) : []
  const upstream = new Map(snapshots.map((row) => [row.id, row.sourceLeagueId]))
  const aliases = new Map<string, string>()
  const ambiguous = new Set<string>()
  for (const row of rows) {
    if (!row.platformLeagueId) continue
    for (const alias of [row.platformLeagueId, upstream.get(row.platformLeagueId)]) {
      if (!alias) continue
      const existing = aliases.get(alias)
      if (existing && existing !== row.id) ambiguous.add(alias)
      else aliases.set(alias, row.id)
    }
  }
  for (const id of ambiguous) aliases.delete(id)
  return aliases
}

async function publicWorkbookValues(workbook: string, layout: WorkbookLayout) {
  const range = workbookCells(layout)
  const url = new URL('https://docs.google.com/spreadsheets/d/' + workbook + '/gviz/tq')
  url.search = new URLSearchParams({ tqx: 'out:csv', sheet: layout.tab, range, headers: '0' }).toString()
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(6000), redirect: 'error' })
  if (!response.ok || !response.headers.get('content-type')?.startsWith('text/csv')) throw new Error('Public workbook unavailable')
  return parse(await response.text(), { bom: true, relax_column_count: true, max_record_size: 32_768 }) as string[][]
}

export async function commissionerSheetsToken(account: string, write = false, signal?: AbortSignal) {
  const parsed = accountSchema.parse(JSON.parse(account))
  const key = await importPKCS8(parsed.private_key, 'RS256')
  const assertion = await new SignJWT({ scope: 'https://www.googleapis.com/auth/spreadsheets' + (write ? '' : '.readonly') })
    .setProtectedHeader({ alg: 'RS256' }).setIssuer(parsed.client_email).setAudience(tokenEndpoint)
    .setIssuedAt().setExpirationTime('5m').sign(key)
  const tokenResponse = await fetch(tokenEndpoint, {
    method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(6000)]) : AbortSignal.timeout(6000), redirect: 'error',
  })
  if (!tokenResponse.ok) throw new Error('Google Sheets rejected the service account.')
  return tokenSchema.parse(await tokenResponse.json()).access_token
}

async function privateWorkbookValues(workbook: string, layout: WorkbookLayout, account: string) {
  const token = await commissionerSheetsToken(account)
  const response = await fetch('https://sheets.googleapis.com/v4/spreadsheets/' + workbook + '/values/' + encodeURIComponent(workbookRange(layout)), {
    headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', signal: AbortSignal.timeout(6000), redirect: 'error',
  })
  if (!response.ok) throw new Error()
  const values = valuesSchema.parse(await response.json()).values ?? []
  return values
}
