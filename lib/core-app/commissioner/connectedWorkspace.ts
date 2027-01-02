import 'server-only'

import { commissionerHubHref } from './hubLinks'
import type { Prisma } from '@prisma/client'
import { createHash } from 'node:crypto'
import { competitionStatus, competitionStatusSelect, taskAllowedAfterCompetition } from '@/lib/league/competitionStatus'
import { prisma } from '@/lib/prisma'
import { canCommissionerAct } from '@/lib/league/commissionerAccess'
import { isNativePlatform } from '@/lib/league/isNativeLeague'
import { readReviewSignals } from './signalReads'
import { TRADE_TASK_PREFIX } from './signals'
import { object } from './parityWorkflow'
import { connectedSpecialty } from './connectedSpecialty'
import { readLeaguePair } from '@/lib/league/collegePro/pairRecord'

export const WORKBOOK_READ_JOB = 'commissioner-road-to-glory-workbook'
const SHEET_KEY = 'commissionerSharedWorkbook'
const COLUMN_KEY = 'commissionerWorkbookLayout'
export const DEFAULT_WORKBOOK_LAYOUT = { tab: 'Commissioner Hub', firstRow: 2, columns: 'ABCD', rowCount: 200, sourcePlatform: '' }

export function parseWorkbookLayout(value: unknown) {
  const raw = object(value)
  const tab = typeof raw.tab === 'string' ? raw.tab.trim() : ''
  const firstRow = raw.firstRow
  const rowCount = raw.rowCount ?? DEFAULT_WORKBOOK_LAYOUT.rowCount
  const sourcePlatform = raw.sourcePlatform ?? DEFAULT_WORKBOOK_LAYOUT.sourcePlatform
  const columns = typeof raw.columns === 'string' ? raw.columns.replace(/[ ,]/g, '').toUpperCase() : ''
  if (!tab || tab.length > 100 || /[\u0000-\u001f\u007f]/.test(tab) || typeof firstRow !== 'number' || !Number.isInteger(firstRow)
    || firstRow < 1 || firstRow > 1000 || !/^[A-Z]{3,4}$/.test(columns) || new Set(columns).size !== columns.length) return null
  if (typeof rowCount !== 'number' || !Number.isInteger(rowCount) || rowCount < 1 || rowCount > 1000 ||
    typeof sourcePlatform !== 'string' || !['', 'fantrax', 'sleeper', 'espn', 'yahoo', 'mfl'].includes(sourcePlatform)) return null
  return { tab, firstRow, columns, rowCount, sourcePlatform }
}
const SHEET_PATTERN = /^[a-zA-Z0-9_-]{10,120}$/

export function parseWorkbook(value: string): string | null {
  if (SHEET_PATTERN.test(value)) return value
  try {
    const url = new URL(value)
    if (url.origin !== 'https://docs.google.com') return null
    const id = url.pathname.match(/^\/spreadsheets\/d\/([a-zA-Z0-9_-]{10,120})(?:\/|$)/)?.[1]
    return id ?? null
  } catch {
    return null
  }
}

export function readLeagueWorkbookId(settings: unknown): string | null {
  return parseWorkbook(String(object(settings)[SHEET_KEY] ?? ''))
}

