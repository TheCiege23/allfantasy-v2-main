import 'server-only'

import { createHash, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { resolveLeagueMembership } from '@/lib/league-access'
import { getLeagueMemberUserIds } from '@/lib/league-chat/leagueMemberIds'
import { dispatchNotification } from '@/lib/notifications/NotificationDispatcher'
import { prisma } from '@/lib/prisma'
import { getNormalizedLineupSections } from '@/lib/roster/LineupTemplateValidation'
import { EntitlementResolver } from '@/lib/subscription/EntitlementResolver'
import { readLeagueMockHistory } from './historyLoader'
import { type MockWeeklyRefreshStatus, MOCK_REFRESH_INPUT_TYPES } from './weeklyRefreshTypes'
import { buildWeeklyMockBoard, storeWeeklyMockBoards } from './weeklyBoardStore'

const PREFIX = 'mock-history-weekly:v1:'
const WEEK = 7 * 24 * 60 * 60 * 1000
const RETRY = 60 * 60 * 1000
const LEASE = 5 * 60 * 1000
const BATCH_SIZE = 3
const keyFor = (leagueId: string) => PREFIX + leagueId
const after = (now: Date, milliseconds: number) => new Date(now.getTime() + milliseconds)

const snapshotSchema = z.object({
  managerHistory: z.string(),
  rosters: z.string(),
  rankings: z.string().nullable(),
  playerNews: z.string().nullable(),
})
const refreshSchema = z.object({
  leagueId: z.string().min(1),
  commissionerId: z.string().min(1),
  enabled: z.boolean(),
  batchId: z.string(),
  checkedAt: z.string().datetime().nullable(),
  changedAt: z.string().datetime().nullable(),
  changes: z.array(z.enum(MOCK_REFRESH_INPUT_TYPES)),
  snapshot: snapshotSchema.nullable(),
  pending: z.string().datetime().nullable(),
  pendingBoard: z.boolean().optional(),
  lastBoardChanged: z.boolean().optional(),
})

type RefreshState = z.infer<typeof refreshSchema>
type Snapshot = z.infer<typeof snapshotSchema>
type DueRow = { cacheKey: string; expiresAt: Date; data: unknown }

function readState(data: unknown, leagueId: string): RefreshState | null {
  const result = refreshSchema.safeParse(data)
  return result.success && result.data.leagueId === leagueId ? result.data : null
}

function publicStatus(state: RefreshState | null, canManage: boolean): MockWeeklyRefreshStatus {
  return {
    canManage, enabled: state?.enabled ?? false, checkedAt: state?.checkedAt ?? null,
    changedAt: state?.changedAt ?? null,
    changes: [...(state?.changes ?? []), ...(state?.lastBoardChanged ? ['draftBoard' as const] : [])],
  }
}

export async function readMockWeeklyRefreshStatus(leagueId: string, canManage: boolean) {
  const row = await prisma.sportsDataCache.findUnique({ where: { cacheKey: keyFor(leagueId) }, select: { data: true } })
  return publicStatus(readState(row?.data, leagueId), canManage)
}

export async function setMockWeeklyRefresh(leagueId: string, userId: string, enabled: boolean, now = new Date()) {
  const membership = await resolveLeagueMembership(leagueId, userId)
  if (!membership.ok || !membership.access.isCommissioner) return { ok: false, status: 404, error: 'League unavailable' } as const
  if (enabled && !(await new EntitlementResolver().resolveForUser(userId, 'pro_draft_ai')).hasAccess) {
    return { ok: false, status: 403, error: 'AF Pro or AF Supreme required' } as const
  }

  const cacheKey = keyFor(leagueId)
  if (!enabled) {
    await prisma.sportsDataCache.deleteMany({ where: { cacheKey } })
    return { ok: true, weekly: publicStatus(null, true) } as const
  }

  const data: RefreshState = {
    leagueId, commissionerId: userId, enabled: true, batchId: randomUUID(),
    checkedAt: null, changedAt: null, changes: [], snapshot: null, pending: null,
  }
  const row = await prisma.sportsDataCache.upsert({
    where: { cacheKey }, create: { cacheKey, data, expiresAt: now }, update: {}, select: { data: true },
  })
  return { ok: true, weekly: publicStatus(readState(row.data, leagueId), true) } as const
}

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const key = (value: unknown) => typeof value === 'string' ? value.trim().toLowerCase().normalize('NFKC') : ''
const object = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const sorted = (items: Iterable<string>) => [...new Set(items)].sort()

function rosterPlayers(playerData: unknown) {
  const raw = object(playerData)
  const structured = Object.values(getNormalizedLineupSections(playerData)).flat()
  return [...structured, ...array(raw.players), ...array(raw.playerIds), ...array(raw.starters), ...array(raw.bench), ...array(raw.reserve), ...array(raw.taxi)].flatMap((entry) => {
    const row = object(entry)
    const id = key(typeof entry === 'string' ? entry : row.id ?? row.player_id ?? row.playerId)
    return id && id !== '0' ? [{ id, name: key(row.full_name ?? row.fullName ?? row.playerName ?? row.name) }] : []
  })
}

function rankedPlayers(payload: unknown) {
  return array(object(payload).entries).slice(0, 200).flatMap((entry) => {
    const row = object(entry)
    const id = key(row.id ?? row.player_id ?? row.playerId ?? row.sleeperId)
    const name = key(row.name ?? row.full_name ?? row.fullName ?? row.player_name ?? row.playerName)
    if (!id && !name) return []
    return [{ id, name, adp: row.adp ?? row.overall_rank ?? row.rank ?? null, afAdp: row.afAdp ?? row.af_adp ?? null }]
  })
}

async function readSnapshot(state: RefreshState, sport: string, now: Date) {
  const { leagueId, commissionerId } = state
  const [history, rosters, pools] = await Promise.all([
    readLeagueMockHistory(leagueId, commissionerId, false, now),
    prisma.roster.findMany({ where: { leagueId }, select: { id: true, playerData: true }, orderBy: { id: 'asc' } }),
    prisma.draftPoolCache.findMany({
      where: { leagueId: 'mock:' + leagueId, syncedAt: { gt: after(now, -WEEK) } },
      orderBy: [{ syncedAt: 'desc' }, { cacheKey: 'asc' }], take: 12,
      select: { poolType: true, payload: true },
    }),
  ])
  if (history?.status !== 'ready') return null

  const profileSignals = Object.entries(history.profiles).sort(([a], [b]) => a.localeCompare(b))
    .map(([id, { drafts, picks, firstRoundPosition, earlyPosition, waiverPosition, acquiredPosition }]) =>
      [id, drafts, picks, firstRoundPosition, earlyPosition, waiverPosition, acquiredPosition])
  const teams = rosters.map((roster) => ({ id: roster.id, players: rosterPlayers(roster.playerData) }))
  const knownPools = new Map<string, ReturnType<typeof rankedPlayers>>()
  for (const pool of pools) {
    const type = pool.poolType ?? 'all'
    const players = rankedPlayers(pool.payload)
    if (players.length && !knownPools.has(type)) knownPools.set(type, players)
  }
  const tracked = [...teams.flatMap((team) => team.players), ...Array.from(knownPools.values()).flat()]
  const ids = new Set(tracked.map((player) => player.id).filter(Boolean))
  const names = new Set(tracked.map((player) => player.name).filter(Boolean))
  const articles = tracked.length ? await prisma.playerNewsRecord.findMany({
    where: { sport: { equals: sport, mode: 'insensitive' }, fantasyRelevant: true, publishedAt: { gt: new Date(Math.max(after(now, -2 * WEEK).getTime(), state.checkedAt ? Date.parse(state.checkedAt) : after(now, -WEEK).getTime())), lte: now } },
    select: { id: true, playerId: true, playerName: true, publishedAt: true },
    orderBy: [{ publishedAt: 'desc' }, { id: 'asc' }], take: 150,
  }) : []
  const relevant = articles.filter((article) => ids.has(key(article.playerId)) || names.has(key(article.playerName)))
  const newArticles = relevant.filter((article) => !state.checkedAt || article.publishedAt > new Date(state.checkedAt))

  return {
    profiles: history.profiles,
    snapshot: {
      managerHistory: hash(profileSignals),
      rosters: hash(teams.map((team) => [team.id, sorted(team.players.map((player) => player.id))])),
      rankings: knownPools.size
        ? hash(Array.from(knownPools.entries()).sort(([a], [b]) => a.localeCompare(b)))
        : state.snapshot?.rankings ?? null,
      // Expiration of the weekly lookback does not itself count as player news.
      playerNews: newArticles.length ? hash(sorted(newArticles.map((article) => article.id))) : state.snapshot?.playerNews ?? null,
    } satisfies Snapshot,
  }
}

async function sendRefreshNotice(state: RefreshState) {
  if (!state.pending) return
  const { leagueId } = state
  const [claims, members, rosterManagers] = await Promise.all([
    getLeagueMemberUserIds(leagueId),
    prisma.redraftLeagueMember.findMany({ where: { leagueId }, select: { userId: true } }),
    prisma.roster.findMany({ where: { leagueId }, select: { platformUserId: true, managerUserId: true } }),
  ])
  const appUsers = await prisma.appUser.findMany({
    where: { id: { in: sorted(rosterManagers.map((row) => row.managerUserId ?? row.platformUserId)) } },
    select: { id: true },
  })
  const result = await dispatchNotification({
    userIds: sorted([...claims, ...members.map((member) => member.userId), ...appUsers.map((user) => user.id)]),
    leagueId, leagueIds: [leagueId], category: 'league_announcements', type: 'chimmy_mock_weekly',
    title: state.pendingBoard ? 'Your weekly mock board is ready' : 'Your league mock has new inputs',
    body: state.pendingBoard
      ? 'See Chimmy’s projected picks and compare them with the previous saved board.'
      : 'Chimmy refreshed your league mock. See what changed before you start your next draft.',
    actionHref: '/mock-draft?leagueId=' + encodeURIComponent(leagueId) + (state.pendingBoard ? '&weekly=1' : ''),
    actionLabel: state.pendingBoard ? 'View weekly board' : 'Open mock draft',
    dedupePrefix: 'chimmy-mock-weekly:' + leagueId + ':' + state.pending,
    skipChannels: { email: true, sms: true, push: true },
  })
  if (result.failed > 0) throw new Error('Mock refresh inbox delivery needs retry')
}

async function refreshLeague(row: DueRow, now: Date) {
  const leagueId = row.cacheKey.slice(PREFIX.length)
  const before = { cacheKey: row.cacheKey, expiresAt: row.expiresAt }
  const state = readState(row.data, leagueId)
  if (!state?.enabled) {
    await prisma.sportsDataCache.deleteMany({ where: before })
    return 'stopped'
  }
  const batchId = randomUUID()
  const leaseAt = after(now, LEASE)
  const claim = await prisma.sportsDataCache.updateMany({ where: before, data: { data: { ...state, batchId }, expiresAt: leaseAt } })
  if (!claim.count) return 'claimed'
  const lease = { cacheKey: row.cacheKey, expiresAt: leaseAt, data: { path: ['batchId'], equals: batchId } }
  const write = (value: RefreshState, expiresAt: Date) =>
    prisma.sportsDataCache.updateMany({ where: lease, data: { data: { ...value, batchId }, expiresAt } })

  try {
    const membership = await resolveLeagueMembership(leagueId, state.commissionerId)
    if (!membership.ok || !membership.access.isCommissioner ||
      !(await new EntitlementResolver().resolveForUser(state.commissionerId, 'pro_draft_ai')).hasAccess) {
      await prisma.sportsDataCache.deleteMany({ where: lease })
      return 'stopped'
    }

    let next = state
    if (!state.pending) {
      const evidence = await readSnapshot(state, membership.access.leagueSport, now)
      if (!evidence) throw new Error('League history unavailable')
      const { snapshot, profiles } = evidence
      const savedBoard = await buildWeeklyMockBoard({ leagueId, userId: state.commissionerId, now, profiles }).catch(() => null)
      const changes = state.snapshot
        ? MOCK_REFRESH_INPUT_TYPES.filter((name) => snapshot[name] !== null && snapshot[name] !== state.snapshot?.[name])
        : []
      const boardChanged = Boolean(state.snapshot && savedBoard?.board && (savedBoard.board.changeCount ?? 1) > 0)
      const changedAt = changes.length || boardChanged ? now.toISOString() : null
      next = { ...state, checkedAt: now.toISOString(), snapshot, pending: changedAt, pendingBoard: Boolean(changedAt && savedBoard?.board),
        ...(changedAt ? { changedAt, changes, lastBoardChanged: boardChanged } : {}),
      }
      const expiresAt = next.pending ? leaseAt : after(now, WEEK)
      const stateToSave = next
      const saved = savedBoard
        ? await prisma.$transaction(async (tx) => {
            const result = await tx.sportsDataCache.updateMany({ where: lease, data: { data: { ...stateToSave, batchId }, expiresAt } })
            if (result.count) await storeWeeklyMockBoards(tx, leagueId, savedBoard.archive, now)
            return result
          })
        : await write(stateToSave, expiresAt)
      if (!saved.count) return 'stopped'
      if (!next.pending) return state.snapshot ? 'unchanged' : 'baselined'
    }
    // An opt-out can invalidate the claimed row while the snapshot is being assembled.
    if (!(await prisma.sportsDataCache.findFirst({ where: lease, select: { cacheKey: true } }))) return 'stopped'
    await sendRefreshNotice(next)
    await write({ ...next, pending: null, pendingBoard: false }, after(new Date(next.checkedAt ?? now), WEEK))
    return 'notified'
  } catch {
    await prisma.sportsDataCache.updateMany({ where: lease, data: { expiresAt: after(now, RETRY) } })
    return 'retry'
  }
}

export async function refreshWeeklyLeagueMocks(now = new Date()) {
  const rows = await prisma.sportsDataCache.findMany({
    where: { cacheKey: { startsWith: PREFIX }, expiresAt: { lte: now } },
    orderBy: [{ expiresAt: 'asc' }, { cacheKey: 'asc' }], take: BATCH_SIZE,
    select: { cacheKey: true, data: true, expiresAt: true },
  })
  const results = await Promise.all(rows.map((row) => refreshLeague(row, now)))
  return { examined: rows.length, baselined: results.filter((result) => result === 'baselined').length,
    notified: results.filter((result) => result === 'notified').length,
    retries: results.filter((result) => result === 'retry').length }
}
