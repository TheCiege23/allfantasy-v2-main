import 'server-only'
import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { loadPairContext, readLeaguePair, type PairContext } from '@/lib/league/collegePro/leaguePair'
import { MAX_NATIVE_TEAMS } from '@/lib/league/teamCountLimits'
import { withSyncJobRun } from '@/lib/production-health/syncJobRunTelemetry'
import { commissionerSheetsToken } from './roadToGloryWorkbook'
import { readLeagueWorkbookId } from './connectedWorkspace'

export const COLLEGE_PRO_SHEET_PUBLICATION_KEY = 'collegeProSheetPublication'
const JOB = 'college-pro-sheet-publication'
const tab = 'AllFantasy Standings'
const maxRows = 2 * MAX_NATIVE_TEAMS + 2
const headings = ['Competition', 'Source team ID', 'Team', 'Pro franchise', 'Wins', 'Losses', 'Ties', 'Points']
type Cell = string | number
const valuesSchema = z.object({ values: z.array(z.array(z.union([z.string(), z.number(), z.boolean()]))).default([]) })
const tabSchema = z.object({ sheets: z.array(z.object({ properties: z.object({
  sheetId: z.number(), title: z.string(), gridProperties: z.object({ rowCount: z.number(), columnCount: z.number() }).optional(),
}) })).default([]) })

function lockFor(id: string, collegeId: string) {
  return createHash('sha256').update(JSON.stringify([id, collegeId])).digest('hex')
}

export function pairedStandingsCells(ctx: Pick<PairContext, 'proTeams' | 'collegeTeams' | 'affiliations'>): Cell[][] {
  const proNames = new Map(ctx.proTeams.map((team) => [team.key, team.name]))
  const report: Cell[][] = [headings]
  for (const [side, teams] of [['Pro', ctx.proTeams], ['College', ctx.collegeTeams]] as const) {
    for (const team of [...teams].sort((a, b) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key))) {
      const pro = side === 'Pro' ? team.name : proNames.get(ctx.affiliations[team.key] ?? '') ?? ''
      report.push([side, team.key, team.name, pro, team.record?.wins ?? '', team.record?.losses ?? '', team.record?.ties ?? '', team.record?.pointsFor ?? ''])
    }
  }
  return report
}

export async function writePairedStandingsSheet(input: {
  workbook: string; pairKey: string; cells: Cell[][]; token: string; signal: AbortSignal
}) {
  const { workbook, pairKey, cells, token, signal } = input
  const base = 'https://sheets.googleapis.com/v4/spreadsheets/' + encodeURIComponent(workbook)
  const marker = 'AllFantasy managed · ' + pairKey
  const rows = [[marker], ...cells]
  if (rows.length > maxRows) throw new Error('The standings exceed the supported workbook size.')
  async function call(suffix: string, body?: unknown) {
    const response = await fetch(base + suffix, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined, cache: 'no-store', redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(6_000)]),
    })
    if (!response.ok) throw new Error('Google Sheets request failed (' + response.status + ').')
    return response.json()
  }
  const tabs = tabSchema.parse(await call('?fields=sheets(properties(sheetId,title,gridProperties))')).sheets
  const destination = tabs.find((sheet) => sheet.properties.title === tab)?.properties
  const read = async () => valuesSchema.parse(await call('/values/' + encodeURIComponent("'" + tab + "'!A1:H" + maxRows) + '?valueRenderOption=UNFORMATTED_VALUE')).values
  const signature = (matrix: (Cell | boolean)[][]) => JSON.stringify(matrix.map((row) =>
    Array.from({ length: headings.length }, (_, index) => row[index] ?? ''),
  ))
  if (destination) {
    if ((destination.gridProperties?.rowCount ?? 0) < maxRows || (destination.gridProperties?.columnCount ?? 0) < headings.length) {
      throw new Error('The AllFantasy standings tab has insufficient grid space.')
    }
    const stored = await read()
    if (stored[0]?.[0] !== marker) throw new Error('The AllFantasy standings tab belongs to a different workspace.')
    if (signature(stored) === signature(rows)) return { rows: cells.length - 1, changed: false }
  }
  const sheetId = destination?.sheetId ?? parseInt(pairKey.slice(0, 7), 16) + 200
  const requests = destination ? [] : [{ addSheet: { properties: {
    sheetId, title: tab, gridProperties: { rowCount: maxRows, columnCount: headings.length, frozenRowCount: 2 },
  } } }]
  await call(':batchUpdate', { requests: [...requests, {
    updateCells: {
      range: { sheetId, startRowIndex: 0, endRowIndex: maxRows, startColumnIndex: 0, endColumnIndex: headings.length },
      fields: 'userEnteredValue',
      rows: rows.map((row) => ({ values: row.map((value) => ({
        userEnteredValue: typeof value === 'number' ? { numberValue: value } : { stringValue: value },
      })) })),
    },
  }] })
  if (signature(await read()) !== signature(rows)) throw new Error('The published standings did not match the readback.')
  return { rows: cells.length - 1, changed: true }
}

function writeAccount(workbook: string) {
  const allowed = (process.env.COMMISSIONER_WORKBOOK_PUBLISH_IDS ?? '').split(',').map((id) => id.trim())
  return allowed.includes(workbook) ? process.env.COMMISSIONER_SHEETS_PUBLISH_SERVICE_ACCOUNT : undefined
}