export async function saveWorkbook(leagueId: string, userId: string, input: string, layout?: ReturnType<typeof parseWorkbookLayout>) {
  const id = input.trim() ? parseWorkbook(input.trim()) : null
  if (input.trim() && !id) return { ok: false as const, error: 'Enter a Google Sheets link or spreadsheet ID.' }
  return prisma.$transaction(async (tx) => {
    const initial = await tx.league.findUnique({ where: { id: leagueId }, select: { userId: true, settings: true } })
    if (!initial || initial.userId !== userId) return { ok: false as const, error: 'The league owner manages the workbook connection.' }
    const firstPair = readLeaguePair(initial.settings)
    const otherId = firstPair?.otherLeagueId ?? leagueId
    await tx.$queryRaw`SELECT id FROM leagues WHERE id IN (${leagueId}, ${otherId}) ORDER BY id FOR UPDATE`
    const rows = await tx.league.findMany({ where: { id: { in: [leagueId, otherId] }, userId }, select: { id: true, settings: true } })
    const league = rows.find((row) => row.id === leagueId)
    if (!league) return { ok: false as const, error: 'The league owner manages the workbook connection.' }
    const previous = object(league.settings)
    const pair = readLeaguePair(previous)
    const partner = rows.find((row) => row.id !== leagueId && row.id === pair?.otherLeagueId)
    const reverse = readLeaguePair(partner?.settings)
    const partnerSettings = object(partner?.settings)
    const shared = partner && pair && reverse?.otherLeagueId === leagueId && reverse.role !== pair.role &&
      (id ? !partnerSettings[SHEET_KEY] || partnerSettings[SHEET_KEY] === previous[SHEET_KEY] || partnerSettings[SHEET_KEY] === id
        : Boolean(previous[SHEET_KEY] && partnerSettings[SHEET_KEY] === previous[SHEET_KEY]))
    const effectiveLayout = layout ?? parseWorkbookLayout(previous[COLUMN_KEY])
    for (const row of partner && shared ? [league, partner] : [league]) {
      const settings = { ...object(row.settings) }
      delete settings[SHEET_KEY]
      delete settings[COLUMN_KEY]
      if (id) {
        settings[SHEET_KEY] = id
        if (effectiveLayout) settings[COLUMN_KEY] = effectiveLayout
      }
      await tx.league.update({ where: { id: row.id }, data: { settings: settings as Prisma.InputJsonObject } })
    }
    return { ok: true as const }
  })
}

