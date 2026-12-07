import 'server-only'
import { importPKCS8, SignJWT } from 'jose'
import { z } from 'zod'
import { DEFAULT_WORKBOOK_LAYOUT, readConnectedWorkspace } from './connectedWorkspace'

const accountSchema = z.object({ client_email: z.string().email(), private_key: z.string().min(1) })
const tokenSchema = z.object({ access_token: z.string().min(1) })
const valuesSchema = z.object({ values: z.array(z.array(z.union([z.string(), z.number(), z.boolean()]))).optional() })
const tokenEndpoint = 'https://oauth2.googleapis.com/token'
export function workbookRange(layout: typeof DEFAULT_WORKBOOK_LAYOUT) {
  const lastColumn = [...layout.columns].sort().at(-1)
  const safeTab = layout.tab.replace(/'/g, "''")
  return "'" + safeTab + "'!A" + layout.firstRow + ':' + lastColumn + (layout.firstRow + 199)
}

export function workbookRows(values: (string | number | boolean)[][], leagueIds: ReadonlySet<string>, columns = 'ABCD') {
  const order = [...columns].map((col) => col.charCodeAt(0) - 65)
  return values.flatMap((row) => {
    const [leagueId, title, value, updated] = order.map((index) => row[index])
    if (typeof leagueId !== 'string' || !leagueIds.has(leagueId.trim()) || typeof title !== 'string' || !title.trim() || value == null) return []
    return [{ leagueId: leagueId.trim(), title: title.trim().slice(0, 120), value: String(value).slice(0, 300),
      updated: typeof updated === 'string' && /^\d{4}-\d{2}-\d{2}/.test(updated) ? updated.slice(0, 10) : null }]
  }).slice(0, 60)
}

export async function readRoadToGloryWorkbook(leagueId: string, userId: string) {
  const workspace = await readConnectedWorkspace(leagueId, userId)
  const workbook = workspace?.workbook
  const layout = workspace?.workbookLayout ?? DEFAULT_WORKBOOK_LAYOUT
  if (!workbook) return { ok: false as const, error: 'Save a workbook connection first.', status: 404 }
  const allowed = new Set((process.env.COMMISSIONER_WORKBOOK_IDS ?? '').split(',').map((id) => id.trim()))
  const account = process.env.COMMISSIONER_SHEETS_SERVICE_ACCOUNT
  if (!account || !allowed.has(workbook)) return { ok: false as const, error: 'Workbook reading is unavailable for this connection.', status: 503 }
  const members = workspace.groups.find((g) => g.key === 'workbook')?.members ?? []
  const names = new Map(members.map((league) => [league.id, league.name]))
  const ids = new Set(names.size ? names.keys() : [leagueId])
  try {
    const parsed = accountSchema.parse(JSON.parse(account))
    const key = await importPKCS8(parsed.private_key, 'RS256')
    const assertion = await new SignJWT({ scope: 'https://www.googleapis.com/auth/spreadsheets.readonly' })
      .setProtectedHeader({ alg: 'RS256' }).setIssuer(parsed.client_email).setAudience(tokenEndpoint)
      .setIssuedAt().setExpirationTime('5m').sign(key)
    const tokenResponse = await fetch(tokenEndpoint, {
      method: 'POST', body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
      signal: AbortSignal.timeout(6000), redirect: 'error',
    })
    if (!tokenResponse.ok) throw new Error()
    const token = tokenSchema.parse(await tokenResponse.json()).access_token
    const response = await fetch('https://sheets.googleapis.com/v4/spreadsheets/' + workbook + '/values/' + encodeURIComponent(workbookRange(layout)), {
      headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', signal: AbortSignal.timeout(6000), redirect: 'error',
    })
    if (!response.ok) throw new Error()
    const values = valuesSchema.parse(await response.json()).values ?? []
    return { ok: true as const, readAt: new Date().toISOString(), rows: workbookRows(values, ids, layout.columns).map((row) => ({ ...row, leagueName: names.get(row.leagueId) ?? null })) }
  } catch {
    return { ok: false as const, error: 'Could not read this workbook tab. Check its name, layout, and sharing permissions.', status: 502 }
  }
}