const config = z.object({ enabled: z.literal(true), workbook: z.string(), collegeId: z.string() })

async function lookup(leagueId: string, actorId?: string) {
  const select = { id: true, userId: true, settings: true }
  const current = await prisma.league.findUnique({ where: { id: leagueId }, select })
  const linked = readLeaguePair(current?.settings)
  const pro = linked?.role === 'college'
    ? await prisma.league.findUnique({ where: { id: linked.otherLeagueId }, select })
    : current
  if (!pro || (actorId && actorId !== pro.userId)) return null
  const pair = readLeaguePair(pro.settings)
  if (pair?.role !== 'pro' || (linked?.role === 'college' && pair.otherLeagueId !== leagueId)) return null
  const college = await prisma.league.findUnique({ where: { id: pair.otherLeagueId }, select })
  const reverse = readLeaguePair(college?.settings)
  const workbook = readLeagueWorkbookId(pro.settings)
  if (!college || pro.userId !== college.userId || reverse?.role !== 'college' ||
    reverse.otherLeagueId !== pro.id || reverse.linkedByUserId !== pair.linkedByUserId ||
    !workbook || workbook !== readLeagueWorkbookId(college.settings)) return null
  const settings = (pro.settings ?? {}) as Record<string, unknown>
  const stored = config.safeParse(settings[COLLEGE_PRO_SHEET_PUBLICATION_KEY])
  return { pro, college, workbook, settings, account: writeAccount(workbook),
    enabled: stored.success && stored.data.workbook === workbook && stored.data.collegeId === college.id }
}

export async function collegeProSheetStatus(leagueId: string, userId: string) {
  const target = await lookup(leagueId, userId)
  if (!target) return { available: false, enabled: false, authorized: false, lastPublishedAt: null }
  const last = await prisma.syncJobRun.findFirst({
    where: { jobName: JOB, jobScope: lockFor(target.pro.id, target.college.id), status: 'success' },
    select: { completedAt: true }, orderBy: { startedAt: 'desc' },
  })
  return { available: true, enabled: target.enabled, authorized: Boolean(target.account), lastPublishedAt: last?.completedAt ?? null }
}

export async function setCollegeProSheetPublication(leagueId: string, userId: string, enabled: boolean) {
  const target = await lookup(leagueId, userId)
  if (!target || (enabled && !target.account)) return false
  const pair = { enabled: true, workbook: target.workbook, collegeId: target.college.id }
  // Compare the settings we authorized so a concurrent workbook or team-map edit is preserved.
  const changed = await prisma.league.updateMany({
    where: { id: target.pro.id, userId, settings: { equals: target.settings as Prisma.InputJsonObject } },
    data: { settings: { ...target.settings, [COLLEGE_PRO_SHEET_PUBLICATION_KEY]: enabled ? pair : null } as Prisma.InputJsonObject },
  })
  return changed.count === 1
}

async function publish(leagueId: string, trigger: 'manual' | 'cron', deadline: AbortSignal, userId?: string) {
  const target = await lookup(leagueId, userId)
  if (!target?.enabled || !target.account) return null
  const key = lockFor(target.pro.id, target.college.id)
  return withSyncJobRun({ jobName: JOB, jobScope: key, trigger }, async () => {
    const ctx = await loadPairContext(target.pro.id, target.pro.userId)
    if (!ctx || ctx.college.id !== target.college.id || !ctx.proTeams.length || !ctx.collegeTeams.length ||
      ctx.proTeams.some((team) => !team.record) || ctx.collegeTeams.some((team) => !team.record)) {
      throw Error('Both source standings must be available before publishing.')
    }
    const token = await commissionerSheetsToken(target.account!, true, deadline)
    return writePairedStandingsSheet({ workbook: target.workbook, pairKey: key, cells: pairedStandingsCells(ctx), token, signal: deadline })
  }, (result) => ({ rowsRead: result.rows, rowsWritten: result.changed ? result.rows : 0, status: 'success' }))
}

export function publishCollegeProSheetNow(leagueId: string, userId: string) {
  return publish(leagueId, 'manual', AbortSignal.timeout(18_000), userId)
}

export async function publishDueCollegeProSheets() {
  if (!process.env.COMMISSIONER_SHEETS_PUBLISH_SERVICE_ACCOUNT || !process.env.COMMISSIONER_WORKBOOK_PUBLISH_IDS) return null
  const rows = await prisma.league.findMany({
    where: { settings: { path: [COLLEGE_PRO_SHEET_PUBLICATION_KEY, 'enabled'], equals: true } },
    select: { id: true }, orderBy: { id: 'asc' },
  })
  const start = Math.floor(Date.now() / 3_600_000) * 3
  const picked = rows.length ? Array.from({ length: Math.min(3, rows.length) }, (_, offset) => rows[(start + offset) % rows.length]!) : []
  const signal = AbortSignal.timeout(10_000)
  const results = await Promise.allSettled(picked.map(({ id }) => publish(id, 'cron', signal)))
  return { configured: rows.length, checked: results.length, failed: results.filter((result) => result.status === 'rejected').length }
}