export async function readConnectedWorkspace(leagueId: string, userId: string, now = new Date()) {
  const [here, exile, tournament, legacy, zombie, network] = await Promise.all([
    prisma.league.findUnique({ where: { id: leagueId }, select: { name: true, settings: true, userId: true, leagueType: true, leagueVariant: true } }),
    prisma.survivorExileLeague.findFirst({ where: { OR: [{ mainLeagueId: leagueId }, { exileLeagueId: leagueId }] }, select: { mainLeagueId: true, exileLeagueId: true } }),
    prisma.tournamentLeague.findUnique({ where: { leagueId }, select: { tournamentId: true } }),
    prisma.legacyTournamentLeague.findUnique({ where: { leagueId }, select: { tournamentId: true } }),
    prisma.zombieLeague.findUnique({ where: { leagueId }, select: { universeId: true, season: true, universe: { select: { commissionedByUserId: true, createdByUserId: true } } } }),
    prisma.commissionerNetworkMember.findFirst({ where: { leagueId, network: { ownerUserId: userId } },
      select: { network: { select: { name: true, members: { select: { leagueId: true } } } } } }),
  ])
  if (!here) return null
  const sheet = parseWorkbook(String(object(here.settings)[SHEET_KEY] ?? ''))
  const layout = parseWorkbookLayout(object(here.settings)[COLUMN_KEY]) ?? DEFAULT_WORKBOOK_LAYOUT
  const lastWorkbookRead = sheet && here.userId === userId ? Promise.resolve().then(() => prisma.syncJobRun.findFirst({
    where: { jobName: WORKBOOK_READ_JOB, jobScope: workbookScope(leagueId, sheet, layout), status: 'success' },
    orderBy: { startedAt: 'desc' }, select: { completedAt: true },
  })).catch(() => null) : null
  const [tournamentMembers, legacyMembers, zombieMembers, sheetMembers] = await Promise.all([
    tournament ? prisma.tournamentLeague.findMany({ where: { tournamentId: tournament.tournamentId }, select: { leagueId: true } }) : [],
    legacy ? prisma.legacyTournamentLeague.findMany({ where: { tournamentId: legacy.tournamentId }, select: { leagueId: true } }) : [],
    zombie?.universeId ? prisma.zombieLeague.findMany({ where: { universeId: zombie.universeId, season: zombie.season }, select: { leagueId: true } }) : [],
    sheet && here.userId === userId ? prisma.league.findMany({
      where: { settings: { path: [SHEET_KEY], equals: sheet } }, select: { id: true },
    }) : [],

  ])
  const groups = [
    { key: 'survivor', label: 'Survivor and Exile Island', ids: exile ? [exile.mainLeagueId, exile.exileLeagueId] : [] },
    { key: 'tournament', label: 'Tournament leagues', ids: [...tournamentMembers, ...legacyMembers].flatMap((l) => l.leagueId ? [l.leagueId] : []) },
    { key: 'zombie', label: 'Zombie universe', ids: zombieMembers.map((l) => l.leagueId) },
    { key: 'network', label: network?.network.name ?? 'Commissioner network', ids: network?.network.members.map((l) => l.leagueId) ?? [] },
    { key: 'workbook', label: 'Road to Glory workbook', ids: sheetMembers.map((l) => l.id) },
  ]
  const targetIds = [...new Set([leagueId, ...groups.flatMap((g) => g.ids)])]
  const permitted = new Set<string>()
  const writable = new Set<string>()
  // Keep linked identities private until the viewer passes each league's commissioner gate.
  for (let offset = 0; offset < targetIds.length; offset += 12) {
    await Promise.all(targetIds.slice(offset, offset + 12).map(async (id) => {
      if (!(await canCommissionerAct(id, userId, 'view'))) return
      permitted.add(id)
      if (await canCommissionerAct(id, userId, 'league')) writable.add(id)
    }))
  }
  const [leagues, tasks] = permitted.size ? await Promise.all([
    prisma.league.findMany({ where: { id: { in: [...permitted] } }, select: { id: true, name: true, sport: true, platform: true, status: true, lifecycleState: true, ...competitionStatusSelect } }),
    prisma.commissionerWorkspaceTask.findMany({
      where: { leagueId: { in: [...permitted] }, status: 'open' },
      select: { id: true, leagueId: true, title: true, sourceKey: true, priority: true, dueAt: true },
      orderBy: [{ dueAt: 'asc' }, { createdAt: 'desc' }], take: 125,
    }),
  ]) : [[], []]
  const closed = new Set(leagues.filter(league => competitionStatus(league).suppressed).map(league => league.id))
  const actionableTasks = tasks.filter(task => !closed.has(task.leagueId) || taskAllowedAfterCompetition(task.sourceKey))
  const [signals, specialty] = await Promise.all([
    readReviewSignals(leagues.filter(league => !closed.has(league.id)).map((league) => ({ ...league, native: isNativePlatform(league.platform) })), now, userId),
    Promise.resolve().then(() => connectedSpecialty([...permitted], writable, exile?.mainLeagueId ?? leagueId)).catch(() => null),
  ])
  const names = new Map(leagues.map((l) => [l.id, l.name || 'League']))
  const deadlines = actionableTasks.flatMap((task) => task.dueAt && task.dueAt >= now && task.leagueId !== leagueId ? [{
    id: task.id, title: task.title, sourceKey: task.sourceKey, at: task.dueAt.toISOString(), league: names.get(task.leagueId) ?? 'League',
    href: commissionerHubHref(task.leagueId, 'af-lsh-needs'),
  }] : []).slice(0, 4)
  const queue: Array<{ id: string; leagueId: string; league: string; title: string; sourceKey?: string | null; urgent: boolean; href: string; canComplete?: boolean }> = actionableTasks.map((task) => ({ id: task.id, leagueId: task.leagueId, league: names.get(task.leagueId) ?? 'League',
    title: task.title, sourceKey: task.sourceKey, canComplete: writable.has(task.leagueId), urgent: ['urgent', 'critical', 'high'].includes(task.priority), href: commissionerHubHref(task.leagueId, 'af-lsh-needs') }))
  for (const [id, review] of signals.byLeague) {
    for (const flag of review.tradeFlags ?? []) {
      queue.push({ id: flag.id, leagueId: id, league: names.get(id) ?? 'League', title: flag.summary ?? 'Trade flag needs review',
        urgent: ['critical', 'high'].includes(flag.severity), href: '/league/' + encodeURIComponent(id) + '/commissioner/integrity?flag=' + encodeURIComponent(flag.id) })
    }
    // A waiting trade that already has its own task row is not counted again here.
    const listedTrades = actionableTasks.filter((task) => task.leagueId === id && task.sourceKey?.startsWith(TRADE_TASK_PREFIX)).length
    const actionable = Math.max(0, review.tradesAwaitingReview - listedTrades) + review.overdueWaiverClaims
    if (actionable) queue.push({
      id: id + ':settlements', leagueId: id, league: names.get(id) ?? 'League', title: '' + actionable + ' trade or waiver decisions',
      urgent: false, href: commissionerHubHref(id, 'af-lsh-needs'),
    })
  }
  return {
    specialty,
    deadlines,
    tournamentId: tournament && permitted.has(leagueId) ? tournament.tournamentId : null,
    zombieRenewal: zombie?.universeId && zombie.season != null && [zombie.universe?.commissionedByUserId, zombie.universe?.createdByUserId].includes(userId)
      ? { universeId: zombie.universeId, season: zombie.season } : null,
    workbook: here.userId === userId ? sheet : null,
    workbookLayout: here.userId === userId ? layout : null,
    workbookLastReadAt: (await lastWorkbookRead)?.completedAt?.toISOString() ?? null,
    developmentLeague: /devy|c2c|campus.to.canton/i.test([here.leagueType, here.leagueVariant].join(' ')),
    canEditWorkbook: here.userId === userId, partial: signals.partial || specialty === null,
    groups: groups.flatMap((group) => {
      const members = leagues.filter((league) => group.ids.includes(league.id)).map((league) => {
        const open = queue.filter((task) => task.leagueId === league.id)
        const nextDue = actionableTasks.find((task) => task.leagueId === league.id && task.dueAt && task.dueAt >= now)?.dueAt
        return { id: league.id, name: league.name, sport: league.sport, platform: league.platform, status: league.status, lifecycleState: league.lifecycleState, competitionClosed: closed.has(league.id), pending: open.length, nextDue: nextDue?.toISOString() ?? null, next: open[0]?.href ?? null }
      })
      return members.length > 1 ? [{ key: group.key, label: group.label, members }] : []
    }),
    queue: queue.sort((a, b) => Number(b.urgent) - Number(a.urgent)).slice(0, 30),
  }
}

export function workbookScope(leagueId: string, workbook: string, layout: typeof DEFAULT_WORKBOOK_LAYOUT) {
  return createHash('sha256').update(JSON.stringify([leagueId, workbook, layout])).digest('hex')
}

/** Resolve a row only after rechecking the live relationship and the target league's write grant. */
export async function completeConnectedTask(leagueId: string, userId: string, taskId: string, now = new Date()) {
  const workspace = await readConnectedWorkspace(leagueId, userId, now)
  const task = workspace?.queue.find((row) => row.id === taskId && row.canComplete)
  if (!task) return false
  return prisma.$transaction(async (tx) => {
    const result = await tx.commissionerWorkspaceTask.updateMany({
      where: { id: task.id, leagueId: task.leagueId, status: 'open' },
      data: { status: 'completed', resolvedAt: now },
    })
    if (!result.count) return false
    await tx.leagueAuditLog.create({ data: {
      leagueId: task.leagueId, userId, actionType: 'commissioner_connected_task_completed',
      entityType: 'workspace_task', entityId: task.id,
    } })
    return true
  })
}
